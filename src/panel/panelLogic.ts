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

/** The rule family of a grammar issue, when Grammalecte reports one; a spelling issue has none worth showing. */
export function categoryOf(issue: Issue): string | undefined {
	if (issue.kind !== "grammar") return undefined;
	return issue.category === undefined || issue.category === "" ? undefined : issue.category;
}

/** How a word is looked up: composed form, like the card and the menu. */
function lookupForm(word: string): string {
	return word.normalize("NFC");
}

/**
 * The words of the spelling entries that still need a suggestion: each once, in list order,
 * without those whose issue already carries some.
 */
export function spellingWords(entries: readonly { issue: Issue }[]): string[] {
	const words = new Set<string>();
	for (const { issue } of entries) {
		if (issue.kind !== "spelling" || issue.suggestions.length > 0 || issue.word === "") continue;
		const word = lookupForm(issue.word);
		// A long token (identifier, hash, address) is no word to look up and would slow the checker down.
		if (word.length <= MAX_LOOKUP_LENGTH) words.add(word);
	}
	return [...words];
}

/** Longest word worth asking a suggestion for. */
export const MAX_LOOKUP_LENGTH = 40;

/** Requests running at once, and words remembered. */
export const SUGGESTION_CONCURRENCY = 3;
export const SUGGESTION_CACHE_SIZE = 500;

/**
 * First suggestions of spelling words, asked for on demand: the fault list comes without any.
 * Each word is asked once (a failure or an empty answer is remembered too, so it is not asked
 * again), at most `concurrency` requests run at the same time, and a newer `request` replaces the
 * words that have not started yet, so a list that moved on does not keep the checker busy.
 */
export class SuggestionStore {
	private readonly cache = new Map<string, string | undefined>();
	/** Words in flight, with the generation that asked for them. */
	private readonly running = new Map<string, number>();
	/** Words of the latest request: never evicted, or a list longer than the cache would ask for ever. */
	private wanted = new Set<string>();
	private queue: string[] = [];
	private active = 0;
	/** Raised by `clear`, so an answer that comes back after it is not kept. */
	private generation = 0;

	constructor(
		private readonly load: (word: string) => Promise<string[]>,
		private readonly onChange: () => void,
		private readonly concurrency = SUGGESTION_CONCURRENCY,
		private readonly maxCached = SUGGESTION_CACHE_SIZE,
	) {}

	/** The first suggestion known for `word`, if any. */
	first(word: string): string | undefined {
		return this.cache.get(lookupForm(word));
	}

	request(words: Iterable<string>): void {
		const forms = [...new Set([...words].map(lookupForm))];
		this.wanted = new Set(forms);
		this.queue = forms.filter((word) => !this.cache.has(word) && this.running.get(word) !== this.generation);
		this.pump();
	}

	clear(): void {
		this.generation++;
		this.cache.clear();
		this.wanted = new Set();
		this.queue = [];
	}

	private pump(): void {
		while (this.active < this.concurrency) {
			const word = this.queue.shift();
			if (word === undefined) return;
			this.active++;
			this.running.set(word, this.generation);
			void this.run(word, this.generation);
		}
	}

	private async run(word: string, generation: number): Promise<void> {
		let first: string | undefined;
		try {
			first = (await this.load(word)).find((suggestion) => suggestion !== "" && suggestion !== word);
		} catch {
			first = undefined;
		}
		if (this.running.get(word) === generation) this.running.delete(word);
		this.active--;
		if (generation === this.generation) {
			this.cache.set(word, first);
			for (const key of this.cache.keys()) {
				if (this.cache.size <= this.maxCached) break;
				if (!this.wanted.has(key)) this.cache.delete(key);
			}
			if (first !== undefined) this.onChange();
		}
		this.pump();
	}
}
