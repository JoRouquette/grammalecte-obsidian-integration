import { t } from "../i18n";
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

/** The families Grammalecte reports that have a display name; any other family shows its own code. */
const CATEGORY_KEYS = ["apos", "nbsp", "unit", "esp", "tab", "typo", "num", "virg", "maj", "ocr", "mapos", "liga", "poncfin"] as const;

/** Families that only get a display name: Grammalecte reports them, but a bulk fix of them is not offered in the settings. */
const EXTRA_CATEGORY_KEYS = ["gn", "conj", "ppas", "infi", "imp", "sgpl", "neg", "conf", "pleo", "redon", "mc", "date"] as const;
type CategoryKey = (typeof CATEGORY_KEYS)[number] | (typeof EXTRA_CATEGORY_KEYS)[number];
const DISPLAYED_CATEGORIES: readonly string[] = [...CATEGORY_KEYS, ...EXTRA_CATEGORY_KEYS];

/** The families the settings tab offers; a family found only in the stored settings is offered too. */
export const KNOWN_CATEGORIES: readonly string[] = CATEGORY_KEYS;

/** The display name of a family, or undefined when Grammalecte reports one that has none: a bare code means nothing to a reader. */
export function knownCategoryLabel(category: string): string | undefined {
	return DISPLAYED_CATEGORIES.includes(category) ? t(`categories.${category as CategoryKey}`) : undefined;
}

export function categoryLabel(category: string): string {
	return knownCategoryLabel(category) ?? category;
}

export function byRule(ruleId: string): (issue: Issue) => boolean {
	return (issue) => issue.ruleId === ruleId;
}

export function byRules(ruleIds: Iterable<string>): (issue: Issue) => boolean {
	const wanted = new Set(ruleIds);
	return (issue) => wanted.has(issue.ruleId);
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
		// Indentation, and a hard line break (two spaces ending a line that goes on), carry meaning in Markdown.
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

/** How far ahead the line after a run of blanks is looked at, to tell a hard line break from stray blanks. */
const NEXT_LINE_LOOKAHEAD = 2000;

/**
 * True when the issue is blanks that Markdown may read as something: the indentation of a line,
 * or a hard line break. Stray blanks at the end of a line (one space, or before a blank line or
 * the end of the note) are plain typos and can go.
 */
function isEdgeWhitespace(state: BulkTarget["state"], issue: Issue): boolean {
	if (!/^[ \t]+$/.test(issue.word)) return false;
	const before = issue.from === 0 ? "\n" : state.sliceDoc(issue.from - 1, issue.from);
	if (before === "\n") return true;
	const rest = state.sliceDoc(issue.to, issue.to + NEXT_LINE_LOOKAHEAD);
	// sliceDoc gives "" past the end of the document: the blanks then end the last line.
	const lineBreak = rest.indexOf("\n");
	if (rest !== "" && lineBreak !== 0 && !(lineBreak === 1 && rest.startsWith("\r"))) return false;
	if (!/ {2}$/.test(issue.word)) return false;
	const nextLine = lineBreak === -1 ? "" : (rest.slice(lineBreak + 1).split("\n")[0] ?? "");
	return /\S/.test(nextLine);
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
	const tail = truncated ? t("bulk.truncatedTail") : "";
	if (plan.fixed === 0 && left === 0) return `${t("bulk.nothingToFix")}${tail}`;
	const parts: string[] = [];
	parts.push(plan.fixed === 0 ? t("bulk.nothingFixed") : t("bulk.fixed", { count: plan.fixed }));
	if (left > 0) {
		const reasons: string[] = [];
		if (plan.ambiguous > 0) reasons.push(t("bulk.reasonAmbiguous", { count: plan.ambiguous }));
		if (plan.unsafe > 0) reasons.push(t("bulk.reasonUnsafe", { count: plan.unsafe }));
		if (plan.stale > 0) reasons.push(t("bulk.reasonStale", { count: plan.stale }));
		if (plan.overlapping > 0) reasons.push(t("bulk.reasonOverlapping", { count: plan.overlapping }));
		parts.push(t("bulk.leftAlone", { count: left, reasons: reasons.join(", ") }));
	}
	return `${parts.join(", ")}.${tail}`;
}
