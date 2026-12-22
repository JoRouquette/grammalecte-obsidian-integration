import {
	App,
	Notice,
	Platform,
	PluginSettingTab,
	Setting,
	setIcon,
	type ButtonComponent,
	type SettingDefinition,
	type SettingDefinitionItem,
} from "obsidian";
import { LANGUAGE_SETTINGS, resolveLocale, setLocale, t, type LanguageSetting } from "../i18n";
import type GrammalectePlugin from "../main";
import { ServerProvider } from "../providers";
import { KNOWN_CATEGORIES, categoryLabel } from "../editor/bulk";
import {
	serverUrl,
	type AmbiguityPolicy,
	type IssueUi,
	type GrammalecteSettings,
	type ProviderId,
	type UnderlineStyle,
} from "../settings";
import { checkServerUrl } from "../url";
import { isValidPattern } from "../markdown";
import { addEntries, removeEntry, sortedEntries, type AddOptions, type AddResult } from "./listEdit";
import { engineStatus, installEngine, removeEngine } from "../engine/installer";

type ServerKey = "localServerUrl" | "remoteServerUrl";
type ToggleKey =
	| "checkAsYouType"
	| "checkGrammar"
	| "checkSpelling"
	| "ignoreMarkdownSyntax"
	| "ignoreTemplater"
	| "ignoreComments"
	| "ignoreInlineFields"
	| "ignoreUrls"
	| "ignorePhonetics"
	| "readLinkNames"
	| "ignoreListItemCapital"
	| "cardShortcuts";

/** One row of the tab, described once and shown by both rendering paths. */
interface Row {
	name: string;
	desc?: string;
	visible?: () => boolean;
	/** Fills the row; a Setting is thenable, so what this returns is ignored. */
	render: (setting: Setting) => unknown;
}

/** What Obsidian 1.13 adds to the tab; only used after getSettingDefinitions() has been called. */
interface DeclarativeTab {
	/** Asks Obsidian to call getSettingDefinitions() again and refresh the rows. */
	update(): void;
}

/** How a list row reads and saves entries that do not live in the settings alone. */
interface ListHooks {
	/** Fills the list once the row is shown. */
	load?: () => Promise<string[]>;
	/** Saves new entries; by default the settings are saved. */
	added?: (entries: string[]) => Promise<unknown>;
	/** Saves a removal; false puts the entry back. */
	removed?: (entry: string) => Promise<boolean>;
}

interface Section {
	heading?: string;
	rows: Row[];
}

/**
 * Obsidian 1.13 and later render the tab from getSettingDefinitions(), which also
 * makes the settings searchable. Older versions (the plugin supports 1.4) call
 * display(). Both paths show the same rows.
 */
export class GrammalecteSettingTab extends PluginSettingTab {
	/** Set once Obsidian asks for the declarative definitions. */
	private declarative = false;
	private pendingCommits = new Map<ServerKey, () => Promise<void>>();
	private urlNotes = new Map<ServerKey, () => void>();
	/** The result of the last connection test of each server row, shown in the row itself. */
	private serverStatus = new Map<ServerKey, { text: string; ok: boolean | null }>();
	/** Bumped when the tab closes, so a test that finishes later does not write a stale result. */
	private generation = 0;
	/** Entries typed in a list field and not added yet; they are added when the tab closes. */
	private pendingAdds = new Map<string, () => void>();
	/** Counts the edits of each server URL, so a test started before an edit does not report. */
	private testSeq = new Map<ServerKey, number>();

	constructor(
		app: App,
		private readonly plugin: GrammalectePlugin,
	) {
		super(app, plugin);
	}

	hide(): void {
		// A URL still being edited is applied when the tab closes.
		for (const commit of this.pendingCommits.values()) {
			commit().catch((error: unknown) => {
				new Notice(`Grammalecte: ${error instanceof Error ? error.message : String(error)}`, 8000);
			});
		}
		this.flushPending();
		this.generation += 1;
		this.serverStatus.clear();
		this.resetState();
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		this.declarative = true;
		return this.sections().flatMap((section): SettingDefinitionItem[] => {
			const items = section.rows.map(
				(row): SettingDefinition => ({
					name: row.name,
					desc: row.desc,
					visible: row.visible,
					render: (setting: Setting) => this.renderRow(setting, row),
				}),
			);
			return section.heading ? [{ type: "group", heading: section.heading, items }] : items;
		});
	}

