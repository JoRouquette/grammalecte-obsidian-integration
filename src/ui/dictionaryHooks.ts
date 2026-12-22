import type GrammalectePlugin from "../main";

/** The two lists of words of the settings tab: the plugin's own and the note's. */
export type DictionaryList = "own" | "words";

/** How a list row reads and saves entries that do not live in the settings alone. */
export interface ListHooks {
	/** Names the list, so that another one can have it read again. */
	id?: DictionaryList;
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

type DictionaryPlugin = Pick<GrammalectePlugin, "settings" | "saveSettings" | "removeSharedWord" | "dictionary">;

/**
 * What the two lists of words do while the dictionary is shared: an addition or a removal in one of
 * them reaches the note and Obsidian, and the other list is read again.
 */
export function dictionaryHooks(
	plugin: DictionaryPlugin,
	reload: (list: DictionaryList) => void,
): { own: ListHooks; words: ListHooks } {
	const share = async (entries: string[]): Promise<void> => {
		for (const entry of entries) await plugin.dictionary.tryAdd(entry);
		// Read again: the note holds each word once, and not what it could not hold.
		reload("words");
	};
	const remove = async (entry: string, other: DictionaryList): Promise<boolean> => {
		const removed = await plugin.removeSharedWord(entry);
		if (removed) reload(other);
		return removed;
	};
	return {
		own: {
			id: "own",
			added: async (entries) => {
				await plugin.saveSettings(false);
				if (plugin.settings.sharedDictionary) await share(entries);
			},
			removed: (entry) => (plugin.settings.sharedDictionary ? remove(entry, "words") : null),
		},
		words: {
			id: "words",
			load: () => plugin.dictionary.listWords(),
			added: share,
			removed: (entry) => remove(entry, "own"),
		},
	};
}
