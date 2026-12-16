import { Notice } from "obsidian";
import type { EditorView } from "@codemirror/view";
import type GrammalectePlugin from "../main";
import { applyBulkFix, describeBulkFix, planBulkFix, type BulkOptions, type BulkPlan } from "./bulk";
import { allIssues } from "./extension";

export type MatchOptions = Omit<BulkOptions, "ambiguity">;

/** The issues currently shown in `view`, planned with the user's ambiguity policy. */
export function planForView(plugin: GrammalectePlugin, view: EditorView, options: MatchOptions): BulkPlan {
	return planBulkFix(view, allIssues(view), { ...options, ambiguity: plugin.settings.bulkFixAmbiguity });
}

/** Fixes the matching issues of `view` in one transaction and tells the user what happened. */
export function runBulkFix(plugin: GrammalectePlugin, view: EditorView, options: MatchOptions): BulkPlan {
	const plan = planForView(plugin, view, options);
	const applied = applyBulkFix(view, plan);
	new Notice(`Grammalecte: ${describeBulkFix(plan, (() => {
		const outcome = plugin.checker.lastOutcome(view);
		return outcome?.ok === true && outcome.truncated;
	})())}`);
	// The underlines of what was just fixed are out of date: check again to repaint them and the counter.
	if (applied > 0) plugin.checker.checkView(view).catch(() => undefined);
	return plan;
}
