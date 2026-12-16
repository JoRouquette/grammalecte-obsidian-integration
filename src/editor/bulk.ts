import type { AmbiguityPolicy } from "../settings";
import type { Issue } from "../types";
import { isBoundedReplacement } from "./apply";
import { planRangeEdits, type RangeEdit } from "./minimal-edit";

/** The slice of an editor view needed to plan and apply a bulk fix. */
export interface BulkTarget {
	state: { sliceDoc(from: number, to: number): string };
	dispatch(spec: { changes: RangeEdit[] }): void;
}

export interface BulkOptions {
	/** Which issues are candidates. */
	match: (issue: Issue) => boolean;
	ambiguity: AmbiguityPolicy;
	/** Only issues lying entirely inside this range are candidates. */
	range?: { from: number; to: number };
}

/** The changes to apply, and why some candidates were left alone. */
export interface BulkPlan {
	/** Absolute document offsets, in increasing order, never overlapping. */
	changes: RangeEdit[];
	fixed: number;
	/** How many issues of each rule are fixed. */
	rules: Map<string, number>;
	/** Several suggestions and the policy is to skip. */
	ambiguous: number;
	/** The suggestion is out of bounds, or applying it would touch Markdown syntax. */
	unsafe: number;
	/** The document no longer holds the text the issue was found on. */
	stale: number;
	/** Another correction already covers part of the same text. */
	overlapping: number;
}

/** Display names of the families Grammalecte reports; any other family shows its own code. */
const CATEGORY_LABELS: Record<string, string> = {
	apos: "typographic apostrophe",
	nbsp: "non-breaking space",
	unit: "space before a unit",
	esp: "extra space",
	tab: "extra tab",
	typo: "typographic sign",
	num: "number formatting",
	virg: "comma",
	maj: "capital letter",
	ocr: "scanning error",
	mapos: "missing apostrophe",
	liga: "ligature",
	poncfin: "final punctuation",
};

/** The families the settings tab offers; a family found only in the stored settings is offered too. */
export const KNOWN_CATEGORIES: readonly string[] = Object.keys(CATEGORY_LABELS);

export function categoryLabel(category: string): string {
	return Object.prototype.hasOwnProperty.call(CATEGORY_LABELS, category) ? (CATEGORY_LABELS[category] ?? category) : category;
}

export function byRule(ruleId: string): (issue: Issue) => boolean {
	return (issue) => issue.ruleId === ruleId;
}

export function byCategories(categories: Iterable<string>): (issue: Issue) => boolean {
	const wanted = new Set(categories);
	return (issue) => issue.category !== undefined && wanted.has(issue.category);
}

/** Every issue that has a suggestion, whatever its rule. */
export function anyIssue(): (issue: Issue) => boolean {
	return () => true;
}

/** The edits that turn an issue into its replacement, or null when that cannot be done safely. */
function editsFor(issue: Issue, replacement: string): RangeEdit[] | null {
	if (issue.visible === undefined || issue.visible === issue.word) {
		return [{ from: issue.from, to: issue.to, insert: replacement }];
	}
	const edits = planRangeEdits(issue.word, issue.visible, replacement);
	if (!edits) return null;
	return edits.map((edit) => ({ from: issue.from + edit.from, to: issue.from + edit.to, insert: edit.insert }));
}

/**
 * Plans the correction of many issues at once. Each issue goes through the same
 * checks as a single suggestion (text unchanged since the check, bounded
 * replacement, Markdown syntax left alone). Issues whose text is covered by an
 * earlier correction are left alone, so the changes never overlap.
 */
export function planBulkFix(view: Pick<BulkTarget, "state">, issues: readonly Issue[], options: BulkOptions): BulkPlan {
	const plan: BulkPlan = { changes: [], fixed: 0, rules: new Map(), ambiguous: 0, unsafe: 0, stale: 0, overlapping: 0 };
	const { range } = options;
	const candidates = issues
		.filter((issue) => options.match(issue) && (!range || (issue.from >= range.from && issue.to <= range.to)))
		.sort((a, b) => a.from - b.from || a.to - b.to);

	let coveredUntil = -1;
	for (const issue of candidates) {
		const [replacement] = issue.suggestions;
		if (replacement === undefined) continue;
		if (issue.suggestions.length > 1 && options.ambiguity === "skip") {
			plan.ambiguous++;
			continue;
		}
		if (view.state.sliceDoc(issue.from, issue.to) !== issue.word) {
			plan.stale++;
			continue;
		}
		if (replacement === issue.word) continue;
		if (!isBoundedReplacement(issue.to - issue.from, replacement)) {
			plan.unsafe++;
			continue;
		}
		// Spaces at the start or end of a line can carry meaning in Markdown (hard line break, list indentation).
		if (isEdgeWhitespace(view.state, issue)) {
			plan.unsafe++;
			continue;
		}
		const edits = editsFor(issue, replacement);
		if (!edits) {
			plan.unsafe++;
			continue;
		}
		// The suggestion only differs from the text in masked syntax: nothing to change.
		if (edits.length === 0) continue;
		if (issue.from < coveredUntil) {
			plan.overlapping++;
			continue;
		}
		plan.changes.push(...edits);
		coveredUntil = Math.max(coveredUntil, issue.to);
		plan.fixed++;
		plan.rules.set(issue.ruleId, (plan.rules.get(issue.ruleId) ?? 0) + 1);
	}
	return plan;
}

/** True when the issue is only blanks standing at the start or at the end of a line. */
function isEdgeWhitespace(state: BulkTarget["state"], issue: Issue): boolean {
	if (!/^[ \t]+$/.test(issue.word)) return false;
	const before = issue.from === 0 ? "\n" : state.sliceDoc(issue.from - 1, issue.from);
	const after = state.sliceDoc(issue.to, issue.to + 1);
	// sliceDoc gives "" past the end of the document: the blanks then end the last line.
	return before === "\n" || after === "" || after === "\n" || after === "\r";
}

/** Applies a plan in one transaction, so a single undo reverts all of it. Returns the number of issues fixed. */
export function applyBulkFix(view: BulkTarget, plan: BulkPlan): number {
	if (plan.changes.length === 0) return 0;
	view.dispatch({ changes: plan.changes });
	return plan.fixed;
}

/** Candidates that were found but not corrected. */
export function leftAlone(plan: BulkPlan): number {
	return plan.ambiguous + plan.unsafe + plan.stale + plan.overlapping;
}

/** One line for the notice shown after a bulk fix. */
export function describeBulkFix(plan: BulkPlan, truncated = false): string {
	const left = leftAlone(plan);
	const tail = truncated ? " The note is longer than the checking limit: its end was not checked." : "";
	if (plan.fixed === 0 && left === 0) return `Nothing to fix.${tail}`;
	const parts: string[] = [];
	parts.push(plan.fixed === 0 ? "Nothing fixed" : `${plan.fixed} fixed`);
	if (left > 0) {
		const reasons: string[] = [];
		if (plan.ambiguous > 0) reasons.push(`${plan.ambiguous} with several suggestions`);
		if (plan.unsafe > 0) reasons.push(`${plan.unsafe} unsafe to apply`);
		if (plan.stale > 0) reasons.push(`${plan.stale} out of date`);
		if (plan.overlapping > 0) reasons.push(`${plan.overlapping} overlapping`);
		parts.push(`${left} left alone (${reasons.join(", ")})`);
	}
	return `${parts.join(", ")}.${tail}`;
}
