import {
	App,
	Notice,
	PluginSettingTab,
	Setting,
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
import { engineStatus, installEngine, removeEngine } from "../engine/installer";

type ServerKey = "localServerUrl" | "remoteServerUrl";
type ToggleKey = "checkAsYouType" | "checkGrammar" | "checkSpelling" | "ignoreMarkdownSyntax" | "cardShortcuts";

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
	}

	/** Shows or hides the rows that depend on another setting. */
	private redraw(): void {
		const tab = this as unknown as Partial<DeclarativeTab>;
		if (this.declarative && typeof tab.update === "function") tab.update();
		else this.renderLegacy();
	}

	private sections(): Section[] {
		const provider = (): ProviderId => this.plugin.settings.provider;
		const networked = (): boolean => provider() === "local" || provider() === "remote";
		return [
			{
				rows: [
					this.languageRow(),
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
					...this.bulkFamilyRows(),
				],
			},
			{
				heading: t("settings.exceptions.heading"),
				rows: [
					this.listRow(
						t("settings.exceptions.dictionary"),
						t("settings.exceptions.dictionaryDesc"),
						this.plugin.settings.ignoredWords,
					),
					this.listRow(
						t("settings.exceptions.rules"),
						t("settings.exceptions.rulesDesc"),
						this.plugin.settings.ignoredRules,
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

	private listRow(name: string, desc: string, values: string[]): Row {
		return {
			name,
			desc,
			render: (setting) =>
				setting.addTextArea((area) =>
					area
						.setPlaceholder(t("settings.exceptions.placeholder"))
						.setValue(values.join("\n"))
						.onChange(async (value) => {
							values.length = 0;
							values.push(
								...value
									.split("\n")
									.map((line) => line.trim())
									.filter(Boolean),
							);
							await this.plugin.saveSettings(false);
						}),
				),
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
				const refreshNote = (): void => {
					setting.setDesc(this.serverDesc(key, base, typed));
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
								refreshNote();
							});
						text.inputEl.addEventListener("blur", () => {
							apply().catch((error: unknown) => {
								const message = error instanceof Error ? error.message : String(error);
								new Notice(`Grammalecte: ${message}`, 8000);
							});
						});
						text.inputEl.addEventListener("keydown", (event) => {
							if (event.key === "Enter") text.inputEl.blur();
						});
					})
					.addButton((button) =>
						button.setButtonText(t("settings.server.test")).onClick(async () => {
							const url = serverUrl({ ...this.plugin.settings, [key]: typed.trim() });
							button.setDisabled(true);
							try {
								const version = await new ServerProvider(
									url,
									this.plugin.settings.provider === "remote" ? "remote" : "local",
									this.plugin.settings.allowInsecureHttp,
								).version();
								new Notice(t("settings.server.reachable", { version, url }));
							} catch (error) {
								new Notice(`Grammalecte: ${error instanceof Error ? error.message : String(error)}`, 8000);
							} finally {
								button.setDisabled(false);
							}
						}),
					);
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