	/** Fallback for Obsidian versions older than 1.13. */
	display(): void {
		this.renderLegacy();
	}

	private renderLegacy(): void {
		const { containerEl } = this;
		containerEl.empty();
		this.resetState();
		for (const section of this.sections()) {
			if (section.heading) new Setting(containerEl).setName(section.heading).setHeading();
			for (const row of section.rows) {
				if (row.visible?.() === false) continue;
				this.renderRow(new Setting(containerEl), row);
			}
		}
	}

	private underlineChoices(): [UnderlineStyle, string][] {
		return [
			["wavy", t("settings.appearance.wavy")],
			["dotted", t("settings.appearance.dotted")],
			["solid", t("settings.appearance.solid")],
		];
	}

	/** A dropdown row for a setting that holds one of a few values. */
	private choiceRow<K extends "statusBarMode" | "grammarUnderline" | "spellingUnderline">(
		name: string,
		desc: string | undefined,
		key: K,
		choices: [GrammalecteSettings[K], string][],
	): Row {
		return {
			name,
			desc,
			render: (setting) =>
				setting.addDropdown((dropdown) => {
					for (const [value, label] of choices) dropdown.addOption(value, label);
					return dropdown.setValue(this.plugin.settings[key]).onChange(async (value) => {
						this.plugin.settings[key] = value as GrammalecteSettings[K];
						await this.plugin.saveAppearance();
					});
				}),
		};
	}

	private renderRow(setting: Setting, row: Row): void {
		setting.setName(row.name);
		if (row.desc) setting.setDesc(row.desc);
		row.render(setting);
	}

	private resetState(): void {
		this.pendingCommits.clear();
		this.urlNotes.clear();
		this.pendingAdds.clear();
	}

	/** Adds what was typed in the list fields and not added yet, so a redraw of the tab does not lose it. */
	private flushPending(): void {
		// The rows may survive a redraw, so the registry is kept: an add with nothing typed does nothing.
		for (const add of [...this.pendingAdds.values()]) add();
	}

	/** Shows or hides the rows that depend on another setting. */
	private redraw(): void {
		this.flushPending();
		const tab = this as unknown as Partial<DeclarativeTab>;
		if (this.declarative && typeof tab.update === "function") tab.update();
		else this.renderLegacy();
	}

