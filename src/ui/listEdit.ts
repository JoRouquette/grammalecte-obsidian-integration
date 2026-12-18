/** What happened when entries were typed or pasted into an exceptions list. */
export interface AddResult {
	/** The entries that were new. */
	added: string[];
	/** The entries that were already in the list. */
	duplicates: string[];
	/** The entries that the list refused, because `accept` said they are not valid. */
	rejected: string[];
}

export interface ParseOptions {
	/** One entry per line only, for values that may hold commas or semicolons (a pattern). */
	lineOnly?: boolean;
}

export interface AddOptions extends ParseOptions {
	/** Tells whether an entry may go into the list. */
	accept?: (entry: string) => boolean;
}

/**
 * Splits what was typed or pasted into entries: one per line, or separated by commas or
 * semicolons, so a list copied from the old one-per-line field still goes in at once.
 */
export function parseEntries(raw: string, options: ParseOptions = {}): string[] {
	return raw
		.split(options.lineOnly ? /[\r\n]+/ : /[\n,;]+/)
		.map((entry) => entry.trim())
		.filter(Boolean);
}

/** Adds the new entries to `values` (in place, at the end) and tells which ones were already there or refused. */
export function addEntries(values: string[], raw: string, options: AddOptions = {}): AddResult {
	const result: AddResult = { added: [], duplicates: [], rejected: [] };
	for (const entry of parseEntries(raw, options)) {
		if (options.accept && !options.accept(entry)) {
			if (!result.rejected.includes(entry)) result.rejected.push(entry);
			continue;
		}
		if (values.includes(entry) || result.added.includes(entry)) {
			if (!result.duplicates.includes(entry)) result.duplicates.push(entry);
			continue;
		}
		values.push(entry);
		result.added.push(entry);
	}
	return result;
}

/** Removes one entry from `values` (in place). Returns whether it was there. */
export function removeEntry(values: string[], entry: string): boolean {
	const index = values.indexOf(entry);
	if (index < 0) return false;
	values.splice(index, 1);
	return true;
}

/** The entries in the order they are shown: alphabetical, without touching the saved order. */
export function sortedEntries(values: readonly string[]): string[] {
	return [...values].sort((a, b) => a.localeCompare(b));
}
