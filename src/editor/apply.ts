import type { Issue } from "../types";

/** The slice of an editor view needed to apply a suggestion. */
export interface ReplaceTarget {
	state: { sliceDoc(from: number, to: number): string };
	dispatch(spec: { changes: { from: number; to: number; insert: string }; selection: { anchor: number } }): void;
	focus(): void;
}

/**
 * Replaces the text of an issue, but only when the document still holds the
 * text the issue was found on. Returns false, leaving the document untouched,
 * when it moved or changed since the check.
 */
export function applyIssueReplacement(view: ReplaceTarget, issue: Issue, replacement: string): boolean {
	if (view.state.sliceDoc(issue.from, issue.to) !== issue.word) return false;
	view.dispatch({
		changes: { from: issue.from, to: issue.to, insert: replacement },
		selection: { anchor: issue.from + replacement.length },
	});
	view.focus();
	return true;
}