	private sections(): Section[] {
		const provider = (): ProviderId => this.plugin.settings.provider;
		const networked = (): boolean => provider() === "local" || provider() === "remote";
		return [
			{ rows: [this.languageRow()] },
			{
				heading: t("settings.engine.heading"),
				rows: [
					{
						name: t("settings.provider.name"),
						desc: t("settings.provider.desc"),
						render: (setting) =>
							setting.addDropdown((dropdown) =>
								dropdown
									.addOption("local", t("settings.provider.local"))
									.addOption("remote", t("settings.provider.remote"))
									.addOption("js", t("settings.provider.js"))
									.setValue(this.plugin.settings.provider)
									.onChange(async (value) => {
										this.plugin.settings.provider = value as ProviderId;
										await this.plugin.saveSettings();
										this.redraw();
									}),
							),
					},
					this.serverRow(
						"localServerUrl",
						t("settings.server.localDesc"),
						() => provider() === "local",
						"http://localhost:8080",
					),
					this.serverRow(
						"remoteServerUrl",
						t("settings.server.remoteDesc"),
						() => provider() === "remote",
						"https://grammalecte.example.org",
					),
					{
						name: t("settings.insecure.name"),
						desc: t("settings.insecure.desc"),
						visible: networked,
						render: (setting) =>
							setting.addToggle((toggle) =>
								toggle.setValue(this.plugin.settings.allowInsecureHttp).onChange(async (value) => {
									this.plugin.settings.allowInsecureHttp = value;
									await this.plugin.saveSettings();
									for (const refresh of this.urlNotes.values()) refresh();
								}),
							),
					},
					this.engineRow(() => !networked()),
				],
			},
			{
				heading: t("settings.checking.heading"),
				rows: [
					this.toggleRow(t("settings.checking.asYouType"), t("settings.checking.asYouTypeDesc"), "checkAsYouType"),
					{
						name: t("settings.checking.delay"),
						desc: t("settings.checking.delayDesc"),
						render: (setting) =>
							setting.addSlider((slider) =>
								slider
									.setLimits(300, 5000, 100)
									.setValue(this.plugin.settings.debounceMs)
									.onChange(async (value) => {
										this.plugin.settings.debounceMs = value;
										await this.plugin.saveSettings(false);
									}),
							),
					},
					this.toggleRow(t("settings.checking.grammar"), undefined, "checkGrammar"),
					this.toggleRow(t("settings.checking.spelling"), undefined, "checkSpelling"),
					this.toggleRow(
						t("settings.checking.ignoreMarkdown"),
						t("settings.checking.ignoreMarkdownDesc"),
						"ignoreMarkdownSyntax",
					),
					this.toggleRow(
						t("settings.checking.ignoreTemplater"),
						t("settings.checking.ignoreTemplaterDesc"),
						"ignoreTemplater",
					),
					this.toggleRow(
						t("settings.checking.ignoreComments"),
						t("settings.checking.ignoreCommentsDesc"),
						"ignoreComments",
					),
					this.toggleRow(
						t("settings.checking.ignoreInlineFields"),
						t("settings.checking.ignoreInlineFieldsDesc"),
						"ignoreInlineFields",
					),
					this.toggleRow(
						t("settings.checking.ignoreUrls"),
						t("settings.checking.ignoreUrlsDesc"),
						"ignoreUrls",
					),
					this.toggleRow(
						t("settings.checking.ignorePhonetics"),
						t("settings.checking.ignorePhoneticsDesc"),
						"ignorePhonetics",
					),
					this.toggleRow(
						t("settings.checking.readLinkNames"),
						t("settings.checking.readLinkNamesDesc"),
						"readLinkNames",
					),
					this.toggleRow(
						t("settings.checking.ignoreListCapital"),
						t("settings.checking.ignoreListCapitalDesc"),
						"ignoreListItemCapital",
					),
					{
						name: t("settings.checking.maxLength"),
						desc: t("settings.checking.maxLengthDesc"),
						render: (setting) =>
							setting.addText((text) =>
								text.setValue(String(this.plugin.settings.maxTextLength)).onChange(async (value) => {
									const parsed = Number.parseInt(value, 10);
									if (Number.isFinite(parsed) && parsed > 0) {
										this.plugin.settings.maxTextLength = parsed;
										await this.plugin.saveSettings(false);
									}
								}),
							),
					},
				],
			},
			{
				heading: t("settings.card.heading"),
				rows: [
					{
						name: t("settings.card.ui"),
						desc: t("settings.card.uiDesc"),
						render: (setting) =>
							setting.addDropdown((dropdown) =>
								dropdown
									.addOption("card", t("settings.card.card"))
									.addOption("menu", t("settings.card.menu"))
									.setValue(this.plugin.settings.issueUi)
									.onChange(async (value) => {
										this.plugin.settings.issueUi = value as IssueUi;
										await this.plugin.saveSettings(false);
										this.redraw();
									}),
							),
					},
					{
						...this.toggleRow(t("settings.card.shortcuts"), t("settings.card.shortcutsDesc"), "cardShortcuts"),
						visible: () => this.plugin.settings.issueUi === "card",
					},
				],
			},
			{
				heading: t("settings.appearance.heading"),
				rows: [
					this.choiceRow(t("settings.appearance.statusBar"), t("settings.appearance.statusBarDesc"), "statusBarMode", [
						["breakdown", t("settings.appearance.breakdown")],
						["total", t("settings.appearance.total")],
						["hidden", t("settings.appearance.hidden")],
					]),
					this.choiceRow(
						t("settings.appearance.grammarUnderline"),
						t("settings.appearance.underlineDesc"),
						"grammarUnderline",
						this.underlineChoices(),
					),
					this.choiceRow(
						t("settings.appearance.spellingUnderline"),
						undefined,
						"spellingUnderline",
						this.underlineChoices(),
					),
				],
			},
			{
				heading: t("settings.bulk.heading"),
				rows: [
					{
						name: t("settings.bulk.ambiguity"),
						desc: t("settings.bulk.ambiguityDesc"),
						render: (setting) =>
							setting.addDropdown((dropdown) =>
								dropdown
									.addOption("skip", t("settings.bulk.skip"))
									.addOption("first", t("settings.bulk.first"))
									.setValue(this.plugin.settings.bulkFixAmbiguity)
									.onChange(async (value) => {
										this.plugin.settings.bulkFixAmbiguity = value as AmbiguityPolicy;
										await this.plugin.saveSettings(false);
									}),
							),
					},
				],
			},
			{
				heading: t("settings.bulk.familiesHeading"),
				rows: this.bulkFamilyRows(),
			},
			{
				heading: t("settings.shared.heading"),
				rows: this.sharedDictionaryRows(),
			},
			{
				heading: t("settings.exceptions.heading"),
				rows: [
					this.listRow(
						t("settings.exceptions.dictionary"),
						t("settings.exceptions.dictionaryDesc"),
						t("settings.exceptions.dictionaryPlaceholder"),
						this.plugin.settings.ignoredWords,
						{},
						{ removed: (word) => this.removeFromDictionary(word) },
					),
					this.listRow(
						t("settings.exceptions.rules"),
						t("settings.exceptions.rulesDesc"),
						t("settings.exceptions.rulesPlaceholder"),
						this.plugin.settings.ignoredRules,
					),
					this.listRow(
						t("settings.exceptions.patterns"),
						t("settings.exceptions.patternsDesc"),
						t("settings.exceptions.patternsPlaceholder"),
						this.plugin.settings.ignoredPatterns,
						{ lineOnly: true, accept: isValidPattern },
					),
				],
			},
		];
	}

