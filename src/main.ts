import { MarkdownView, Notice, Plugin } from "obsidian";
import type { EditorView } from "@codemirror/view";
import { Checker } from "./checker";
import { checkAndFix, type BulkScope } from "./editor/bulkCommands";
import { closeIssueCard } from "./editor/card";
import { createCheckerExtension } from "./editor/extension";
import { debounce } from "./debounce";
import { resolveLocale, setLocale, t } from "./i18n";
import { createDefaultSettings, sanitizeSettings, type GrammalecteSettings } from "./settings";
import { GrammalecteSettingTab } from "./ui/settingsTab";

/** Settings can change on every keystroke; open notes are re-checked once things settle. */
const REFRESH_DELAY_MS = 400;

export default class GrammalectePlugin extends Plugin {
	settings: GrammalecteSettings = createDefaultSettings();
	checker!: Checker;
	private readonly refreshEditors = debounce(() => this.refreshOpenEditors(), REFRESH_DELAY_MS);
	private statusBar: HTMLElement | null = null;
	private status: { count: number | null; truncated: boolean; error?: string; checking: boolean } = {
		count: null,
		truncated: false,
		checking: false,
	};

	async onload(): Promise<void> {
		await this.loadSettings();
		setLocale(resolveLocale(this.settings.language));
		this.checker = new Checker(this);
		this.registerEditorExtension(createCheckerExtension(this));
		this.statusBar = this.addStatusBarItem();
		this.statusBar.addClass("grammalecte-status");
		this.setStatus(null);

		this.addRibbonIcon("spell-check", t("commands.ribbon"), () => void this.checkActiveNote());

		this.addCommand({
			id: "check-note",
			name: t("commands.checkNote"),
			editorCallback: () => void this.checkActiveNote(),
		});
		this.addCommand({
			id: "clear-highlights",
			name: t("commands.clearHighlights"),
			editorCallback: () => {
				const view = this.activeEditorView();
				if (view) this.checker.clearView(view);
			},
		});
		this.addBulkCommand("fix-typography-note", t("commands.fixTypographyNote"), "families", false);
		this.addBulkCommand("fix-typography-selection", t("commands.fixTypographySelection"), "families", true);
		this.addBulkCommand("fix-all-note", t("commands.fixAllNote"), "everything", false);
		this.addCommand({
			id: "toggle-check-as-you-type",
			name: t("commands.toggleCheckAsYouType"),
			callback: async () => {
				this.settings.checkAsYouType = !this.settings.checkAsYouType;
				await this.saveSettings(false);
				new Notice(
					`Grammalecte: ${t(this.settings.checkAsYouType ? "notices.checkingAsYouType" : "notices.checkingOnDemand")}`,
				);
			},
		});

		this.addSettingTab(new GrammalecteSettingTab(this.app, this));
	}

	onunload(): void {
		this.refreshEditors.cancel();
		closeIssueCard();
		this.checker.unload();
	}

	async loadSettings(): Promise<void> {
		this.settings = sanitizeSettings(await this.loadData());
	}

	/**
	 * Persists settings and schedules a refresh of every open editor. The provider
	 * is rebuilt unless `rebuildProvider` is false; only settings that decide which
	 * engine or server is used need it.
	 */
	async saveSettings(rebuildProvider = true): Promise<void> {
		await this.saveData(this.settings);
		if (rebuildProvider) this.checker.reload();
		this.refreshEditors.call();
	}

	private refreshOpenEditors(): void {
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (!(leaf.view instanceof MarkdownView)) return;
			const view = editorViewOf(leaf.view);
			if (!view) return;
			if (this.settings.checkAsYouType) void this.checker.checkView(view);
			else this.checker.clearView(view);
		});
	}

	activeEditorView(): EditorView | null {
		const markdownView = this.app.workspace.getActiveViewOfType(MarkdownView);
		return markdownView ? editorViewOf(markdownView) : null;
	}

	async checkActiveNote(): Promise<void> {
		const view = this.activeEditorView();
		if (!view) {
			new Notice(`Grammalecte: ${t("notices.openNoteFirst")}`);
			return;
		}
		this.setStatus(null, false, undefined, true);
		await this.checker.checkView(view, true);
	}

	private addBulkCommand(id: string, name: string, scope: BulkScope, selectionOnly: boolean): void {
		this.addCommand({
			id,
			name,
			editorCallback: () => {
				const view = this.activeEditorView();
				if (view) {
					checkAndFix(this, view, scope, selectionOnly).catch((error: unknown) => {
						console.error("Grammalecte: bulk fix failed", error);
						new Notice(`Grammalecte: ${t("notices.bulkFailed")}`);
					});
				}
			},
		});
	}

	async addIgnoredWord(word: string): Promise<void> {
		if (this.settings.ignoredWords.includes(word)) return;
		this.settings.ignoredWords.push(word);
		await this.saveSettings(false);
	}

	async addIgnoredRule(ruleId: string): Promise<void> {
		if (this.settings.ignoredRules.includes(ruleId)) return;
		this.settings.ignoredRules.push(ruleId);
		await this.saveSettings(false);
	}

	/** Updates the status bar: issue count, error message, or idle. */
	setStatus(count: number | null, truncated = false, error?: string, checking = false): void {
		this.status = { count, truncated, error, checking };
		this.renderStatus();
	}

	/** Draws the last status again, e.g. after the interface language changed. */
	renderStatus(): void {
		if (!this.statusBar) return;
		const { count, truncated, error, checking } = this.status;
		if (checking) {
			this.statusBar.setText(`Grammalecte: ${t("status.checking")}`);
			return;
		}
		if (error) {
			this.statusBar.setText(`Grammalecte: ${t("status.error")}`);
			this.statusBar.setAttr("aria-label", error);
			return;
		}
		this.statusBar.removeAttribute("aria-label");
		if (count === null) {
			this.statusBar.setText("Grammalecte");
			return;
		}
		const suffix = truncated ? ` (${t("status.partial")})` : "";
		this.statusBar.setText(count === 0 ? `Grammalecte: ${t("status.noIssue")}${suffix}` : `Grammalecte: ${count}${suffix}`);
	}
}

/** Obsidian exposes the underlying CodeMirror 6 view as `editor.cm`. */
function editorViewOf(markdownView: MarkdownView): EditorView | null {
	const cm = (markdownView.editor as unknown as { cm?: EditorView }).cm;
	return cm ?? null;
}
