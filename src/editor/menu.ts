import { Menu, Notice, Platform } from "obsidian";
import type { EditorView } from "@codemirror/view";
import type GrammalectePlugin from "../main";
import { applyIssueReplacement } from "./apply";
import { byCategories, byRule, categoryLabel, planBulkFix } from "./bulk";
import { runBulkFix } from "./bulkRun";
import { allIssues } from "./extension";
import type { Issue } from "../types";
import { safeDocumentationUrl } from "../url";

function applySuggestion(view: EditorView, issue: Issue, replacement: string): void {
	const result = applyIssueReplacement(view, issue, replacement);
	if (result === "stale") {
		new Notice("The text changed since it was checked, so the suggestion was not applied.");
	} else if (result === "unsafe") {
		new Notice("This suggestion could not be applied safely (links, formatting or unusual content). Edit the text by hand.");
	}
}

/** Adds the entries that fix every similar issue of the note at once. */
function addBulkItems(menu: Menu, plugin: GrammalectePlugin, view: EditorView, issue: Issue): void {
	if (issue.kind === "spelling") return;
	const issues = allIssues(view);
	const ambiguity = plugin.settings.bulkFixAmbiguity;
	const ofRule = planBulkFix(view, issues, { match: byRule(issue.ruleId), ambiguity });
	const { category } = issue;
	const ofCategory = category ? planBulkFix(view, issues, { match: byCategories([category]), ambiguity }) : null;
	const ruleCount = ofRule.fixed;
	const categoryCount = ofCategory?.fixed ?? 0;
	if (ruleCount < 2 && categoryCount < 2) return;

	menu.addSeparator();
	if (ruleCount > 1) {
		menu.addItem((item) =>
			item
				.setTitle(`Fix the ${ruleCount} occurrences of this rule`)
				.setIcon("replace-all")
				.onClick(() => runBulkFix(plugin, view, { match: byRule(issue.ruleId) })),
		);
	}
	if (category && categoryCount > ruleCount && categoryCount > 1) {
		menu.addItem((item) =>
			item
				.setTitle(`Fix all ${categoryCount} issues of type “${categoryLabel(category)}”`)
				.setIcon("replace-all")
				.onClick(() => runBulkFix(plugin, view, { match: byCategories([category]) })),
		);
	}
}

/** Opens the correction menu for an issue, fetching spelling suggestions if needed. */
export async function showIssueMenu(
	plugin: GrammalectePlugin,
	view: EditorView,
	issue: Issue,
	event: MouseEvent,
): Promise<void> {
	let suggestions = issue.suggestions;
	if (issue.kind === "spelling" && suggestions.length === 0) {
		suggestions = await plugin.checker.suggest(issue.word.normalize("NFC"));
	}

	const menu = new Menu();
	menu.addItem((item) => item.setTitle(issue.message).setIcon("spell-check").setDisabled(true));
	if (suggestions.length > 0) {
		menu.addSeparator();
		for (const suggestion of suggestions.slice(0, 10)) {
			menu.addItem((item) =>
				item.setTitle(suggestion).onClick(() => applySuggestion(view, issue, suggestion)),
			);
		}
	} else {
		menu.addItem((item) => item.setTitle("No suggestion").setDisabled(true));
	}

	addBulkItems(menu, plugin, view, issue);

	menu.addSeparator();
	if (issue.kind === "spelling") {
		menu.addItem((item) =>
			item
				.setTitle("Add to personal dictionary")
				.setIcon("book-plus")
				.onClick(async () => {
					await plugin.addIgnoredWord(issue.word.normalize("NFC"));
					new Notice(`“${issue.word}” added to your dictionary.`);
				}),
		);
	} else {
		menu.addItem((item) =>
			item
				.setTitle("Ignore this rule")
				.setIcon("ban")
				.onClick(async () => {
					await plugin.addIgnoredRule(issue.ruleId);
					new Notice(`Rule ${issue.ruleId} ignored.`);
				}),
		);
	}
	const url = safeDocumentationUrl(issue.url);
	if (url) {
		menu.addItem((item) =>
			item
				.setTitle("Learn more")
				.setIcon("external-link")
				.onClick(() => window.open(url, "_blank", "noopener,noreferrer")),
		);
	}

	if (Platform.isMobile) {
		menu.showAtPosition({ x: event.clientX, y: event.clientY });
	} else {
		menu.showAtMouseEvent(event);
	}
}