	private languageRow(): Row {
		return {
			name: t("settings.language.name"),
			desc: t("settings.language.desc"),
			render: (setting) =>
				setting.addDropdown((dropdown) => {
					for (const option of LANGUAGE_SETTINGS) dropdown.addOption(option, t(`settings.language.${option}`));
					return dropdown.setValue(this.plugin.settings.language).onChange(async (value) => {
						this.plugin.settings.language = value as LanguageSetting;
						setLocale(resolveLocale(this.plugin.settings.language));
						await this.plugin.saveSettings(false);
						this.plugin.renderStatus();
						this.redraw();
					});
				}),
		};
	}

	private toggleRow(name: string, desc: string | undefined, key: ToggleKey): Row {
		return {
			name,
			desc,
			render: (setting) =>
				setting.addToggle((toggle) =>
					toggle.setValue(this.plugin.settings[key]).onChange(async (value) => {
						this.plugin.settings[key] = value;
						await this.plugin.saveSettings(false);
					}),
				),
		};
	}

	private sharedDictionaryRows(): Row[] {
		const enabled = (): boolean => this.plugin.settings.sharedDictionary;
		const unavailable = this.plugin.dictionary.obsidianAvailable ? "" : ` ${t("settings.shared.unavailable")}`;
		return [
			{
				name: t("settings.shared.enable"),
				desc: `${t("settings.shared.enableDesc")}${unavailable}`,
				render: (setting) =>
					setting.addToggle((toggle) =>
						toggle.setValue(enabled()).onChange(async (value) => {
							this.plugin.settings.sharedDictionary = value;
							await this.plugin.saveSettings(false);
							this.redraw();
						}),
					),
			},
			{
				name: t("settings.shared.path"),
				desc: t("settings.shared.pathDesc"),
				visible: enabled,
				render: (setting) =>
					setting.addText((text) => {
						// Applied when the field is left, so a half-typed path never creates a note.
						text.setValue(this.plugin.settings.sharedDictionaryPath);
						text.inputEl.addEventListener("blur", () => {
							const path = text.getValue().trim();
							if (path === this.plugin.settings.sharedDictionaryPath) return;
							this.plugin.settings.sharedDictionaryPath = path;
							void this.plugin.saveSettings(false).then(() => this.redraw());
						});
					}),
			},
			{
				...this.listRow(
					t("settings.shared.words"),
					t("settings.shared.wordsDesc"),
					t("settings.exceptions.dictionaryPlaceholder"),
					[],
					{},
					{
						load: () => this.plugin.dictionary.listWords(),
						added: async (words) => {
							let written = true;
							for (const word of words) written = (await this.plugin.dictionary.tryAdd(word)) && written;
							// The list must not show a word that was not written.
							if (!written) this.redraw();
						},
						removed: async (word) => {
							const removed = await this.plugin.removeSharedWord(word);
							// The plugin's own list may have held the word too.
							if (removed) this.redraw();
							return removed;
						},
					},
				),
				visible: enabled,
			},
			{
				name: t("settings.shared.import"),
				desc: t("settings.shared.importDesc"),
				visible: () => enabled() && this.plugin.settings.ignoredWords.length > 0,
				render: (setting) =>
					setting.addButton((button) =>
						button.setButtonText(t("settings.shared.importButton")).onClick(() => {
							this.importWords().catch((error: unknown) => console.error("Grammalecte:", error));
						}),
					),
			},
		];
	}

