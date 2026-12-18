import { byCategories, byRule, planBulkFix, type BulkTarget } from "../editor/bulk";
import type { AmbiguityPolicy } from "../settings";
import type { Issue } from "../types";

/** Rules listed in the dock at once; the most frequent come first. */
export const MAX_DOCK_RULES = 20;

/** A rule that went wrong several times in the note, and can be fixed in one go. */
export interface RuleGroup {
	ruleId: string;
	/** What Grammalecte says about the rule; empty when it differs from one occurrence to the next. */
	message: string;
	category?: string;
	/** Occurrences a bulk fix would correct. */
	count: number;
}

export interface BulkGroups {
	/** Issues of the families ticked in the settings that a bulk fix would correct. */
	families: number;
	rules: RuleGroup[];
	/** Rules left out of `rules` because of the limit. */
	hidden: number;
}

/**
 * The bulk fixes worth offering for the issues shown in the note. Counts are those of a real plan,
 * so an issue that would be left alone (several suggestions, unsafe, out of date) is not promised.
 */
export function bulkGroups(
	view: Pick<BulkTarget, "state">,
	issues: readonly Issue[],
	settings: { bulkFixCategories: readonly string[]; bulkFixAmbiguity: AmbiguityPolicy },
	max = MAX_DOCK_RULES,
): BulkGroups {
	const ambiguity = settings.bulkFixAmbiguity;
	const families =
		settings.bulkFixCategories.length === 0
			? 0
			: planBulkFix(view, issues, { match: byCategories(settings.bulkFixCategories), ambiguity }).fixed;

	const firstOfRule = new Map<string, Issue>();
	for (const issue of issues) {
		if (issue.kind === "grammar" && issue.suggestions.length > 0 && !firstOfRule.has(issue.ruleId)) {
			firstOfRule.set(issue.ruleId, issue);
		}
	}
	const rules: RuleGroup[] = [];
	for (const [ruleId, issue] of firstOfRule) {
		const count = planBulkFix(view, issues, { match: byRule(ruleId), ambiguity }).fixed;
		if (count < 2) continue;
		const sameMessage = issues.every((other) => other.ruleId !== ruleId || other.message === issue.message);
		rules.push({ ruleId, message: sameMessage ? issue.message : "", category: issue.category, count });
	}
	rules.sort((a, b) => b.count - a.count || a.ruleId.localeCompare(b.ruleId));
	return { families, rules: rules.slice(0, max), hidden: Math.max(0, rules.length - max) };
}