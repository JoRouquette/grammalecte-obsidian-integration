import { Notice, normalizePath, type App } from "obsidian";
import { t } from "../i18n";
import { DEFAULT_SETTINGS, type GrammalecteSettings } from "../settings";
import { dictionaryWords, lineWord, wordKey } from "./format";
import { obsidianSpeller, type SpellerSession } from "./speller";
import { acceptedForms, cleanForms, engineEntries, type EngineEntry, type Qualification, type TypedWord } from "./types";

export const DICTIONARY_FILE = "dictionnaire.json";
const FORMAT_VERSION = 1;

export interface DictionaryHost {
	app: App;
	manifest: { dir?: string };
	settings: GrammalecteSettings;
}

/** One word of the file. What else an entry holds is written back as it was read. */
export interface Entry {
	word: string;
	[key: string]: unknown;
}

interface Dictionary {
	version: number;
	words: Entry[];
	[key: string]: unknown;
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parse(content: string): Dictionary {
	// Some editors write a byte order mark, which JSON does not allow.
	const data: unknown = JSON.parse(content.replace(/^\uFEFF/, ""));
	// A file of a later format is not rewritten with the meaning of this one.
	if (!isObject(data) || (typeof data.version === "number" && data.version > FORMAT_VERSION) || !Array.isArray(data.words) || !data.words.every((e) => isObject(e) && typeof e.word === "string")) {
		throw new Error(`${DICTIONARY_FILE} does not hold a dictionary`);
	}
	return data as Dictionary;
}

/** Each word once, in the order given, whatever its case or Unicode form. */
function unique(words: readonly string[]): string[] {
	const kept = new Map<string, string>();
	for (const typed of words) {
		const word = typed.trim().normalize("NFC");
		if (word && !kept.has(wordKey(word))) kept.set(wordKey(word), word);
	}
	return [...kept.values()];
}

/**
 * The personal dictionary: a file of the plugin's folder, read again each time so that a synced
 * change is seen. While sharing is on, Obsidian's own dictionary is read too and receives its words.
 */
export class PersonalDictionary {
	/** Reads and writes run one after the other, so that none undoes another. */
	private queue: Promise<unknown> = Promise.resolve();
	/** What the file held at the last successful read or write, used while it cannot be read. */
	private last: Dictionary | null = null;
	private reported = false;

	constructor(
		private readonly host: DictionaryHost,
		private readonly speller: () => SpellerSession | null = () => obsidianSpeller(),
	) {}

	private get path(): string {
		const dir = this.host.manifest.dir;
		if (!dir) throw new Error(t("errors.pluginFolder"));
		return `${dir}/${DICTIONARY_FILE}`;
	}

	/** Creates the file when it is missing. Never rejects: a failure is reported and tried again later. */
	ensure(): Promise<void> {
		return this.enqueue(async () => {
			try {
				await this.load();
			} catch (error) {
				this.reportFailure("dictionary.readFailed", error);
			}
		});
	}

	/** The words of the file. Rejects when it cannot be read. */
	list(): Promise<string[]> {
		return this.enqueue(async () => this.words(await this.load()));
	}

	/** The words with their types. Rejects when the file cannot be read. */
	entries(): Promise<TypedWord[]> {
		return this.enqueue(async () => {
			const data = await this.load();
			this.reported = false;
			return data.words.map((entry) => ({ ...entry }));
		});
	}

	/** What the engine builds its own dictionary from. Never rejects: keys() reports a failure. */
	engineWords(): Promise<EngineEntry[]> {
		return this.enqueue(async () => {
			try {
				return engineEntries((await this.load()).words);
			} catch (error) {
				console.error("Grammalecte: cannot use the dictionary file", error);
				return engineEntries(this.last?.words ?? []);
			}
		});
	}

