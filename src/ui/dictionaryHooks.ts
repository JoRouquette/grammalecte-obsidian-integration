import type GrammalectePlugin from "../main";

/** How a list row reads and saves entries that do not live in the settings. */
export interface ListHooks {
	/** Fills the list once the row is shown. */
	load?: () => Promise<string[]>;
	/** Saves new entries; by default the settings are saved. */
	added?: (entries: string[]) => Promise<unknown>;
	/**
	 * Saves a removal before the entry leaves the list; false keeps it. Null leaves the removal to the
	 * list itself, which then saves the settings.
	 */
	removed?: (entry: string) => Promise<boolean> | null;
}

type DictionaryPlugin = Pick<GrammalectePlugin, "dictionary" | "dictionaryChanged">;

/** The list of the personal dictionary reads and writes its file. */
export function dictionaryHooks(plugin: DictionaryPlugin, reload: () => void): ListHooks {
	return {
		load: () => plugin.dictionary.list(),
		added: async (entries) => {
			await plugin.dictionary.tryAddAll(entries);
			plugin.dictionaryChanged();
			// Read again: the file holds each word once, and not what it could not hold.
			reload();
		},
		removed: async (entry) => {
			const removed = await plugin.dictionary.tryRemove(entry);
			if (removed) plugin.dictionaryChanged();
			return removed;
		},
	};
}
