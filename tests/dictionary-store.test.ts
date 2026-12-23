import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (load) => ({
	...(await load<Record<string, unknown>>()),
	normalizePath: (path: string) => path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, ""),
}));
vi.mock("../src/editor/extension", () => ({
	setIssuesEffect: { of: (value: unknown) => value },
	clearIssuesEffect: { of: () => null },
}));
const provider = vi.hoisted(() => ({ check: vi.fn(), unload: vi.fn(), suggest: vi.fn() }));
vi.mock("../src/providers", () => ({ createProvider: () => provider }));

import { Checker } from "../src/checker";
import { dictionaryWords } from "../src/dictionary/format";
import { PersonalDictionary } from "../src/dictionary/store";
import { obsidianSpeller, type SpellerSession } from "../src/dictionary/speller";
import { dictionaryHooks } from "../src/ui/dictionaryHooks";
import GrammalectePlugin from "../src/main";
import { GrammalecteSettingTab } from "../src/ui/settingsTab";
import { createDefaultSettings } from "../src/settings";

const NOTE = "Dictionnaire Grammalecte.md";
const DIR = "config/plugins/correcteur-grammalecte";
const FILE = `${DIR}/dictionnaire.json`;

function fakeSpeller(initial: string[] = []) {
	const words = new Set(initial);
	const list = vi.fn(async () => [...words]);
	const add = vi.fn((word: string) => Boolean(words.add(word)));
	const remove = vi.fn((word: string) => words.delete(word));
	const session: SpellerSession = {
		listWordsInSpellCheckerDictionary: list,
		addWordToSpellCheckerDictionary: add,
		removeWordFromSpellCheckerDictionary: remove,
	};
	return { words, session, list, add, remove };
}

const json = (...words: string[]) => JSON.stringify({ version: 1, words: words.map((word) => ({ word })) });

function setup(options: { files?: Record<string, string>; obsidian?: string[]; speller?: boolean; shared?: boolean; own?: string[] } = {}) {
	const files = new Map(Object.entries(options.files ?? {}));
	const adapter = {
		exists: vi.fn(async (path: string) => files.has(path)),
		read: vi.fn(async (path: string) => {
			const content = files.get(path);
			if (content === undefined) throw new Error("missing");
			return content;
		}),
		write: vi.fn(async (path: string, data: string) => void files.set(path, data)),
		list: vi.fn(async () => ({ files: [...files.keys()], folders: [] })),
	};
	const speller = fakeSpeller(options.obsidian);
	const settings = { ...createDefaultSettings(), sharedDictionary: options.shared ?? false, ignoredWords: options.own ?? [] };
	const host = { app: { vault: { adapter } }, manifest: { dir: DIR }, settings };
	const session = vi.fn(() => (options.speller === false ? null : speller.session));
	const dictionary = new PersonalDictionary(host as never, session);
	const stored = () => (JSON.parse(files.get(FILE) ?? "null") as { words: { word: string }[] }).words.map((entry) => entry.word);
	return { files, adapter, speller, settings, session, dictionary, stored };
}

const issues = (kind = "spelling") => [{ from: 0, to: 6, kind, message: "m", suggestions: [], ruleId: "s", word: "" }];
const silence = () => vi.spyOn(console, "error").mockImplementation(() => undefined);

afterEach(() => {
	vi.restoreAllMocks();
});