	/** A removal from the plugin's list, which reaches the note and Obsidian while sharing is on. */
	private async removeFromDictionary(word: string): Promise<boolean> {
		if (!this.plugin.settings.sharedDictionary) {
			await this.plugin.saveSettings(false);
			return true;
		}
		const removed = await this.plugin.removeSharedWord(word);
		// The list of the note's words shows the same word.
		if (removed) this.redraw();
		return removed;
	}

	/** Copies the plugin's words into the note, then shows them in the list of the note's words. */
	private async importWords(): Promise<void> {
		const count = await this.plugin.dictionary.tryImport(this.plugin.settings.ignoredWords);
		if (count === null) return;
		new Notice(`Grammalecte: ${t("settings.shared.imported", { count })}`);
		this.redraw();
	}

	/** One toggle per rule family that the "fix typography" commands may correct. */
	private bulkFamilyRows(): Row[] {
		const chosen = this.plugin.settings.bulkFixCategories;
		const families = [...KNOWN_CATEGORIES, ...chosen.filter((family) => !KNOWN_CATEGORIES.includes(family))];
		return families.map((family) => ({
			name: t("settings.bulk.family", { label: categoryLabel(family) }),
			desc: t("settings.bulk.familyDesc", { family }),
			render: (setting: Setting) =>
				setting.addToggle((toggle) =>
					toggle.setValue(chosen.includes(family)).onChange(async (value) => {
						const list = this.plugin.settings.bulkFixCategories;
						const index = list.indexOf(family);
						if (value && index < 0) list.push(family);
						if (!value && index >= 0) list.splice(index, 1);
						await this.plugin.saveSettings(false);
					}),
				),
		}));
	}