	/** Keys of every word and form to accept. */
	keys(): Promise<Set<string>> {
		return this.enqueue(async () => {
			let words: string[];
			let forms: string[];
			try {
				const data = await this.load();
				words = this.words(data);
				forms = data.words.flatMap(acceptedForms);
			} catch (error) {
				this.reportFailure("dictionary.readFailed", error);
				const known = await this.fallbackEntries();
				words = known.map((entry) => entry.word);
				forms = known.flatMap(acceptedForms);
			}
			const accepted = new Set(forms.map(wordKey));
			// Obsidian receives the words, not their forms: a removal then takes back what was given.
			if (this.host.settings.sharedDictionary) await this.sync(words, accepted);
			return accepted;
		});
	}

	/** Writes the type and forms of a word, or takes them off. False, with a notice, when it cannot. */
	qualify(word: string, qualification: Qualification | null): Promise<boolean> {
		return this.enqueue(async () => {
			try {
				const data = await this.load();
				// Removed since the window was opened, by another device for instance.
				if (!data.words.some((entry) => wordKey(entry.word) === wordKey(word))) {
					new Notice(`Grammalecte: ${t("wordModal.gone", { value: word })}`, 8000);
					return false;
				}
				const words = data.words.map((entry): Entry => {
					if (wordKey(entry.word) !== wordKey(word)) return entry;
					const next: Entry = { ...entry };
					delete next.type;
					delete next.forms;
					if (qualification) {
						next.type = qualification.type;
						const forms = cleanForms(qualification.type, qualification.forms);
						if (Object.keys(forms).length > 0) next.forms = forms;
					}
					return next;
				});
				await this.save({ ...data, words });
				return true;
			} catch (error) {
				console.error("Grammalecte: cannot write the dictionary file", error);
				new Notice(`Grammalecte: ${t("dictionary.writeFailed", { value: word })}`, 8000);
				return false;
			}
		});
	}

	/** Whether Obsidian's own dictionary can be reached on this device. */
	get obsidianAvailable(): boolean {
		return this.speller() !== null;
	}

	/** Writes the word in the file, then in Obsidian while sharing is on. False, with a notice, when it cannot. */
	tryAdd(typed: string): Promise<boolean> {
		return this.tryAddAll([typed]);
	}

	/** The same for several words, in one write. */
	tryAddAll(typed: readonly string[]): Promise<boolean> {
		// What was pasted may be a line of a list: "- word".
		const words = unique(typed.map(lineWord));
		if (words.length === 0) {
			new Notice(`Grammalecte: ${t("dictionary.notAWord", { value: typed.join(", ") })}`, 8000);
			return Promise.resolve(false);
		}
		return this.enqueue(async () => {
			try {
				const data = await this.load();
				const known = new Set(data.words.map((entry) => wordKey(entry.word)));
				const added = words.filter((word) => !known.has(wordKey(word))).map((word) => ({ word }));
				if (added.length > 0) await this.save({ ...data, words: [...data.words, ...added] });
			} catch (error) {
				console.error("Grammalecte: cannot write the dictionary file", error);
				new Notice(`Grammalecte: ${t("dictionary.writeFailed", { value: words.join(", ") })}`, 8000);
				return false;
			}
			try {
				const session = this.host.settings.sharedDictionary ? this.speller() : null;
				for (const word of words) session?.addWordToSpellCheckerDictionary(word);
			} catch (error) {
				console.error("Grammalecte: cannot use Obsidian's dictionary", error);
			}
			return true;
		});
	}

	/** Removes the word from the file, then from Obsidian while sharing is on. False, with a notice, when it cannot. */
	tryRemove(word: string): Promise<boolean> {
		return this.enqueue(async () => {
			try {
				const data = await this.load();
				await this.save({ ...data, words: data.words.filter((entry) => wordKey(entry.word) !== wordKey(word)) });
			} catch (error) {
				console.error("Grammalecte: cannot write the dictionary file", error);
				new Notice(`Grammalecte: ${t("dictionary.writeFailed", { value: word })}`, 8000);
				return false;
			}
			if (this.host.settings.sharedDictionary && !(await this.forget(word))) {
				console.warn("Grammalecte: Obsidian's dictionary still holds a removed word");
				new Notice(`Grammalecte: ${t("dictionary.keptByObsidian")}`, 8000);
			}
			return true;
		});
	}

