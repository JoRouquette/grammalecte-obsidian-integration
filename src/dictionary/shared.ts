import { Notice, TFile, normalizePath, type App } from "obsidian";
import { t } from "../i18n";
import { DEFAULT_SETTINGS, type GrammalecteSettings } from "../settings";
import { appendWords, dictionaryWords, isEntry, lineWord, removeWords, wordKey } from "./format";
import { obsidianSpeller, type SpellerSession } from "./speller";

export interface DictionaryHost {
	app: App;
	settings: GrammalecteSettings;
}

/** The path of the dictionary note: always a Markdown file, so that it syncs and can be edited. */
export function dictionaryPath(chosen: string): string {
	const path = normalizePath(chosen.trim() || DEFAULT_SETTINGS.sharedDictionaryPath);
	return path.toLowerCase().endsWith(".md") ? path : `${path}.md`;
}

/**
 * The personal dictionary shared with Obsidian. The note in the vault is the reference; Obsidian's
 * own dictionary is read live and receives the words of the note, but is never copied into it.
 */
export class SharedDictionary {
	/**
	 * Reads and writes run one after the other: two of them cannot both create the note, and a check
	 * cannot send Obsidian a word that is being removed.
	 */
	private queue: Promise<unknown> = Promise.resolve();

	constructor(
		private readonly host: DictionaryHost,
		private readonly speller: () => SpellerSession | null = () => obsidianSpeller(),
	) {}

	private get path(): string {
		return dictionaryPath(this.host.settings.sharedDictionaryPath);
	}

	/** The note; a path written with another case still names it, as the file systems of desktops do. */
	private noteFile(): TFile | null {
		const { vault } = this.host.app;
		const file = vault.getAbstractFileByPath(this.path);
		if (file instanceof TFile) return file;
		const path = this.path.toLowerCase();
		return vault.getMarkdownFiles().find((candidate) => candidate.path.toLowerCase() === path) ?? null;
	}

	/** The words of the note, in its order. A note that does not exist holds none. */
	async noteWords(): Promise<string[]> {
		const file = this.noteFile();
		return file ? dictionaryWords(await this.host.app.vault.cachedRead(file)) : [];
	}

	/** The words of the note, each one once, as they are after the writes under way. */
	listWords(): Promise<string[]> {
		return this.enqueue(async () => {
			const words = new Map<string, string>();
			for (const word of await this.noteWords()) {
				if (!words.has(wordKey(word))) words.set(wordKey(word), word);
			}
			return [...words.values()];
		});
	}

	/** Keys of every word to accept: none while sharing is off, and then nothing is read. */
	async keys(): Promise<Set<string>> {
		if (!this.host.settings.sharedDictionary) return new Set();
		return this.enqueue(() => this.readAndSync());
	}

	private async readAndSync(): Promise<Set<string>> {
		let note: string[] = [];
		try {
			note = await this.noteWords();
		} catch (error) {
			console.error("Grammalecte: cannot read the shared dictionary", error);
		}
		const accepted = new Set(note.map(wordKey));
		try {
			const session = this.speller();
			if (session) {
				const known = new Set(await session.listWordsInSpellCheckerDictionary());
				for (const word of known) accepted.add(wordKey(word));
				for (const word of note) if (!known.has(word)) session.addWordToSpellCheckerDictionary(word);
			}
		} catch (error) {
			console.error("Grammalecte: cannot use Obsidian's dictionary", error);
		}
		return accepted;
	}

	/** Whether Obsidian's own dictionary can be reached on this device. */
	get obsidianAvailable(): boolean {
		return this.speller() !== null;
	}

	/** Writes the word in the note, then in Obsidian. False, with a notice, when the note cannot be written. */
	tryAdd(typed: string): Promise<boolean> {
		// What was typed or pasted may look like a line of the note: "- word".
		const word = lineWord(typed).normalize("NFC");
		if (!isEntry(word)) {
			new Notice(`Grammalecte: ${t("dictionary.notAWord", { value: typed })}`, 8000);
			return Promise.resolve(false);
		}
		return this.enqueue(async () => {
			try {
				await this.write((content) => appendWords(content, [word]));
			} catch (error) {
				this.reportWriteFailure(error);
				return false;
			}
			try {
				this.speller()?.addWordToSpellCheckerDictionary(word);
			} catch (error) {
				console.error("Grammalecte: cannot use Obsidian's dictionary", error);
			}
			return true;
		});
	}

	/**
	 * Removes the word from the note, then from Obsidian, in every case it is written there. False,
	 * with a notice, when the note cannot be written.
	 */
	tryRemove(word: string): Promise<boolean> {
		return this.enqueue(async () => {
			try {
				await this.write((content) => removeWords(content, word));
			} catch (error) {
				this.reportWriteFailure(error);
				return false;
			}
			if (!(await this.forget(word))) {
				console.warn("Grammalecte: Obsidian's dictionary still holds a removed word");
				new Notice(`Grammalecte: ${t("dictionary.keptByObsidian")}`, 8000);
			}
			return true;
		});
	}

	/** Removes the word from Obsidian's dictionary, when it can be reached. False when it stays there. */
	private async forget(word: string): Promise<boolean> {
		try {
			const session = this.speller();
			if (!session) return true;
			let gone = true;
			for (const known of await session.listWordsInSpellCheckerDictionary()) {
				if (wordKey(known) === wordKey(word)) gone = session.removeWordFromSpellCheckerDictionary(known) && gone;
			}
			return gone;
		} catch (error) {
			console.error("Grammalecte: cannot use Obsidian's dictionary", error);
			return false;
		}
	}

	/**
	 * Copies into the note the words it lacks, and says how many; `words` is not changed. Null, with a
	 * notice, when the note cannot be written.
	 */
	tryImport(words: readonly string[]): Promise<number | null> {
		return this.enqueue(async () => {
			let added = 0;
			try {
				await this.write((content) => {
					const next = appendWords(content, words);
					added = dictionaryWords(next).length - dictionaryWords(content).length;
					return next;
				});
			} catch (error) {
				this.reportWriteFailure(error);
				return null;
			}
			return added;
		});
	}

	private reportWriteFailure(error: unknown): void {
		console.error("Grammalecte: cannot write the shared dictionary", error);
		new Notice(`Grammalecte: ${t("dictionary.writeFailed")}`, 8000);
	}

	private enqueue<T>(task: () => Promise<T>): Promise<T> {
		const run = this.queue.then(task);
		this.queue = run.catch(() => undefined);
		return run;
	}

	/** Changes the note, creating it and its folder when the change gives it a first content. */
	private async write(change: (content: string) => string): Promise<void> {
		const { vault } = this.host.app;
		const file = this.noteFile();
		if (file) {
			await vault.process(file, change);
			return;
		}
		const content = change("");
		if (content === "") return;
		const folder = this.path.slice(0, Math.max(0, this.path.lastIndexOf("/")));
		if (folder && !vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
		await vault.create(this.path, content);
	}
}
