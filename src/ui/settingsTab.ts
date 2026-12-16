import {
	App,
	Notice,
	PluginSettingTab,
	Setting,
	type ButtonComponent,
	type SettingDefinition,
	type SettingDefinitionItem,
} from "obsidian";
import type GrammalectePlugin from "../main";
import { ServerProvider } from "../providers";
import { KNOWN_CATEGORIES, categoryLabel } from "../editor/bulk";
import { serverUrl, type AmbiguityPolicy, type ProviderId } from "../settings";
import { checkServerUrl } from "../url";
import { engineStatus, installEngine, removeEngine } from "../engine/installer";

type ServerKey = "localServerUrl" | "remoteServerUrl";
type ToggleKey = "checkAsYouType" | "checkGrammar" | "checkSpelling" | "ignoreMarkdownSyntax";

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
					{
						name: "Grammar checker",
						desc: "Where the text is analysed.",
						render: (setting) =>
							setting.addDropdown((dropdown) =>
								dropdown
									.addOption("local", "Local Grammalecte server")
									.addOption("remote", "Remote Grammalecte server")
									.addOption("js", "Bundled engine (offline, works on mobile)")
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
						"Address of the grammalecte-server.py instance running on this machine.",
						() => provider() === "local",
						"http://localhost:8080",
					),
					this.serverRow(
						"remoteServerUrl",
						"Address of a Grammalecte server you trust. Your note text is sent to it.",
						() => provider() === "remote",
						"https://grammalecte.example.org",
					),
					{
						name: "Allow unencrypted connections",
						desc: "Send your text over plain HTTP to a server that is not on this machine. Anyone on the network path can read it. Leave off unless you accept that.",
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
				heading: "Checking",
				rows: [
					this.toggleRow("Check as you type", "Re-check the note shortly after you stop typing.", "checkAsYouType"),
					{
						name: "Typing delay",
						desc: "How long to wait after the last keystroke, in milliseconds.",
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
					this.toggleRow("Grammar mistakes", undefined, "checkGrammar"),
					this.toggleRow("Spelling mistakes", undefined, "checkSpelling"),
					this.toggleRow(
						"Ignore Markdown syntax",
						"Blank out code, math, link targets and frontmatter before checking.",
						"ignoreMarkdownSyntax",
					),
					{
						name: "Maximum note length",
						desc: "Characters checked in a single pass; longer notes are checked up to this limit.",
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
				heading: "Bulk fixes",
				rows: [
					{
						name: "Several suggestions",
						desc: "What a bulk fix does with an issue whose rule offers more than one correction.",
						render: (setting) =>
							setting.addDropdown((dropdown) =>
								dropdown
									.addOption("skip", "Leave it alone")
									.addOption("first", "Take the first suggestion")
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
				heading: "Exceptions",
				rows: [
					this.listRow(
						"Personal dictionary",
						"Words that are never reported as misspelled.",
						this.plugin.settings.ignoredWords,
					),
					this.listRow(
						"Ignored rules",
						"Grammalecte rule identifiers that are never reported.",
						this.plugin.settings.ignoredRules,
					),
				],
			},
		];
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
			name: `Fix: ${categoryLabel(family)}`,
			desc: `Rule family "${family}". Ticked families are corrected by the "Fix typography" commands.`,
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
						.setPlaceholder("One entry per line")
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
			name: "Server URL",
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
						button.setButtonText("Test").onClick(async () => {
							const url = serverUrl({ ...this.plugin.settings, [key]: typed.trim() });
							button.setDisabled(true);
							try {
								const version = await new ServerProvider(
									url,
									this.plugin.settings.provider === "remote" ? "remote" : "local",
									this.plugin.settings.allowInsecureHttp,
								).version();
								new Notice(`Grammalecte ${version} reachable at ${url}.`);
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
			parts.push("Start the server with: python3 grammalecte-server.py -p 8080 (from the Grammalecte Python package).");
		}
		if (checkServerUrl(url).status === "insecure") {
			parts.push(
				this.plugin.settings.allowInsecureHttp
					? "Warning: this server uses plain HTTP over the network. Your text is sent unencrypted."
					: "This server uses plain HTTP over the network, so nothing is sent to it. Use https://, or allow unencrypted connections.",
			);
		}
		return parts.join(" ");
	}

	private engineRow(visible: () => boolean): Row {
		const base =
			"Downloads the official JavaScript engine (~9 MB) into the plugin folder. Checking then runs locally, in a worker.";
		return {
			name: "Grammalecte engine",
			desc: base,
			visible,
			render: (setting) => {
				const refreshStatus = async () => {
					const status = await engineStatus(this.plugin);
					const text = status.installed ? "Engine installed." : (status.problem ?? "Engine not installed yet.");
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
						.setButtonText("Install / update")
						.setCta()
						.onClick(async () => {
							setBusy(true);
							const notice = new Notice("Grammalecte: starting…", 0);
							try {
								await installEngine(this.plugin, (message) => notice.setMessage(`Grammalecte: ${message}`));
								this.plugin.checker.reload();
								notice.setMessage("Grammalecte: engine installed.");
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
					return button.setButtonText("Remove").onClick(async () => {
						setBusy(true);
						try {
							await removeEngine(this.plugin);
							this.plugin.checker.reload();
							new Notice("Grammalecte: engine removed.");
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
