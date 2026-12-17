import type { Issue } from "../types";

/** Which issues the panel lists. */
export type PanelFilter = "all" | "grammar" | "spelling";

export const PANEL_FILTERS: readonly PanelFilter[] = ["all", "grammar", "spelling"];

/** Characters of context kept on each side of the faulty text. */
export const EXCERPT_RADIUS = 28;

/** The line holding a position, as the editor reports it. */
export interface LineInfo {
	/** 1-based line number. */
	number: number;
	/** Offset of the first character of the line. */
	from: number;
	text: string;
}

/** The faulty text with a little of what surrounds it, cut on one line. */
export interface Excerpt {
	before: string;
	match: string;
	after: string;
}

export interface PanelEntry {
	issue: Issue;
	line: number;
	excerpt: Excerpt;
}

export interface PanelCounts {
	all: number;
	grammar: number;
	spelling: number;
}

export function countByKind(issues: readonly Issue[]): PanelCounts {
	let grammar = 0;
	let spelling = 0;
	for (const issue of issues) {
		if (issue.kind === "spelling") spelling++;
		else grammar++;
	}
	return { all: issues.length, grammar, spelling };
}

export function filterIssues(issues: readonly Issue[], filter: PanelFilter): Issue[] {
	return filter === "all" ? [...issues] : issues.filter((issue) => issue.kind === filter);
}

/** Cuts `line` around [from, to), marking what was left out with an ellipsis. */
export function excerptOf(line: string, from: number, to: number, radius = EXCERPT_RADIUS): Excerpt {
	const start = Math.min(Math.max(from, 0), line.length);
	const end = Math.min(Math.max(to, start), line.length);
	const beforeStart = Math.max(0, start - radius);
	const afterEnd = Math.min(line.length, end + radius);
	return {
		before: (beforeStart > 0 ? "…" : "") + line.slice(beforeStart, start).trimStart(),
		match: line.slice(start, end),
		after: line.slice(end, afterEnd).trimEnd() + (afterEnd < line.length ? "…" : ""),
	};
}

/** The entries to list: filtered, in document order, each with its line and excerpt. */
export function buildEntries(
	issues: readonly Issue[],
	filter: PanelFilter,
	lineAt: (pos: number) => LineInfo,
): PanelEntry[] {
	return filterIssues(issues, filter)
		.sort((a, b) => a.from - b.from || a.to - b.to)
		.map((issue) => {
			const line = lineAt(issue.from);
			return {
				issue,
				line: line.number,
				excerpt: excerptOf(line.text, issue.from - line.from, issue.to - line.from),
			};
		});
}

/** Entries shown at once: a very long list would be rebuilt at every check. */
export const MAX_VISIBLE_ENTRIES = 200;

export function limitEntries<T>(entries: readonly T[], max: number, showAll: boolean): { shown: T[]; hidden: number } {
	if (showAll || entries.length <= max) return { shown: [...entries], hidden: 0 };
	return { shown: entries.slice(0, max), hidden: entries.length - max };
}

/** Which kind of invisible text a string is, if it shows as nothing on screen. */
export type InvisibleKind = "empty" | "space" | "nbsp" | "nnbsp";

export function invisibleKind(text: string): InvisibleKind | null {
	if (text === "") return "empty";
	if (text.trim() !== "" && !/^[\u00a0\u202f]+$/.test(text)) return null;
	if (/^\u00a0+$/.test(text)) return "nbsp";
	if (/^\u202f+$/.test(text)) return "nnbsp";
	return text.trim() === "" ? "space" : null;
}

/** Shows no-break spaces as a visible mark, so that a highlighted space can be seen. */
export function showInvisibles(text: string): string {
	return text.replace(/[\u00a0\u202f]/g, "␣");
}