	/**
	 * A list of exceptions: one line per entry with a button to remove it, and a field to add
	 * entries (several at once when pasted, one per line or separated by commas).
	 */
	private listRow(
		name: string,
		desc: string,
		placeholder: string,
		values: string[],
		options: AddOptions = {},
		hooks: ListHooks = {},
	): Row {
		return {
			name,
			desc,
			render: (setting) => {
				setting.settingEl.addClass("grammalecte-list-setting");
				const list = setting.settingEl.createDiv({
					cls: "grammalecte-list",
					attr: { role: "list", "aria-label": name },
				});
				// Said by screen readers after an addition or a removal; the list itself is rebuilt each time.
				const announce = setting.settingEl.createDiv({
					cls: "grammalecte-announce",
					attr: { role: "status", "aria-live": "polite" },
				});
				const fail = (error: unknown): void => {
					new Notice(`Grammalecte: ${error instanceof Error ? error.message : String(error)}`, 8000);
				};
				const save = (): void => {
					this.plugin.saveSettings(false).catch(fail);
				};
				// Said again after a short pause, so a message identical to the last one is read again.
				const say = (message: string): void => {
					announce.setText("");
					window.setTimeout(() => announce.setText(message), 50);
				};
				let input: HTMLInputElement | null = null;
				const draw = (focusIndex?: number): void => {
					list.empty();
					if (values.length === 0) {
						list.createDiv({
							cls: "grammalecte-list-empty",
							text: t("settings.exceptions.empty"),
							attr: { role: "listitem" },
						});
						// On a phone, focusing the field would raise the keyboard after a removal: the button takes the focus instead.
						if (focusIndex !== undefined) {
							if (Platform.isMobile) addButton?.focus();
							else input?.focus();
						}
						return;
					}
					const buttons: HTMLButtonElement[] = [];
					for (const value of sortedEntries(values)) {
						const item = list.createDiv({ cls: "grammalecte-list-item", attr: { role: "listitem" } });
						item.createSpan({ cls: "grammalecte-list-value", text: value });
						const remove = item.createEl("button", {
							cls: "clickable-icon grammalecte-list-remove",
							attr: { type: "button", "aria-label": t("settings.exceptions.remove", { value }) },
						});
						setIcon(remove, "x");
						buttons.push(remove);
						remove.addEventListener("click", () => {
							const index = buttons.indexOf(remove);
							if (!removeEntry(values, value)) return draw(index);
							const done = (): void => {
								say(t("settings.exceptions.removed", { value }));
								draw(index);
							};
							if (!hooks.removed) {
								save();
								return done();
							}
							hooks.removed(value).then((removed) => {
								if (removed) return done();
								values.push(value);
								draw(index);
							}, fail);
						});
					}
					if (focusIndex !== undefined) buttons[Math.min(focusIndex, buttons.length - 1)]?.focus();
				};
				draw();
				hooks.load?.().then((entries) => {
					values.splice(0, values.length, ...entries);
					draw();
				}, fail);

				let typed = "";
				/** Adds the entries of `raw`. Duplicates are reported only when `notify` is true; a refused entry always is. */
				const addRaw = (raw: string, notify: boolean): AddResult => {
					const result = addEntries(values, raw, options);
					const notes: string[] = [];
					if (notify && result.duplicates.length > 0) {
						notes.push(t("settings.exceptions.duplicate", { value: result.duplicates.join(", ") }));
					}
					if (result.rejected.length > 0) {
						notes.push(t("settings.exceptions.invalid", { value: result.rejected.join(", ") }));
					}
					if (notes.length > 0) new Notice(`Grammalecte: ${notes.join(" ")}`);
					const messages = result.added.length > 0 ? [t("settings.exceptions.added", { count: result.added.length }), ...notes] : notes;
					if (result.added.length > 0) {
						draw();
						if (hooks.added) hooks.added(result.added).catch(fail);
						else save();
					}
					if (messages.length > 0) say(messages.join(" "));
					return result;
				};
				/** Adds what is typed. `notify` is false when the field is left, so a duplicate is not announced again. */
				const addTyped = (notify: boolean): void => {
					const { added, duplicates, rejected } = addRaw(typed, notify);
					if (added.length > 0 || (duplicates.length === 0 && rejected.length === 0)) {
						// An entry that was only a duplicate or refused stays in the field, so it can be corrected.
						typed = "";
						if (input) input.value = "";
					} else if (!options.lineOnly) {
						typed = typed.replace(/\s*[\r\n]+\s*/g, ", ");
						if (input) input.value = typed;
					}
				};
				const addPending = (): void => {
					if (typed.trim()) addTyped(false);
				};
				this.pendingAdds.set(name, addPending);
				let addButton: HTMLElement | null = null;
				setting
					.addText((text) => {
						input = text.inputEl;
						text.inputEl.setAttribute("aria-label", placeholder);
						text.setPlaceholder(placeholder).onChange((value) => {
							typed = value;
						});
						text.inputEl.addEventListener("keydown", (event) => {
							if (event.key !== "Enter" || event.isComposing) return;
							event.preventDefault();
							addTyped(true);
						});
						// An input drops the line breaks of a pasted list: take the text from the clipboard.
						// The pasted entries go straight into the list; what is already typed stays as it is.
						text.inputEl.addEventListener("paste", (event) => {
							const pasted = event.clipboardData?.getData("text") ?? "";
							if (!/[\r\n]/.test(pasted)) return;
							event.preventDefault();
							addRaw(pasted, true);
						});
						// What is typed and left is added, as the old text area saved it. Moving to a
						// button of this row is not leaving it: the click must find its button.
						text.inputEl.addEventListener("blur", (event) => {
							const next = event.relatedTarget;
							if (next instanceof Node && (list.contains(next) || addButton?.contains(next))) return;
							addPending();
						});
					})
					.addButton((button) => {
						addButton = button.buttonEl;
						button.buttonEl.setAttribute("aria-label", t("settings.exceptions.addTo", { name }));
						button.setButtonText(t("settings.exceptions.add")).onClick(() => addTyped(true));
					});
			},
		};
	}