describe("creating the dictionary file", () => {
	it("creates it in the plugin folder from the plugin's list, each word once", async () => {
		const { dictionary, stored, settings } = setup({ own: ["Velune", "velune", "Kraxis"] });
		await dictionary.ensure();
		expect(stored()).toEqual(["Velune", "Kraxis"]);
		expect(settings.ignoredWords).toEqual(["Velune", "velune", "Kraxis"]);
	});

	it("also takes the words of the note when sharing was on, and leaves the note as it is", async () => {
		const note = "# Titre\n- Zorgan | m\n- velune\n";
		const { dictionary, stored, files } = setup({ shared: true, own: ["Velune"], files: { [NOTE]: note } });
		await dictionary.ensure();
		expect(stored()).toEqual(["Velune", "Zorgan"]);
		expect(files.get(NOTE)).toBe(note);
	});

	it("ignores the note when sharing was off", async () => {
		const { dictionary, files } = setup({ files: { [NOTE]: "Zorgan\n" } });
		await dictionary.ensure();
		expect(files.has(FILE)).toBe(false);
	});

	it("finds the note whatever the case of the chosen path", async () => {
		const { dictionary, stored } = setup({ shared: true, files: { "dictionnaire grammalecte.md": "Zorgan" } });
		await dictionary.ensure();
		expect(stored()).toEqual(["Zorgan"]);
	});

	it("does not rebuild the file from the old list once it was read", async () => {
		const { dictionary, files, stored } = setup({ own: ["Velune"] });
		await dictionary.tryRemove("Velune");
		await dictionary.tryAdd("Kraxis");
		files.delete(FILE);
		expect([...(await dictionary.keys())]).toEqual(["kraxis"]);
		await dictionary.tryAdd("Zorgan");
		expect(stored()).toEqual(["Kraxis", "Zorgan"]);
	});

	it("uses the backup, at startup too, when the file was cut short", async () => {
		const first = setup();
		await first.dictionary.tryAdd("Velune");
		const second = setup({ files: { [FILE]: "{", [`${FILE}.bak`]: first.files.get(`${FILE}.bak`) ?? "" } });
		silence();
		expect([...(await second.dictionary.keys())]).toEqual(["velune"]);
		expect(second.files.get(FILE)).toBe("{");
	});

	it("reads a file with a byte order mark, and refuses a later format", async () => {
		expect(await setup({ files: { [FILE]: `\uFEFF${json("Velune")}` } }).dictionary.list()).toEqual(["Velune"]);
		await expect(setup({ files: { [FILE]: '{"version": 2, "words": []}' } }).dictionary.list()).rejects.toThrow();
	});

	it("never takes the old words again once the file exists", async () => {
		const { dictionary } = setup({ own: ["Velune"], files: { [FILE]: json("Kraxis") } });
		await dictionary.ensure();
		expect(await dictionary.list()).toEqual(["Kraxis"]);
	});

	it("creates nothing while the note cannot be read, so that no word is lost", async () => {
		const { dictionary, adapter, files } = setup({ shared: true, files: { [NOTE]: "Zorgan" } });
		adapter.read.mockRejectedValueOnce(new Error("locked"));
		silence();
		await dictionary.ensure();
		expect(files.has(FILE)).toBe(false);
	});
});

describe("adding and removing words", () => {
	it("writes in the file, and leaves Obsidian alone while sharing is off", async () => {
		const { dictionary, stored, speller } = setup();
		expect(await dictionary.tryAdd("- Velune")).toBe(true);
		expect(stored()).toEqual(["Velune"]);
		expect([...speller.words]).toEqual([]);
	});

	it("writes in both, and removes from both, while sharing is on", async () => {
		const { dictionary, stored, speller } = setup({ shared: true });
		await dictionary.tryAdd("Velune");
		expect([...speller.words]).toEqual(["Velune"]);
		expect(await dictionary.tryRemove("velune")).toBe(true);
		expect(stored()).toEqual([]);
		expect([...speller.words]).toEqual([]);
	});

	it("keeps both words when two are added at once", async () => {
		const { dictionary, stored } = setup();
		await Promise.all([dictionary.tryAdd("Velune"), dictionary.tryAdd("Kraxis")]);
		expect(stored()).toEqual(["Velune", "Kraxis"]);
	});

	it("keeps what it does not know about an entry", async () => {
		const file = JSON.stringify({ version: 1, words: [{ word: "Velune", type: "nom" }] });
		const { dictionary, files } = setup({ files: { [FILE]: file } });
		await dictionary.tryAdd("Kraxis");
		expect(files.get(FILE)).toContain('"type": "nom"');
	});

	it.each(["not json", '{"words": 3}', '{"version": 1, "words": [1]}'])("never overwrites a damaged file: %s", async (content) => {
		const { dictionary, files, adapter } = setup({ files: { [FILE]: content } });
		silence();
		expect(await dictionary.tryAdd("Velune")).toBe(false);
		expect(await dictionary.tryRemove("Velune")).toBe(false);
		await expect(dictionary.list()).rejects.toThrow();
		expect(adapter.write).not.toHaveBeenCalled();
		expect(files.get(FILE)).toBe(content);
	});

	it("refuses an empty word", async () => {
		const { dictionary, adapter } = setup();
		expect(await dictionary.tryAdd("  ")).toBe(false);
		expect(adapter.write).not.toHaveBeenCalled();
	});

	it("leaves Obsidian alone when the file cannot be written", async () => {
		const { dictionary, adapter, speller } = setup({ shared: true, obsidian: ["Velune"], files: { [FILE]: json("Velune") } });
		adapter.write.mockRejectedValue(new Error("read only"));
		silence();
		expect(await dictionary.tryRemove("Velune")).toBe(false);
		expect(speller.remove).not.toHaveBeenCalled();
	});
});

