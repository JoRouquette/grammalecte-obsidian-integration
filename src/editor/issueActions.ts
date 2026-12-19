import { Notice } from "obsidian";
import type { EditorView } from "@codemirror/view";
import type GrammalectePlugin from "../main";
import { applyIssueReplacement } from "./apply";
import { byCategories, byRule, knownCategoryLabel, planBulkFix } from "./bulk";
import { runBulkFix } from "./bulkRun";
import { allIssues } from "./extension";
import { t } from "../i18n";
import type { Issue } from "../types";
import { safeDocumentationUrl } from "../url";

/** One thing the user can do about an issue, shown as a menu entry or a card button. */
export interface IssueAction {
	id: "fixRule" | "fixCategory" | "dictionary" | "ignoreRule" | "learnMore";
	label: string;
	icon: string;
	/** Lower-case letter that triggers it on the card. */
	key: string;
	run: () => void | Promise<void>;
}

/** Applies a suggestion, and says so when it cannot be applied. */
export function applySuggestion(view: EditorView, issue: Issue, replacement: string): void {
	const result = applyIssueReplacement(view, issue, replacement);
	if (result === "stale") {
		new Notice(t("menu.staleSuggestion"));
	} else if (result === "unsafe") {
		new Notice(t("menu.unsafeSuggestion"));
	}
}

/** The suggestions of an issue; a spelling issue asks the checker for them. */
export async function suggestionsFor(plugin: GrammalectePlugin, issue: Issue): Promise<string[]> {
	if (issue.kind === "spelling" && issue.suggestions.length === 0) {
		return plugin.checker.suggest(issue.word.normalize("NFC"));
	}
	return issue.suggestions;
}

/** The entries that fix every similar issue of the note at once; empty when there is nothing to batch. */
export function bulkActions(plugin: GrammalectePlugin, view: EditorView, issue: Issue): IssueAction[] {
	if (issue.kind === "spelling") return [];
	const issues = allIssues(view);
	const ambiguity = plugin.settings.bulkFixAmbiguity;
	const ofRule = planBulkFix(view, issues, { match: byRule(issue.ruleId), ambiguity });
	const { category } = issue;
	const ofCategory = category ? planBulkFix(view, issues, { match: byCategories([category]), ambiguity }) : null;
	const ruleCount = ofRule.fixed;
	const categoryCount = ofCategory?.fixed ?? 0;
	if (ruleCount < 2 && categoryCount < 2) return [];

	const actions: IssueAction[] = [];
	if (ruleCount > 1) {
		actions.push({
			id: "fixRule",
			label: t("menu.fixRule", { count: ruleCount }),
			icon: "replace-all",
			key: "r",
			run: () => {
				runBulkFix(plugin, view, { match: byRule(issue.ruleId) });
			},
		});
	}
	if (category && categoryCount > ruleCount && categoryCount > 1) {
		actions.push({
			id: "fixCategory",
			label: knownCategoryLabel(category)
				? t("menu.fixCategory", { count: categoryCount, label: knownCategoryLabel(category) ?? "" })
				: t("menu.fixCategoryUnnamed", { count: categoryCount }),
			icon: "replace-all",
			key: "t",
			run: () => {
				runBulkFix(plugin, view, { match: byCategories([category]) });
			},
		});
	}
	return actions;
}

/** Dictionary or ignore-rule entry, plus the documentation link when the rule has one. */
export function issueActions(plugin: GrammalectePlugin, issue: Issue): IssueAction[] {
	const actions: IssueAction[] = [];
	if (issue.kind === "spelling") {
		actions.push({
			id: "dictionary",
			label: t("menu.addToDictionary"),
			icon: "book-plus",
			key: "d",
			run: async () => {
				await plugin.addIgnoredWord(issue.word.normalize("NFC"));
				new Notice(t("menu.wordAdded", { word: issue.word }));
			},
		});
	} else {
		actions.push({
			id: "ignoreRule",
			label: t("menu.ignoreRule"),
			icon: "ban",
			key: "i",
			run: async () => {
				await plugin.addIgnoredRule(issue.ruleId);
				new Notice(t("menu.ruleIgnored", { rule: issue.ruleId }));
			},
		});
	}
	const url = safeDocumentationUrl(issue.url);
	if (url) {
		actions.push({
			id: "learnMore",
			label: t("menu.learnMore"),
			icon: "external-link",
			key: "l",
			run: () => {
				window.open(url, "_blank", "noopener,noreferrer");
			},
		});
	}
	return actions;
}