	private serverRow(key: ServerKey, base: string, visible: () => boolean, placeholder: string): Row {
		return {
			name: t("settings.server.name"),
			desc: base,
			visible,
			render: (setting) => {
				// The URL is applied when the field is validated (Enter or focus lost), not on
				// every keystroke, so a half-typed address never reaches the checker.
				let typed = this.plugin.settings[key];
				let edited = false;
				// Identifies the running test; an edit of the URL makes a running test outdated.
				let testId = 0;
				let testButton: ButtonComponent | null = null;
				const apply = async () => {
					if (!edited) return;
					// Cleared before the save: a keystroke arriving meanwhile marks the field edited again.
					edited = false;
					const url = typed.trim();
					const previous = this.plugin.settings[key];
					if (url === previous) return;
					try {
						this.plugin.settings[key] = url;
						await this.plugin.saveSettings();
					} catch (error) {
						// Back to what is on disk, so that the next attempt writes again.
						this.plugin.settings[key] = previous;
						edited = true;
						throw error;
					}
				};
				// Created once, empty, so a screen reader announces the text put in it later.
				const statusEl = setting.infoEl.createDiv({
					cls: "grammalecte-server-status",
					attr: { role: "status", "aria-live": "polite" },
				});
				const refreshNote = (): void => {
					setting.setDesc(this.serverDesc(key, base, typed));
					const status = this.serverStatus.get(key);
					statusEl.setText(status?.text ?? "");
					statusEl.toggleClass("is-ok", status?.ok === true);
					statusEl.toggleClass("is-error", status?.ok === false);
				};
				this.pendingCommits.set(key, apply);
				this.urlNotes.set(key, refreshNote);

				setting
					.addText((text) => {
						text
							.setPlaceholder(placeholder)
							.setValue(typed)
							.onChange((value) => {
								typed = value;
								edited = true;
								testId += 1;
								testButton?.setDisabled(false);
								this.testSeq.set(key, (this.testSeq.get(key) ?? 0) + 1);
								this.serverStatus.delete(key);
								refreshNote();
							});
						text.inputEl.addEventListener("blur", () => {
							apply().catch((error: unknown) => {
								const message = error instanceof Error ? error.message : String(error);
								new Notice(`Grammalecte: ${message}`, 8000);
							});
						});
						text.inputEl.addEventListener("keydown", (event) => {
							if (event.key === "Enter" && !event.isComposing) text.inputEl.blur();
						});
					})
					.addButton((button) => {
						testButton = button;
						return button.setButtonText(t("settings.server.test")).onClick(async () => {
							const id = (testId += 1);
							const url = serverUrl({ ...this.plugin.settings, [key]: typed.trim() });
							const generation = this.generation;
							const seq = this.testSeq.get(key) ?? 0;
							const current = (): boolean => generation === this.generation && seq === (this.testSeq.get(key) ?? 0);
							const report = (text: string, ok: boolean | null): void => {
								if (!current()) return;
								this.serverStatus.set(key, { text, ok });
								// The row may have been drawn again since: refresh the latest one.
								(this.urlNotes.get(key) ?? refreshNote)();
							};
							button.setDisabled(true);
							report(t("settings.server.testing"), null);
							try {
								const version = await new ServerProvider(
									url,
									this.plugin.settings.provider === "remote" ? "remote" : "local",
									this.plugin.settings.allowInsecureHttp,
								).version();
								report(t("settings.server.reachable", { version, url }), true);
							} catch (error) {
								const reason = error instanceof Error ? error.message : String(error);
								report(t("settings.server.unreachable", { url, reason }), false);
							} finally {
								// An outdated test leaves the button to the edit (or the newer test) that replaced it.
								if (id === testId) {
									button.setDisabled(false);
									// A disabled button loses the focus; give it back.
									const active = document.activeElement;
									if (current() && (!active || active === document.body || active === button.buttonEl)) {
										button.buttonEl.focus();
									}
								}
							}
						});
					});
				refreshNote();
			},
		};
	}

