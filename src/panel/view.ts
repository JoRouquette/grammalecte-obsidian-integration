import { ItemView, Notice, Platform, setIcon, type WorkspaceLeaf } from "obsidian";
import { EditorView } from "@codemirror/view";
import type GrammalectePlugin from "../main";
import { applyIssueReplacement } from "../editor/apply";
import { byCategories, byRules, categoryLabel, knownCategoryLabel, type BulkOptions } from "../editor/bulk";
import { runBulkFix } from "../editor/bulkRun";
import { allIssues } from "../editor/extension";
import { debounce } from "../debounce";
import { t, type TranslationKey } from "../i18n";
import type { Issue } from "../types";
import {
	MAX_VISIBLE_ENTRIES,
	PANEL_FILTERS,
	SuggestionStore,
	buildEntries,
	categoryOf,
	countByKind,
	filterIssues,
	invisibleKind,
	limitEntries,
	showInvisibles,
	spellingWords,
	type InvisibleKind,
	type PanelCounts,
	type PanelEntry,
	type PanelFilter,
} from "./panelLogic";
import { bulkGroups } from "./dockLogic";

export const VIEW_TYPE_ERRORS = "correcteur-grammalecte-issues";

/** Pause after the last change before the list is drawn again. */
const RENDER_DELAY_MS = 150;

const FILTER_LABELS: Record<PanelFilter, TranslationKey> = {
	all: "panel.filterAll",
	grammar: "panel.filterGrammar",
	spelling: "panel.filterSpelling",
};

const INVISIBLE_LABELS: Record<InvisibleKind, TranslationKey> = {
	empty: "panel.empty_suggestion",
	space: "panel.space",
	nbsp: "panel.nbsp",
	nnbsp: "panel.nnbsp",
};

/** Side panel listing the issues of the note being edited. */
export class ErrorsView extends ItemView {
	private filter: PanelFilter = "all";
	private showAll = false;
	private stopListening: (() => void) | null = null;
	private readonly scheduleRender = debounce(() => this.render(), RENDER_DELAY_MS);
	/** First suggestions of the spelling entries, asked for as the list is drawn. */
	private closed = false;
	private readonly suggestions = new SuggestionStore(
		(word) => this.plugin.checker.suggest(word),
		() => this.scheduleRender.call(),
	);

