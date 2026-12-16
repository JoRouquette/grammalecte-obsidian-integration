import type { Issue } from "../types";
import { planRangeEdits } from "./minimal-edit";

/** The slice of an editor view needed to apply a suggestion. */
export interface ReplaceTarget {
	state: { sliceDoc(from: number, to: number): string };
	dispatch(spec: {
		changes: { from: number; to: number; insert: string } | { from: number; to: number; insert: string }[];
		selection: { anchor: number };
	}): void;
	focus(): void;
}

/** Longest replacement accepted, unless the replaced range is longer than a quarter of it. */
const MIN_REPLACEMENT_LIMIT = 200;

/**
 * A suggestion comes from a server that may not be trusted: refuse one that is far
 * longer than what it replaces, or that holds line breaks, control characters or
 * bidirectional overrides.
 */
export function isBoundedReplacement(rangeLength: number, replacement: string): boolean {
	if (replacement.length > Math.max(MIN_REPLACEMENT_LIMIT, 4 * rangeLength)) return false;
	for (let i = 0; i < replacement.length; i++) {
		const code = replacement.charCodeAt(i);
		const control = code < 0x20 || (code >= 0x7f && code <= 0x9f);
		const bidi = (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
		if (control || bidi) return false;
	}
	return true;
}

/** What happened to a suggestion: applied, out of date, or unsafe to apply. */
export type ApplyResult = "applied" | "stale" | "unsafe";

/**
 * Replaces the text of an issue, but only when the document still holds the
 * text the issue was found on ("stale" otherwise). When the range covers
 * Markdown syntax that the checker never saw, only the words the suggestion
 * changes are edited, and the syntax is left alone; if that is impossible the
 * suggestion is not applied ("unsafe"). The document is untouched on refusal.
 */
export function applyIssueReplacement(view: ReplaceTarget, issue: Issue, replacement: string): ApplyResult {
	if (view.state.sliceDoc(issue.from, issue.to) !== issue.word) return "stale";
	if (!isBoundedReplacement(issue.to - issue.from, replacement)) return "unsafe";
	if (issue.visible === undefined || issue.visible === issue.word) {
		view.dispatch({
			changes: { from: issue.from, to: issue.to, insert: replacement },
			selection: { anchor: issue.from + replacement.length },
		});
		view.focus();
		return "applied";
	}
	const edits = planRangeEdits(issue.word, issue.visible, replacement);
	if (!edits || edits.length === 0) return "unsafe";
	const changes = edits.map((edit) => ({ from: issue.from + edit.from, to: issue.from + edit.to, insert: edit.insert }));
	const last = edits[edits.length - 1];
	if (!last) return "unsafe";
	const shift = edits.reduce((sum, edit) => sum + edit.insert.length - (edit.to - edit.from), 0);
	view.dispatch({ changes, selection: { anchor: issue.from + last.to + shift } });
	view.focus();
	return "applied";
}