	/** Description of a server row: what it is, how to start a local server, and the plain HTTP warning. */
	private serverDesc(key: ServerKey, base: string, url: string): string {
		const parts = [base];
		if (key === "localServerUrl") {
			parts.push(t("settings.server.startHint"));
		}
		if (checkServerUrl(url).status === "insecure") {
			parts.push(
				this.plugin.settings.allowInsecureHttp ? t("settings.server.insecureAllowed") : t("settings.server.insecureBlocked"),
			);
		}
		return parts.join(" ");
	}

	private engineRow(visible: () => boolean): Row {
		const base = t("settings.engine.desc");
		return {
			name: t("settings.engine.name"),
			desc: base,
			visible,
			render: (setting) => {
				const refreshStatus = async () => {
					const status = await engineStatus(this.plugin);
					const text = status.installed ? t("settings.engine.installed") : (status.problem ?? t("settings.engine.notInstalled"));
					setting.setDesc(`${base} ${text}`);
				};
				void refreshStatus();

				const buttons: ButtonComponent[] = [];
				const setBusy = (busy: boolean) => {
					for (const button of buttons) button.setDisabled(busy);
				};

				setting.addButton((button) => {
					buttons.push(button);
					return button
						.setButtonText(t("settings.engine.install"))
						.setCta()
						.onClick(async () => {
							setBusy(true);
							const notice = new Notice(`Grammalecte: ${t("settings.engine.starting")}`, 0);
							try {
								await installEngine(this.plugin, (message) => notice.setMessage(`Grammalecte: ${message}`));
								this.plugin.checker.reload();
								notice.setMessage(`Grammalecte: ${t("engine.installedNotice")}`);
							} catch (error) {
								notice.setMessage(`Grammalecte: ${error instanceof Error ? error.message : String(error)}`);
							} finally {
								window.setTimeout(() => notice.hide(), 5000);
								setBusy(false);
								await refreshStatus();
							}
						});
				});
				setting.addButton((button) => {
					buttons.push(button);
					return button.setButtonText(t("settings.engine.remove")).onClick(async () => {
						setBusy(true);
						try {
							await removeEngine(this.plugin);
							this.plugin.checker.reload();
							new Notice(`Grammalecte: ${t("settings.engine.removed")}`);
						} catch (error) {
							new Notice(`Grammalecte: ${error instanceof Error ? error.message : String(error)}`, 8000);
						} finally {
							setBusy(false);
							await refreshStatus();
						}
					});
				});
			},
		};
	}
}