	private toolbar!: HTMLElement;
	private countEl!: HTMLElement;
	/** Always present and read by screen readers: carries the count and the state messages. */
	private statusEl!: HTMLElement;
	private filterButtons = new Map<PanelFilter, HTMLButtonElement>();
	private body!: HTMLElement;
	/** Bulk fixes, pinned under the list. */
	private dock!: HTMLElement;
	private dockOpen = true;
	/** The note the list was drawn for: a different one starts again from the top. */
	private shownFor: EditorView | null = null;
	private shownPath: string | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly plugin: GrammalectePlugin,
	) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_TYPE_ERRORS;
	}

	getDisplayText(): string {
		return t("panel.title");
	}

	getIcon(): string {
		return "spell-check";
	}

	onOpen(): Promise<void> {
		const root = this.contentEl;
		root.empty();
		root.addClass("grammalecte-panel");
		// Outside the toolbar, which is hidden in the empty states: a hidden live region is never read.
		this.statusEl = root.createDiv({ cls: "grammalecte-panel-status" });
		this.statusEl.setAttr("role", "status");
		this.buildToolbar(root);
		this.body = root.createDiv({ cls: "grammalecte-panel-body" });
		this.body.setAttr("tabindex", "-1");
		this.dock = root.createDiv({ cls: "grammalecte-panel-dock" });
		this.dock.hide();
		this.stopListening = this.plugin.onIssuesChanged(() => this.scheduleRender.call());
		this.render();
		return Promise.resolve();
	}

	onClose(): Promise<void> {
		this.closed = true;
		this.scheduleRender.cancel();
		this.stopListening?.();
		this.stopListening = null;
		this.suggestions.clear();
		return Promise.resolve();
	}

	/** The toolbar lives as long as the panel: only its texts change, so the focus stays put. */
	private buildToolbar(root: HTMLElement): void {
		this.toolbar = root.createDiv({ cls: "grammalecte-panel-toolbar-wrap" });
		const bar = this.toolbar.createDiv({ cls: "grammalecte-panel-toolbar" });
		this.countEl = bar.createDiv({ cls: "grammalecte-panel-count" });
		const check = bar.createEl("button", { cls: "clickable-icon grammalecte-panel-check" });
		setIcon(check, "refresh-cw");
		check.setAttr("aria-label", t("panel.check"));
		check.addEventListener("click", () => void this.plugin.checkActiveNote());

		const tabs = this.toolbar.createDiv({ cls: "grammalecte-panel-filters" });
		tabs.setAttr("role", "group");
		tabs.setAttr("aria-label", t("panel.filters"));
		for (const filter of PANEL_FILTERS) {
			const button = tabs.createEl("button", { cls: "grammalecte-panel-filter" });
			button.addEventListener("click", () => {
				this.filter = filter;
				this.showAll = false;
				this.render();
			});
			this.filterButtons.set(filter, button);
		}
	}

	private updateToolbar(counts: PanelCounts): void {
		const total = counts.all === 1 ? t("panel.countOne") : t("panel.count", { count: counts.all });
		if (this.countEl.getText() !== total) this.countEl.setText(total);
		this.announce(total);
		for (const filter of PANEL_FILTERS) {
			const button = this.filterButtons.get(filter);
			if (!button) continue;
			button.setText(`${t(FILTER_LABELS[filter])} (${counts[filter]})`);
			const selected = this.filter === filter;
			button.toggleClass("is-active", selected);
			button.setAttr("aria-pressed", String(selected));
		}
	}

	/** Writes to the screen-reader region only when the text changes, so a redraw stays silent. */
	private announce(text: string): void {
		if (this.statusEl.getText() !== text) this.statusEl.setText(text);
	}

	/**
	 * Draws the panel again from the issues the editor holds now.
	 * `focusIndex` puts the focus back on that entry (or the nearest one) after the redraw.
	 */
	render(focusIndex?: number): void {
		// A redraw destroys the focused element: keep the focus on the same row (or the nearest) by itself.
		let keep = focusIndex;
		const active = this.body.ownerDocument.activeElement;
		// A suggestion arriving redraws the list: a focus on a fix button goes back to that button, not to the row.
		const onFix = focusIndex === undefined && active?.classList.contains("grammalecte-panel-fix") === true;
		if (keep === undefined && active && this.body.contains(active)) {
			const row = active.closest(".grammalecte-panel-item");
			if (row) keep = Array.from(this.body.querySelectorAll(".grammalecte-panel-item")).indexOf(row);
		}
		// The dock is rebuilt too: remember which of its controls had the focus (-1 for its title).
		let dockFocus: number | undefined;
		let dockBefore = 0;
		if (active && this.dock.contains(active)) {
			const buttons = Array.from(this.dock.querySelectorAll(".grammalecte-panel-dock-fix"));
			dockBefore = buttons.length;
			dockFocus = buttons.indexOf(active);
		}
		this.renderBody();
		if (dockFocus !== undefined) {
			const buttons = this.dock.querySelectorAll<HTMLElement>(".grammalecte-panel-dock-fix");
			// Same rows as before: the same button. Rows that changed: the title, never a neighbour's fix button.
			const sameRows = buttons.length === dockBefore && dockFocus >= 0;
			const back = (sameRows ? buttons[dockFocus] : undefined) ?? this.dock.querySelector<HTMLElement>("summary");
			(back ?? this.body).focus();
			return;
		}
		if (keep === undefined || keep < 0) return;
		const targets = this.body.querySelectorAll<HTMLElement>(".grammalecte-panel-go");
		const target = targets[Math.min(keep, targets.length - 1)];
		const fixButton = onFix ? target?.closest(".grammalecte-panel-item")?.querySelector<HTMLElement>(".grammalecte-panel-fix") : null;
		(fixButton ?? target ?? this.body).focus();
	}

	private renderBody(): void {
		// Nothing to ask for unless the list below says otherwise: drops the words of a list that is gone.
		this.suggestions.request([]);
		this.body.empty();
		this.dock.empty();
		this.dock.hide();
		const view = this.plugin.panelEditorView();
		if (!view) {
			this.toolbar.hide();
			this.shownFor = null;
			this.announce(t("panel.noNote"));
			this.body.createDiv({ cls: "grammalecte-panel-message", text: t("panel.noNote") });
			return;
		}
		const path = this.plugin.panelFilePath();
		if (view !== this.shownFor || path !== this.shownPath) {
			this.shownFor = view;
			this.shownPath = path;
			this.filter = "all";
			this.showAll = false;
		}

		const issues = allIssues(view);
		const outcome = this.plugin.checker.lastOutcome(view);
		if (issues.length === 0) {
			// Nothing to list: say why, and offer the check, instead of a bar of zeros.
			this.toolbar.hide();
			const cleanKey = outcome?.truncated ? "panel.emptyPartial" : "panel.empty";
			const text = outcome?.ok ? cleanKey : outcome ? "panel.failed" : "panel.notChecked";
			this.announce(t(text));
			this.body.createDiv({ cls: "grammalecte-panel-message", text: t(text) });
			if (!outcome?.ok) this.checkButton(this.body);
			return;
		}

		this.toolbar.show();
		this.updateToolbar(countByKind(issues));
		// The list may come from an earlier check: say when the last one failed or covered only part of the note.
		if (outcome?.ok === false) this.body.createDiv({ cls: "grammalecte-panel-notice", text: t("panel.failed") });
		if (outcome?.truncated) this.body.createDiv({ cls: "grammalecte-panel-notice", text: t("panel.partial") });

		// The dock follows the Grammar/Spelling filter, like the list: a filter that hides every grammar issue leaves nothing to fix in bulk.
		this.renderDock(view, filterIssues(issues, this.filter));

		const entries = buildEntries(issues, this.filter, (pos) => {
			const line = view.state.doc.lineAt(pos);
			return { number: line.number, from: line.from, text: line.text };
		});
		if (entries.length === 0) {
			this.body.createDiv({ cls: "grammalecte-panel-message", text: t("panel.nothingForFilter") });
			return;
		}
		const { shown, hidden } = limitEntries(entries, MAX_VISIBLE_ENTRIES, this.showAll);
		if (!this.closed) this.suggestions.request(spellingWords(shown));
		const list = this.body.createDiv({ cls: "grammalecte-panel-list" });
		list.setAttr("role", "list");
		shown.forEach((entry, index) => this.renderEntry(list, view, entry, index));
		if (hidden > 0) {
			const more = this.body.createDiv({ cls: "grammalecte-panel-notice" });
			more.createSpan({ text: (hidden === 1 ? t("panel.moreOne") : t("panel.more", { count: hidden })) + " " });
			const button = more.createEl("button", { text: t("panel.showAll") });
			button.addEventListener("click", () => {
				this.showAll = true;
				this.render(MAX_VISIBLE_ENTRIES);
			});
		}
	}

	/** Lists the bulk fixes the note offers, under the issues: the families ticked in the settings, then the most frequent rules. */
	private renderDock(view: EditorView, issues: readonly Issue[]): void {
		const groups = bulkGroups(view, issues, this.plugin.settings);
		if (groups.families === 0 && groups.rules.length === 0) return;
		this.dock.show();
		this.dock.setAttr("role", "region");
		// Named by its title, not by an aria-label: Obsidian shows an aria-label as a tooltip, which would cover every row.
		this.dock.setAttr("aria-labelledby", "grammalecte-panel-dock-title");
		const details = this.dock.createEl("details", { cls: "grammalecte-panel-dock-details" });
		details.open = this.dockOpen;
		details.addEventListener("toggle", () => {
			this.dockOpen = details.open;
		});
		const title = details.createEl("summary", { cls: "grammalecte-panel-dock-title", text: t("panel.bulkTitle") });
		title.id = "grammalecte-panel-dock-title";
		const list = details.createDiv({ cls: "grammalecte-panel-dock-list" });
		if (groups.families > 0) {
			const { bulkFixCategories } = this.plugin.settings;
			this.dockRow(view, list, t("panel.bulkFamilies"), undefined, groups.families, t("panel.bulkFamiliesTip", { count: groups.families }), { match: byCategories(bulkFixCategories) });
		}
		for (const group of groups.rules) {
			const tag = group.category ? knownCategoryLabel(group.category) : undefined;
			const example = group.example.trim() || showInvisibles(group.example);
			const tip = t("panel.bulkRuleTip", { count: group.count, example });
			this.dockRow(view, list, group.message || tag || t("panel.bulkRuleUnnamed"), group.message ? tag : undefined, group.count, group.message ? `${group.message} ${tip}` : tip, { match: byRules(group.ruleIds) }, t("panel.bulkExample", { example }));
		}
		if (groups.hidden > 0) {
			list.createDiv({
				cls: "grammalecte-panel-notice",
				text: groups.hidden === 1 ? t("panel.bulkMoreOne") : t("panel.bulkMore", { count: groups.hidden }),
			});
		}
	}

	private dockRow(
		view: EditorView,
		list: HTMLElement,
		label: string,
		tag: string | undefined,
		count: number,
		tip: string,
		options: Omit<BulkOptions, "ambiguity">,
		example?: string,
	): void {
		const row = list.createDiv({ cls: "grammalecte-panel-dock-row" });
		// Obsidian shows the closest aria-label on hover: the row's own, not the dock's.
		row.setAttr("aria-label", tip);
		const text = row.createDiv({ cls: "grammalecte-panel-dock-text" });
		if (tag) text.createDiv({ cls: "grammalecte-panel-dock-tag", text: tag });
		text.createDiv({ cls: "grammalecte-panel-dock-label", text: label });
		if (example) text.createDiv({ cls: "grammalecte-panel-dock-example", text: example });
		const button = row.createEl("button", { cls: "grammalecte-panel-dock-fix", text: t("panel.bulkFix", { count }) });
		button.setAttr("aria-label", t("panel.bulkFixLabel", { count, label }));
		button.addEventListener("click", () => {
			void this.plugin.ensureEditing(view).then(() => runBulkFix(this.plugin, view, options));
		});
	}

	private checkButton(parent: HTMLElement): void {
		const button = parent.createEl("button", { cls: "mod-cta grammalecte-panel-check-label", text: t("panel.check") });
		button.addEventListener("click", () => void this.plugin.checkActiveNote());
	}

	private renderEntry(list: HTMLElement, view: EditorView, entry: PanelEntry, index: number): void {
		const { issue, excerpt } = entry;
		const row = list.createDiv({ cls: `grammalecte-panel-item grammalecte-panel-item-${issue.kind}` });
		row.setAttr("role", "listitem");

		// The area that goes to the fault and the fix button are siblings: neither holds the other.
		const go = row.createDiv({ cls: "grammalecte-panel-go" });
		go.setAttr("role", "button");
		go.setAttr("tabindex", "0");
		const kind = t(issue.kind === "spelling" ? "panel.kindSpelling" : "panel.kindGrammar");
		// Named by its own content (aria-labelledby), not by an aria-label: Obsidian would show that label as a long tooltip over the card.
		const idBase = `grammalecte-panel-item-${index}`;
		go.setAttr("aria-labelledby", `${idBase}-head ${idBase}-context ${idBase}-message`);

		const head = go.createDiv({ cls: "grammalecte-panel-item-head" });
		head.id = `${idBase}-head`;
		head.createSpan({ cls: "grammalecte-panel-badge", text: kind });
		const category = categoryOf(issue);
		if (category !== undefined) head.createSpan({ cls: "grammalecte-panel-category", text: categoryLabel(category) });
		head.createSpan({ cls: "grammalecte-panel-line", text: t("panel.line", { line: entry.line }) });

		const context = go.createDiv({ cls: "grammalecte-panel-excerpt" });
		context.id = `${idBase}-context`;
		context.createSpan({ text: excerpt.before });
		context.createEl("mark", { cls: `grammalecte-panel-match is-${issue.kind}`, text: showInvisibles(excerpt.match) });
		context.createSpan({ text: excerpt.after });

		const message = go.createDiv({
			cls: "grammalecte-panel-message-text",
			text: issue.kind === "spelling" ? t("panel.unknownWord", { word: issue.word }) : issue.message,
		});
		message.id = `${idBase}-message`;

		const suggestion = issue.suggestions[0] ?? (issue.kind === "spelling" ? this.suggestions.first(issue.word) : undefined);
		if (suggestion !== undefined) {
			const invisible = invisibleKind(suggestion);
			const label = invisible ? t(INVISIBLE_LABELS[invisible]) : suggestion;
			const fix = row.createEl("button", { cls: "grammalecte-panel-fix", text: label });
			if (invisible) fix.addClass("is-invisible");
			fix.setAttr("aria-label", t("panel.fix", { suggestion: label }));
			fix.addEventListener("click", () => void this.fix(view, issue, suggestion, index));
		}

		const reveal = () => void this.reveal(view, issue, index);
		go.addEventListener("click", reveal);
		go.addEventListener("keydown", (event) => {
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				reveal();
			}
		});
	}

	/** Selects the faulty text in the note and brings it into view. */
	private async reveal(view: EditorView, issue: Issue, index: number): Promise<void> {
		const length = view.state.doc.length;
		const stale =
			issue.from < 0 ||
			issue.to > length ||
			issue.from >= issue.to ||
			view.state.sliceDoc(issue.from, issue.to) !== issue.word;
		if (stale) {
			new Notice(t("menu.staleSuggestion"));
			this.render(index);
			return;
		}
		// In reading view there is no cursor to move: switch the note to editing first.
		await this.plugin.ensureEditing(view);
		// The note may have changed while the pane switched: check again before moving the selection.
		if (view.state.sliceDoc(issue.from, issue.to) !== issue.word) {
			new Notice(t("menu.staleSuggestion"));
			this.render(index);
			return;
		}
		this.plugin.activateEditor(view);
		view.dispatch({
			selection: { anchor: issue.from, head: issue.to },
			effects: EditorView.scrollIntoView(issue.from, { y: "center" }),
		});
		view.focus();
		// On a phone the sidebar covers the note: close it so the selection can be seen.
		if (Platform.isMobile) this.app.workspace.rightSplit.collapse();
	}

	private async fix(view: EditorView, issue: Issue, replacement: string, index: number): Promise<void> {
		await this.plugin.ensureEditing(view);
		const result = applyIssueReplacement(view, issue, replacement);
		if (result === "stale") new Notice(t("menu.staleSuggestion"));
		else if (result === "unsafe") new Notice(t("menu.unsafeSuggestion"));
		this.render(index);
	}
}