describe("accepted words and checker", () => {
	it.each([
		[true, 0],
		[false, 1],
	])("with sharing %s, reports %i spelling issue for a word of Obsidian", async (shared, count) => {
		provider.check.mockResolvedValue(issues());
		const { dictionary, settings } = setup({ shared, obsidian: ["Velune"] });
		expect(await new Checker({ settings, dictionary } as never).check("Velune")).toHaveLength(count);
	});

	it("accepts the words of the file, for spelling only", async () => {
		const { dictionary, settings } = setup({ files: { [FILE]: json("Velune") } });
		provider.check.mockResolvedValue(issues());
		expect(await new Checker({ settings, dictionary } as never).check("Velune")).toHaveLength(0);
		provider.check.mockResolvedValue(issues("grammar"));
		expect(await new Checker({ settings, dictionary } as never).check("Velune")).toHaveLength(1);
	});

	it("sends the words of the file to Obsidian while sharing is on", async () => {
		const { dictionary, speller } = setup({ shared: true, files: { [FILE]: json("Velune") } });
		await dictionary.keys();
		expect([...speller.words]).toEqual(["Velune"]);
	});

	it("keeps the last words read when the file gets damaged", async () => {
		const { dictionary, files } = setup({ files: { [FILE]: json("Velune") } });
		await dictionary.keys();
		files.set(FILE, "{");
		silence();
		expect([...(await dictionary.keys())]).toEqual(["velune"]);
	});
});

describe("adding a word from the editor", () => {
	beforeEach(() => {
		vi.stubGlobal("window", { setTimeout: vi.fn(), clearTimeout: vi.fn() });
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("goes to the dictionary file, not to the settings", async () => {
		const instance = new (GrammalectePlugin as unknown as new () => GrammalectePlugin)();
		instance.settings = createDefaultSettings();
		const tryAdd = vi.spyOn(instance.dictionary, "tryAdd").mockResolvedValue(true);
		await instance.addIgnoredWord("Velune");
		expect(tryAdd).toHaveBeenCalledExactlyOnceWith("Velune");
		expect(instance.settings.ignoredWords).toEqual([]);
	});
});

describe("list of the settings tab", () => {
	it("reads the file, adds and removes through it, then reads it again", async () => {
		const dictionary = { list: vi.fn(async () => ["Velune"]), tryAddAll: vi.fn(async () => true), tryRemove: vi.fn(async () => true) };
		const changed = vi.fn();
		const reload = vi.fn();
		const hooks = dictionaryHooks({ dictionary, dictionaryChanged: changed } as never, reload);
		expect(await hooks.load?.()).toEqual(["Velune"]);
		await hooks.added?.(["Kraxis"]);
		expect(dictionary.tryAddAll).toHaveBeenCalledExactlyOnceWith(["Kraxis"]);
		expect(reload).toHaveBeenCalled();
		expect(await hooks.removed?.("Velune")).toBe(true);
		expect(dictionary.tryRemove).toHaveBeenCalledExactlyOnceWith("Velune");
		expect(changed).toHaveBeenCalledTimes(2);
	});
});

describe("settings tab", () => {
	it("holds the personal dictionary in one section, with nothing left of the note", () => {
		const plugin = { settings: createDefaultSettings(), dictionary: { obsidianAvailable: true } };
		const tab = new GrammalecteSettingTab({} as never, plugin as never);
		const groups = tab.getSettingDefinitions() as unknown as { heading?: string; items: { name: string }[] }[];
		const names = groups.flatMap((group) => group.items?.map((item) => item.name) ?? []);
		expect(groups.find((group) => group.heading === "Personal dictionary")?.items.map((item) => item.name)).toEqual([
			"Words",
			"Share with Obsidian's spellchecker",
		]);
		expect(names.filter((name) => /note of|dictionary note|words of the note|copy the/i.test(name))).toEqual([]);
	});
});

describe("lines of the old note", () => {
	it("reads the words only", () => {
		const note = "---\na: b\n---\n# T\n%%\nprive\n%%\n1. Velune\n- [ ] Kraxis | x\n```\ncode\n```\n";
		expect(dictionaryWords(note)).toEqual(["Velune", "Kraxis"]);
	});
});

describe("Obsidian's dictionary", () => {
	const session = fakeSpeller().session;

	it("is reached through electron.remote", () => {
		const load = () => ({ remote: { getCurrentWebContents: () => ({ session }) } });
		expect(obsidianSpeller(load)).toBe(session);
	});

	it("is absent when electron cannot be loaded, has no remote, or lacks a method", () => {
		expect(obsidianSpeller(() => { throw new Error("no electron"); })).toBeNull();
		expect(obsidianSpeller(() => ({}))).toBeNull();
		expect(obsidianSpeller(() => ({ remote: { getCurrentWebContents: () => ({ session: {} }) } }))).toBeNull();
		expect(obsidianSpeller(null)).toBeNull();
	});
});
