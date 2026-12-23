import { Notice } from "obsidian";
import { untypedWords } from "../dictionary/types";
import { t } from "../i18n";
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
	/** Opens what else an entry can be told; a button is then shown on each entry. */
	edit?: (entry: string) => void;
	/** Goes through the entries still to be told it; a button is then shown beside "Add". */
	editAll?: () => void;
}

type DictionaryPlugin = Pick<GrammalectePlugin, "dictionary" | "dictionaryChanged">;

/** The list of the personal dictionary reads and writes its file. */
export function dictionaryHooks(plugin: DictionaryPlugin, reload: () => void, open?: (words: string[]) => void): ListHooks {
	return {
		...(open
			? {
					edit: (entry: string) => open([entry]),
					editAll: () => {
						plugin.dictionary.entries().then(
							(entries) => {
								const words = untypedWords(entries);
								if (words.length > 0) open(words.sort((a, b) => a.localeCompare(b)));
								else new Notice(`Grammalecte: ${t("wordModal.allTyped")}`);
							},
							(error: unknown) => new Notice(`Grammalecte: ${error instanceof Error ? error.message : String(error)}`, 8000),
						);
					},
				}
			: {}),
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
