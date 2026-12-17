import type { StatusBarMode } from "./settings";

/** How many issues of each kind the last check found. */
export interface IssueBreakdown {
	grammar: number;
	spelling: number;
}

export interface StatusState {
	count: number | null;
	truncated: boolean;
	error?: string;
	checking: boolean;
	breakdown?: IssueBreakdown;
}

/** The texts the status bar is made of; the caller translates them. */
export interface StatusLabels {
	checking: string;
	error: string;
	noIssue: string;
	partial: string;
	grammar: string;
	spelling: string;
	open: string;
	/** The product name and its separator, e.g. "Grammalecte:" (French puts a space before the colon). */
	prefix: string;
}

export function countBreakdown(issues: readonly { kind: string }[]): IssueBreakdown {
	let grammar = 0;
	let spelling = 0;
	for (const issue of issues) {
		if (issue.kind === "grammar") grammar++;
		else if (issue.kind === "spelling") spelling++;
	}
	// A kind that is neither leaves the sum short of the total: the status bar then shows the total only.
	return { grammar, spelling };
}

/** The text of the status bar item, without its icon. */
export function statusText(state: StatusState, mode: StatusBarMode, labels: StatusLabels): string {
	if (state.checking) return `${labels.prefix} ${labels.checking}`;
	if (state.error) return `${labels.prefix} ${labels.error}`;
	if (state.count === null) return "Grammalecte";
	const suffix = state.truncated ? ` (${labels.partial})` : "";
	if (state.count === 0) return `${labels.prefix} ${labels.noIssue}${suffix}`;
	const { breakdown } = state;
	if (mode === "breakdown" && breakdown && breakdown.grammar + breakdown.spelling === state.count) {
		const parts: string[] = [];
		if (breakdown.grammar > 0) parts.push(`${breakdown.grammar} ${labels.grammar}`);
		if (breakdown.spelling > 0) parts.push(`${breakdown.spelling} ${labels.spelling}`);
		return `${labels.prefix} ${parts.join(", ")}${suffix}`;
	}
	return `${labels.prefix} ${state.count}${suffix}`;
}

/** The accessible name of the item: what is shown, then what a click does or why it failed. */
export function statusLabel(state: StatusState, mode: StatusBarMode, labels: StatusLabels): string {
	return `${statusText(state, mode, labels)}. ${statusTooltip(state, labels)}`;
}

/** The tooltip: the reason of an error, else what a click does. */
export function statusTooltip(state: StatusState, labels: StatusLabels): string {
	return !state.checking && state.error ? state.error : labels.open;
}
