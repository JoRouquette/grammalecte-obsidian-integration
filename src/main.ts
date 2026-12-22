import { MarkdownView, Notice, Plugin, setIcon } from "obsidian";
import { switchToEditing, type ModeLeaf } from "./editMode";
import type { EditorView } from "@codemirror/view";
import { Checker } from "./checker";
import { checkAndFix, type BulkScope } from "./editor/bulkCommands";
import { closeIssueCard } from "./editor/card";
import { createCheckerExtension } from "./editor/extension";
import { ErrorsView, VIEW_TYPE_ERRORS } from "./panel/view";
import { debounce } from "./debounce";
import { wordKey } from "./dictionary/format";
import { SharedDictionary } from "./dictionary/shared";
import { resolveLocale, setLocale, t } from "./i18n";
import {
	UNDERLINE_STYLES,
	createDefaultSettings,
	sanitizeSettings,
	upgradeStoredSettings,
	type GrammalecteSettings,
} from "./settings";
import { statusLabel, statusText, type StatusLabels, type StatusState, type IssueBreakdown } from "./status";
import { GrammalecteSettingTab } from "./ui/settingsTab";

/** Settings can change on every keystroke; open notes are re-checked once things settle. */
const REFRESH_DELAY_MS = 400;

export default class GrammalectePlugin extends Plugin {
	settings: GrammalecteSettings = createDefaultSettings();
	checker!: Checker;
	readonly dictionary: SharedDictionary = new SharedDictionary(this);
	private readonly refreshEditors = debounce(() => this.refreshOpenEditors(), REFRESH_DELAY_MS);
	private statusBar: HTMLElement | null = null;
	private readonly issueListeners = new Set<(view: EditorView | null) => void>();
	private readonly viewPaths = new WeakMap<EditorView, string>();
	private lastMarkdownView: MarkdownView | null = null;
	/** Pages that carry the underline classes, so the cleanup also reaches a window that lost its notes. */
	private markedBodies = new Set<HTMLElement>();
	private status: StatusState = {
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
		// A click on the item opens the issues panel.
		this.statusBar.addClass("mod-clickable");
		this.statusBar.setAttr("role", "button");
		this.statusBar.setAttr("tabindex", "0");
		this.registerDomEvent(this.statusBar, "click", () => void this.openPanel());
		this.registerDomEvent(this.statusBar, "keydown", (event) => {
			if (event.key !== "Enter" && event.key !== " ") return;
			event.preventDefault();
			void this.openPanel();
		});
		this.applyAppearance();
		this.setStatus(null);

		this.registerView(VIEW_TYPE_ERRORS, (leaf) => new ErrorsView(leaf, this));
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				// Focusing the panel itself, or any other pane, does not change the note it describes.
				if (!(leaf?.view instanceof MarkdownView)) return;
				this.lastMarkdownView = leaf.view;
				this.notifyIssuesChanged(null);
			}),
		);
		// A window opened later (a note dragged out of the main window) needs the underline shape too.
		this.registerEvent(
			this.app.workspace.on("window-open", (_workspaceWindow, win) => this.markAppearance(win.document.body)),
		);
		this.registerEvent(
			this.app.workspace.on("window-close", (_workspaceWindow, win) => this.markedBodies.delete(win.document.body)),
		);
		// Opening another file in the same pane replaces the note without changing the active pane.
		this.registerEvent(
			this.app.workspace.on("file-open", () => this.notifyIssuesChanged(null)),
		);
		this.app.workspace.onLayoutReady(() => {
			this.lastMarkdownView = this.app.workspace.getActiveViewOfType(MarkdownView);
			this.notifyIssuesChanged(null);
		});

		this.addRibbonIcon("spell-check", t("commands.ribbon"), () => void this.checkActiveNote());
		this.addCommand({
			id: "open-panel",
			name: t("commands.openPanel"),
			callback: () => void this.openPanel(),
		});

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
		this.clearAppearance();
		this.refreshEditors.cancel();
		closeIssueCard();
		this.checker.unload();
	}

	async loadSettings(): Promise<void> {
		this.settings = sanitizeSettings(upgradeStoredSettings(await this.loadData()));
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

	/**
	 * Saves a display-only setting (status bar, underline shape): nothing is checked again,
	 * so the underlines and the count on screen stay as they are.
	 */
	async saveAppearance(): Promise<void> {
		await this.saveData(this.settings);
		this.applyAppearance();
		this.renderStatus();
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

	/** Shows the issues panel in the right sidebar, creating it the first time. */
	async openPanel(): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(VIEW_TYPE_ERRORS)[0] ?? null;
		if (!leaf) {
			leaf = workspace.getRightLeaf(false);
			if (!leaf) return;
			await leaf.setViewState({ type: VIEW_TYPE_ERRORS, active: true });
		}
		// The panel may have been dragged to the left sidebar: open the one that holds it.
		const root = leaf.getRoot();
		if (root === workspace.leftSplit && workspace.leftSplit.collapsed) workspace.leftSplit.expand();
		if (root === workspace.rightSplit && workspace.rightSplit.collapsed) workspace.rightSplit.expand();
		workspace.setActiveLeaf(leaf, { focus: true });
	}

	/** Calls `listener` whenever the issues of an editor change, or the focused note does. Returns a way to stop. */
	onIssuesChanged(listener: (view: EditorView | null) => void): () => void {
		this.issueListeners.add(listener);
		return () => this.issueListeners.delete(listener);
	}

	/** `view` is the editor whose issues changed, or null when only the focused note changed. */
	notifyIssuesChanged(view: EditorView | null): void {
		this.forgetOutcomeIfFileChanged(view ?? this.panelEditorView());
		for (const listener of this.issueListeners) {
			// One failing listener must not turn a good check into an error, nor starve the others.
			try {
				listener(view);
			} catch (error) {
				console.error("Grammalecte: issues listener failed", error);
			}
		}
	}

	/** Switches the pane that holds `view` from reading view to editing, where a fix can be placed and seen. Never rejects. */
	async ensureEditing(view: EditorView): Promise<void> {
		const leaf = this.app.workspace
			.getLeavesOfType("markdown")
			.find((candidate) => candidate.view instanceof MarkdownView && editorViewOf(candidate.view) === view);
		if (!(leaf?.view instanceof MarkdownView)) return;
		try {
			await switchToEditing(leaf as unknown as ModeLeaf);
		} catch (error) {
			// The switch is a convenience: a failure must not cancel the fix the user asked for.
			console.error("Correcteur Grammalecte: could not switch to editing mode", error);
		}
	}

	/** Makes the pane that holds `view` the active one, so the cursor and the commands follow. */
	activateEditor(view: EditorView): void {
		const leaf = this.app.workspace
			.getLeavesOfType("markdown")
			.find((candidate) => candidate.view instanceof MarkdownView && editorViewOf(candidate.view) === view);
		if (leaf) this.app.workspace.setActiveLeaf(leaf, { focus: true });
	}

	/**
	 * The editor the panel describes: the focused note, or else the last one that was.
	 * Clicking the panel moves the focus away from the note, hence the memory.
	 */
	panelEditorView(): EditorView | null {
		const active = this.activeEditorView();
		if (active) return active;
		const leaves = this.app.workspace.getLeavesOfType("markdown");
		const last = this.lastMarkdownView;
		if (last && leaves.some((leaf) => leaf.view === last)) return editorViewOf(last);
		// The remembered note was closed: describe another open one rather than none.
		this.lastMarkdownView = null;
		const other = leaves.find((leaf) => leaf.view instanceof MarkdownView)?.view;
		return other instanceof MarkdownView ? editorViewOf(other) : null;
	}

	/** Path of the note the panel describes, so a pane that opens another file starts afresh. */
	panelFilePath(): string | null {
		const view = this.panelEditorView();
		return view ? this.filePathOf(view) : null;
	}

	private filePathOf(view: EditorView): string {
		const leaf = this.app.workspace
			.getLeavesOfType("markdown")
			.find((candidate) => candidate.view instanceof MarkdownView && editorViewOf(candidate.view) === view);
		return leaf?.view instanceof MarkdownView ? (leaf.view.file?.path ?? "") : "";
	}

	/**
	 * A pane may keep its editor when it opens another file: the outcome of the previous note must not
	 * describe the new one. Switching tabs keeps the path, so it leaves the outcome alone.
	 */
	private forgetOutcomeIfFileChanged(view: EditorView | null): void {
		if (!view) return;
		const path = this.filePathOf(view);
		const previous = this.viewPaths.get(view);
		this.viewPaths.set(view, path);
		if (previous !== undefined && previous !== path) this.checker.forgetOutcome(view);
	}

	activeEditorView(): EditorView | null {
		const markdownView = this.app.workspace.getActiveViewOfType(MarkdownView);
		return markdownView ? editorViewOf(markdownView) : null;
	}

	async checkActiveNote(): Promise<void> {
		// From the panel the note is no longer focused: fall back to the one it describes.
		const view = this.panelEditorView();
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
		// When the shared note cannot be written, the word is kept in the plugin's own list.
		if (this.settings.sharedDictionary && (await this.dictionary.tryAdd(word))) {
			this.refreshEditors.call();
			return;
		}
		if (this.settings.ignoredWords.includes(word)) return;
		this.settings.ignoredWords.push(word);
		await this.saveSettings(false);
	}

	/**
	 * Removes a word while sharing is on: from the note, from Obsidian and from the plugin's own list,
	 * so that nothing brings it back. False when the note could not be written.
	 */
	async removeSharedWord(word: string): Promise<boolean> {
		if (!(await this.dictionary.tryRemove(word))) return false;
		const kept = this.settings.ignoredWords.filter((entry) => wordKey(entry) !== wordKey(word));
		// In place: the settings tab holds the same list.
		this.settings.ignoredWords.splice(0, this.settings.ignoredWords.length, ...kept);
		await this.saveSettings(false);
		this.refreshEditors.call();
		return true;
	}

	async addIgnoredRule(ruleId: string): Promise<void> {
		if (this.settings.ignoredRules.includes(ruleId)) return;
		this.settings.ignoredRules.push(ruleId);
		await this.saveSettings(false);
	}

	/** Updates the status bar: issue count, error message, or idle. */
	setStatus(
		count: number | null,
		truncated = false,
		error?: string,
		checking = false,
		breakdown?: IssueBreakdown,
	): void {
		this.status = { count, truncated, error, checking, breakdown };
		this.renderStatus();
	}

	private statusLabels(): StatusLabels {
		return {
			checking: t("status.checking"),
			error: t("status.error"),
			noIssue: t("status.noIssue"),
			partial: t("status.partial"),
			grammar: t("status.grammar"),
			spelling: t("status.spelling"),
			open: t("status.open"),
			prefix: t("status.prefix"),
		};
	}

	/** Draws the last status again, e.g. after the interface language or the display setting changed. */
	renderStatus(): void {
		const bar = this.statusBar;
		if (!bar) return;
		const hidden = this.settings.statusBarMode === "hidden";
		bar.toggleClass("grammalecte-hidden", hidden);
		if (hidden) return;
		bar.empty();
		const labels = this.statusLabels();
		const icon = bar.createSpan({ cls: "grammalecte-status-icon" });
		icon.setAttr("aria-hidden", "true");
		setIcon(icon, "spell-check");
		bar.createSpan({ text: statusText(this.status, this.settings.statusBarMode, labels) });
		// The accessible name keeps the visible text, so a screen reader or a voice command still finds it.
		bar.setAttr("aria-label", statusLabel(this.status, this.settings.statusBarMode, labels));
	}

	/** The pages of the main window and of every detached window that shows a note. */
	private appearanceBodies(): HTMLElement[] {
		const bodies = new Set<HTMLElement>([document.body, ...this.markedBodies]);
		this.app.workspace.iterateAllLeaves((leaf) => {
			bodies.add(leaf.view.containerEl.ownerDocument.body);
		});
		return [...bodies];
	}

	/** Puts the chosen underline shape of each kind on one page, and remembers it for the cleanup. */
	private markAppearance(body: HTMLElement): void {
		this.markedBodies.add(body);
		for (const style of UNDERLINE_STYLES) {
			body.classList.remove(`grammalecte-grammar-${style}`, `grammalecte-spelling-${style}`);
		}
		body.classList.add(
			`grammalecte-grammar-${this.settings.grammarUnderline}`,
			`grammalecte-spelling-${this.settings.spellingUnderline}`,
		);
	}

	/** Puts the chosen underline shapes on every window, for the stylesheet to read. */
	applyAppearance(): void {
		for (const body of this.appearanceBodies()) this.markAppearance(body);
	}

	private clearAppearance(): void {
		for (const body of this.appearanceBodies()) {
			for (const style of UNDERLINE_STYLES) {
				body.classList.remove(`grammalecte-grammar-${style}`, `grammalecte-spelling-${style}`);
			}
		}
		this.markedBodies.clear();
	}
}

/** Obsidian exposes the underlying CodeMirror 6 view as `editor.cm`. */
function editorViewOf(markdownView: MarkdownView): EditorView | null {
	const cm = (markdownView.editor as unknown as { cm?: EditorView }).cm;
	return cm ?? null;
}
