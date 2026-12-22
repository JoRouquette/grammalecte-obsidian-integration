import { Notice, TFile, normalizePath, type App } from "obsidian";
import { t } from "../i18n";
import { DEFAULT_SETTINGS, type GrammalecteSettings } from "../settings";
import { appendWords, dictionaryWords, isEntry, lineWord, wordKey } from "./format";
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
	/** Writes run one after the other, so that two of them cannot both create the note. */
	private writes: Promise<unknown> = Promise.resolve();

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

	/** Keys of every word to accept: none while sharing is off, and then nothing is read. */
	async keys(): Promise<Set<string>> {
		if (!this.host.settings.sharedDictionary) return new Set();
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
	async tryAdd(typed: string): Promise<boolean> {
		// What was typed or pasted may look like a line of the note: "- word".
		const word = lineWord(typed).normalize("NFC");
		if (!isEntry(word)) {
			new Notice(`Grammalecte: ${t("dictionary.notAWord", { value: typed })}`, 8000);
			return false;
		}
		try {
			await this.write((content) => appendWords(content, [word]));
		} catch (error) {
			console.error("Grammalecte: cannot write the shared dictionary", error);
			new Notice(`Grammalecte: ${t("dictionary.writeFailed")}`, 8000);
			return false;
		}
		try {
			this.speller()?.addWordToSpellCheckerDictionary(word);
		} catch (error) {
			console.error("Grammalecte: cannot use Obsidian's dictionary", error);
		}
		return true;
	}

	/** Changes the note, creating it and its folder when the change gives it a first content. */
	private write(change: (content: string) => string): Promise<void> {
		const run = this.writes.then(async () => {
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
		});
		this.writes = run.catch(() => undefined);
		return run;
	}
}