	private words(data: Dictionary): string[] {
		this.reported = false;
		return data.words.map((entry) => entry.word);
	}

	private async load(): Promise<Dictionary> {
		const { adapter } = this.host.app.vault;
		if (await adapter.exists(this.path)) {
			this.last = parse(await adapter.read(this.path));
			return this.last;
		}
		// Removed or being replaced since it was read: the old sources would bring removed words back.
		if (this.last) return this.last;
		const data = { version: FORMAT_VERSION, words: (await this.formerWords()).map((word) => ({ word })) };
		// Nothing to take over: no empty file is written, which a synced device could receive over its words.
		if (data.words.length > 0) await this.save(data);
		return data;
	}

	/** Without a readable file: the last words read, else the backup's, else the plugin's old list. */
	private async fallbackEntries(): Promise<Entry[]> {
		if (this.last) return this.last.words;
		try {
			const { adapter } = this.host.app.vault;
			const backup = `${this.path}.bak`;
			if (await adapter.exists(backup)) return parse(await adapter.read(backup)).words;
		} catch (error) {
			console.error("Grammalecte: cannot read the backup of the dictionary", error);
		}
		return this.host.settings.ignoredWords.map((word) => ({ word }));
	}

	/**
	 * What earlier versions held: the plugin's list and, when the dictionary was shared, the note.
	 * Both are left as they are. A note that cannot be read rejects, so that no word is lost.
	 */
	private async formerWords(): Promise<string[]> {
		const { settings } = this.host;
		const words = [...settings.ignoredWords];
		if (settings.sharedDictionary) {
			const chosen = normalizePath(settings.sharedDictionaryPath.trim() || DEFAULT_SETTINGS.sharedDictionaryPath);
			const note = chosen.toLowerCase().endsWith(".md") ? chosen : `${chosen}.md`;
			const found = await this.findNote(note);
			if (found) words.push(...dictionaryWords(await this.host.app.vault.adapter.read(found)));
		}
		return unique(words);
	}

	/** The note; a path written with another case still names it. */
	private async findNote(path: string): Promise<string | null> {
		const { adapter } = this.host.app.vault;
		if (await adapter.exists(path)) return path;
		const folder = path.slice(0, Math.max(0, path.lastIndexOf("/")));
		if (folder && !(await adapter.exists(folder))) return null;
		const { files } = await adapter.list(folder || "/");
		return files.find((file) => file.toLowerCase() === path.toLowerCase()) ?? null;
	}

	/** The backup is written first: a write cut short leaves one of the two whole. */
	private async save(data: Dictionary): Promise<void> {
		const { adapter } = this.host.app.vault;
		const content = `${JSON.stringify(data, null, 2)}\n`;
		await adapter.write(`${this.path}.bak`, content);
		await adapter.write(this.path, content);
		this.last = data;
		this.reported = false;
	}

	private async sync(words: readonly string[], accepted: Set<string>): Promise<void> {
		try {
			const session = this.speller();
			if (!session) return;
			const known = new Set(await session.listWordsInSpellCheckerDictionary());
			for (const word of known) accepted.add(wordKey(word));
			for (const word of words) if (!known.has(word)) session.addWordToSpellCheckerDictionary(word);
		} catch (error) {
			console.error("Grammalecte: cannot use Obsidian's dictionary", error);
		}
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

	/** Every check reads the file: a damaged one is shown once, until it is read again. */
	private reportFailure(key: "dictionary.readFailed", error: unknown): void {
		console.error("Grammalecte: cannot use the dictionary file", error);
		if (this.reported) return;
		this.reported = true;
		new Notice(`Grammalecte: ${t(key)}`, 8000);
	}

	private enqueue<T>(task: () => Promise<T>): Promise<T> {
		const run = this.queue.then(task);
		this.queue = run.catch(() => undefined);
		return run;
	}
}
