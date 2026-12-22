import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (load) => ({
	...(await load<Record<string, unknown>>()),
	TFile: class {
		constructor(public path = "") {}
	},
	normalizePath: (path: string) => path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, ""),
}));
vi.mock("../src/editor/extension", () => ({
	setIssuesEffect: { of: (value: unknown) => value },
	clearIssuesEffect: { of: () => null },
}));
const provider = vi.hoisted(() => ({ check: vi.fn(), unload: vi.fn(), suggest: vi.fn() }));
vi.mock("../src/providers", () => ({ createProvider: () => provider }));

import { TFile } from "obsidian";
import { Checker } from "../src/checker";
import { appendWords, dictionaryWords, removeWords } from "../src/dictionary/format";
import { SharedDictionary, dictionaryPath } from "../src/dictionary/shared";
import { obsidianSpeller, type SpellerSession } from "../src/dictionary/speller";
import { dictionaryHooks } from "../src/ui/dictionaryHooks";
import GrammalectePlugin from "../src/main";
import { createDefaultSettings, sanitizeSettings } from "../src/settings";

const PATH = "Dictionnaire Grammalecte.md";

function fakeVault(initial: Record<string, string> = {}) {
	const files = new Map(Object.entries(initial));
	const Note = TFile as unknown as new (path: string) => object;
	const make = (path: string) => new Note(path);
	return {
		files,
		getAbstractFileByPath: vi.fn((path: string) => (files.has(path) ? make(path) : null)),
		cachedRead: vi.fn(async (file: TFile) => files.get(file.path) ?? ""),
		process: vi.fn(async (file: TFile, change: (data: string) => string) => {
			const next = change(files.get(file.path) ?? "");
			files.set(file.path, next);
			return next;
		}),
		create: vi.fn(async (path: string, data: string) => {
			files.set(path, data);
			return make(path);
		}),
		createFolder: vi.fn(async () => undefined),
		getMarkdownFiles: vi.fn(() => [...files.keys()].map(make) as TFile[]),
	};
}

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

function setup(options: { files?: Record<string, string>; obsidian?: string[]; speller?: boolean; enabled?: boolean } = {}) {
	const vault = fakeVault(options.files);
	const speller = fakeSpeller(options.obsidian);
	const settings = { ...createDefaultSettings(), sharedDictionary: options.enabled ?? true };
	const host = { app: { vault }, settings };
	const session = vi.fn(() => (options.speller === false ? null : speller.session));
	const dictionary = new SharedDictionary(host as never, session);
	return { vault, speller, settings, session, dictionary };
}

describe("dictionary note", () => {
	it("reads one word per line, plain or in a list", () => {
		expect(dictionaryWords("Velune\n- Kraxis\n* Zorgan\r\n")).toEqual(["Velune", "Kraxis", "Zorgan"]);
	});

	it("skips the frontmatter, headings, comments and blank lines", () => {
		const note = "---\ntags: a\n---\n# Titre\n\n%% note %%\n<!-- x -->\nVelune\n";
		expect(dictionaryWords(note)).toEqual(["Velune"]);
	});

	it("takes the word before a bar, and keeps the line as it is when appending", () => {
		const note = "- Velune | prénom f\n";
		expect(dictionaryWords(note)).toEqual(["Velune"]);
		expect(appendWords(note, ["Kraxis"])).toBe("- Velune | prénom f\n- Kraxis\n");
	});

	it("does not append a word it already holds, whatever its case or Unicode form", () => {
		expect(appendWords("- \u00c9t\u00e9", ["e\u0301te\u0301", "Ete"])).toBe("- \u00c9t\u00e9\n- Ete\n");
		expect(appendWords("- Velune\n", ["velune"])).toBe("- Velune\n");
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

describe("shared dictionary", () => {
	it("is not read at all while the setting is off", async () => {
		const { dictionary, vault, session } = setup({ enabled: false, files: { [PATH]: "Velune" }, obsidian: ["Kraxis"] });
		expect([...(await dictionary.keys())]).toEqual([]);
		expect(vault.getAbstractFileByPath).not.toHaveBeenCalled();
		expect(session).not.toHaveBeenCalled();
	});

	it("unites the note and Obsidian's words, and leaves the note unchanged", async () => {
		const { dictionary, vault } = setup({ files: { [PATH]: "- Velune\n" }, obsidian: ["Kraxis"] });
		expect([...(await dictionary.keys())].sort()).toEqual(["kraxis", "velune"]);
		expect(vault.files.get(PATH)).toBe("- Velune\n");
		expect(vault.process).not.toHaveBeenCalled();
		expect(vault.create).not.toHaveBeenCalled();
	});

	it("adds the words of the note that Obsidian lacks, and removes none", async () => {
		const { dictionary, speller } = setup({ files: { [PATH]: "Velune\nKraxis\n" }, obsidian: ["Kraxis", "Zorgan"] });
		await dictionary.keys();
		expect(speller.add).toHaveBeenCalledExactlyOnceWith("Velune");
		expect(speller.remove).not.toHaveBeenCalled();
	});

	it("reads Obsidian again at every check", async () => {
		const { dictionary, speller } = setup();
		await dictionary.keys();
		speller.words.add("Zorgan");
		expect((await dictionary.keys()).has("zorgan")).toBe(true);
	});

	it("uses the note alone without Obsidian's dictionary", async () => {
		const { dictionary } = setup({ files: { [PATH]: "Velune" }, speller: false });
		expect([...(await dictionary.keys())]).toEqual(["velune"]);
	});

	it("keeps the note's words when Obsidian's dictionary fails", async () => {
		const { dictionary, speller } = setup({ files: { [PATH]: "Velune" } });
		speller.list.mockRejectedValue(new Error("boom"));
		expect([...(await dictionary.keys())]).toEqual(["velune"]);
	});

	it("keeps Obsidian's words when the note cannot be read", async () => {
		const { dictionary, vault } = setup({ files: { [PATH]: "Velune" }, obsidian: ["Kraxis"] });
		vault.cachedRead.mockRejectedValue(new Error("boom"));
		expect([...(await dictionary.keys())]).toEqual(["kraxis"]);
	});

	it("writes an added word in the note, which it creates, and in Obsidian", async () => {
		const { dictionary, vault, speller } = setup();
		expect(await dictionary.tryAdd("Velune")).toBe(true);
		expect(vault.files.get(PATH)).toBe("- Velune\n");
		expect(speller.words.has("Velune")).toBe(true);
	});

	it("keeps both words when two are added at once to a missing note", async () => {
		const { dictionary, vault } = setup();
		await Promise.all([dictionary.tryAdd("Velune"), dictionary.tryAdd("Kraxis")]);
		expect(dictionaryWords(vault.files.get(PATH) ?? "")).toEqual(["Velune", "Kraxis"]);
	});

	it("succeeds when only Obsidian refuses the word", async () => {
		const { dictionary, vault, speller } = setup();
		speller.add.mockImplementation(() => {
			throw new Error("boom");
		});
		expect(await dictionary.tryAdd("Velune")).toBe(true);
		expect(vault.files.get(PATH)).toBe("- Velune\n");
	});

	it("says so, and leaves Obsidian alone, when the note cannot be written", async () => {
		const { dictionary, vault, speller } = setup();
		vault.create.mockRejectedValue(new Error("read only"));
		expect(await dictionary.tryAdd("Velune")).toBe(false);
		expect(speller.words.has("Velune")).toBe(false);
	});

	it("uses the chosen path as a Markdown note, and the default when empty", () => {
		expect(dictionaryPath("")).toBe(PATH);
		expect(dictionaryPath("Outils//mots")).toBe("Outils/mots.md");
		expect(dictionaryPath("mots.md")).toBe("mots.md");
	});

	it("creates the folder of the chosen path", async () => {
		const { dictionary, settings, vault } = setup();
		settings.sharedDictionaryPath = "Outils/mots.md";
		await dictionary.tryAdd("Velune");
		expect(vault.createFolder).toHaveBeenCalledWith("Outils");
		expect(vault.files.has("Outils/mots.md")).toBe(true);
	});
});

describe("settings and checker", () => {
	beforeEach(() => {
		provider.check.mockResolvedValue([
			{ from: 0, to: 6, kind: "spelling", message: "m", suggestions: [], ruleId: "s", word: "" },
		]);
	});

	it("is off by default, for new and stored settings", () => {
		expect(createDefaultSettings().sharedDictionary).toBe(false);
		expect(sanitizeSettings({ ignoredWords: ["a"] }).sharedDictionary).toBe(false);
		expect(sanitizeSettings({}).sharedDictionaryPath).toBe(PATH);
	});

	it.each([
		[true, 0],
		[false, 1],
	])("with the setting %s, reports %i spelling issue for a shared word", async (sharedDictionary, count) => {
		const { dictionary, settings } = setup({ enabled: sharedDictionary, obsidian: ["Velune"] });
		const plugin = { settings, dictionary };
		expect(await new Checker(plugin as never).check("Velune")).toHaveLength(count);
	});

	it("never filters a grammar issue with a shared word", async () => {
		provider.check.mockResolvedValue([
			{ from: 0, to: 6, kind: "grammar", message: "m", suggestions: [], ruleId: "g", word: "" },
		]);
		const { dictionary, settings } = setup({ obsidian: ["Velune"] });
		expect(await new Checker({ settings, dictionary } as never).check("Velune")).toHaveLength(1);
	});
});

describe("adding a word from the editor", () => {
	// Adding a word schedules a refresh of the open editors with window timers.
	beforeEach(() => {
		vi.stubGlobal("window", { setTimeout: vi.fn(), clearTimeout: vi.fn() });
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	function plugin(enabled: boolean, noteWritten = true) {
		const instance = new (GrammalectePlugin as unknown as new () => GrammalectePlugin)();
		instance.settings = { ...createDefaultSettings(), sharedDictionary: enabled };
		const tryAdd = vi.spyOn(instance.dictionary, "tryAdd").mockResolvedValue(noteWritten);
		const save = vi.spyOn(instance, "saveSettings").mockResolvedValue();
		return { instance, tryAdd, save };
	}

	it("keeps the plugin's own list, as before, while sharing is off", async () => {
		const { instance, tryAdd } = plugin(false);
		await instance.addIgnoredWord("Velune");
		expect(instance.settings.ignoredWords).toEqual(["Velune"]);
		expect(tryAdd).not.toHaveBeenCalled();
	});

	it("goes to the shared dictionary while sharing is on", async () => {
		const { instance, tryAdd, save } = plugin(true);
		await instance.addIgnoredWord("Velune");
		expect(tryAdd).toHaveBeenCalledExactlyOnceWith("Velune");
		expect(instance.settings.ignoredWords).toEqual([]);
		expect(save).not.toHaveBeenCalled();
	});

	it("falls back on the plugin's list when the note cannot be written", async () => {
		const { instance } = plugin(true, false);
		await instance.addIgnoredWord("Velune");
		expect(instance.settings.ignoredWords).toEqual(["Velune"]);
	});
});

describe("removing from the dictionary note", () => {
	it("drops every line of the word, whatever its case or Unicode form, and nothing else", () => {
		const note = "---\nalias: Velune\n---\n# Velune\n- Velune | prénom f\r\n\n- Kraxis\nvelune\n- \u00c9t\u00e9\n";
		expect(removeWords(note, "VELUNE")).toBe("---\nalias: Velune\n---\n# Velune\n\n- Kraxis\n- \u00c9t\u00e9\n");
		expect(removeWords("- \u00c9t\u00e9\n- Ete\n", "e\u0301te\u0301")).toBe("- Ete\n");
		expect(removeWords(note, "Zorgan")).toBe(note);
	});

	it("removes the word from the note and from Obsidian, and a check does not bring it back", async () => {
		const { dictionary, vault, speller } = setup({
			files: { [PATH]: "- Velune\n- Kraxis\n" },
			obsidian: ["Velune", "velune", "Kraxis"],
		});
		expect(await dictionary.tryRemove("Velune")).toBe(true);
		expect(vault.files.get(PATH)).toBe("- Kraxis\n");
		expect([...speller.words]).toEqual(["Kraxis"]);
		expect([...(await dictionary.keys())]).toEqual(["kraxis"]);
		expect(vault.files.get(PATH)).toBe("- Kraxis\n");
	});

	it("does not let a check running at the same time bring the word back", async () => {
		const { dictionary, speller } = setup({ files: { [PATH]: "Velune\n" }, obsidian: [] });
		await Promise.all([dictionary.keys(), dictionary.tryRemove("Velune")]);
		expect([...speller.words]).toEqual([]);
	});

	it("leaves Obsidian alone, and says so, when the note cannot be written", async () => {
		const { dictionary, vault, speller } = setup({ files: { [PATH]: "Velune" }, obsidian: ["Velune"] });
		vault.process.mockRejectedValue(new Error("read only"));
		expect(await dictionary.tryRemove("Velune")).toBe(false);
		expect(speller.remove).not.toHaveBeenCalled();
	});

	it("removes from the note alone without Obsidian's dictionary, creating no note", async () => {
		const { dictionary, vault } = setup({ speller: false });
		expect(await dictionary.tryRemove("Velune")).toBe(true);
		expect(vault.create).not.toHaveBeenCalled();
	});

	it("lists each word of the note once", async () => {
		const { dictionary } = setup({ files: { [PATH]: "Velune\nvelune\nKraxis\n" } });
		expect(await dictionary.listWords()).toEqual(["Velune", "Kraxis"]);
	});
});

describe("migrating the plugin's list", () => {
	const ignored = ["Velune", "\u00c9t\u00e9", "e\u0301te\u0301", "velune", "Kraxis"];

	it("copies the missing words into the note once, however often it is run", async () => {
		const { dictionary, vault } = setup({ files: { [PATH]: "- kraxis\n" } });
		const words = [...ignored];
		expect(await dictionary.tryImport(words)).toBe(2);
		expect(vault.files.get(PATH)).toBe("- kraxis\n- Velune\n- \u00c9t\u00e9\n");
		expect(await dictionary.tryImport(words)).toBe(0);
		expect(vault.files.get(PATH)).toBe("- kraxis\n- Velune\n- \u00c9t\u00e9\n");
		expect(words).toEqual(ignored);
	});

	it("returns null when the note cannot be written", async () => {
		const { dictionary, vault } = setup();
		vault.create.mockRejectedValue(new Error("read only"));
		expect(await dictionary.tryImport(["Velune"])).toBeNull();
	});

	it("leaves the plugin's list to work alone once sharing is turned off", async () => {
		provider.check.mockResolvedValue([
			{ from: 0, to: 6, kind: "spelling", message: "m", suggestions: [], ruleId: "s", word: "" },
		]);
		const { dictionary, settings } = setup();
		settings.ignoredWords = ["Velune"];
		await dictionary.tryImport(settings.ignoredWords);
		settings.sharedDictionary = false;
		expect(settings.ignoredWords).toEqual(["Velune"]);
		expect(await new Checker({ settings, dictionary } as never).check("Velune")).toHaveLength(0);
	});
});

describe("removing a shared word from the plugin", () => {
	beforeEach(() => {
		vi.stubGlobal("window", { setTimeout: vi.fn(), clearTimeout: vi.fn() });
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	function plugin(noteWritten: boolean) {
		const instance = new (GrammalectePlugin as unknown as new () => GrammalectePlugin)();
		instance.settings = {
			...createDefaultSettings(),
			sharedDictionary: true,
			ignoredWords: ["Velune", "Kraxis", "velune"],
		};
		const tryRemove = vi.spyOn(instance.dictionary, "tryRemove").mockResolvedValue(noteWritten);
		const save = vi.spyOn(instance, "saveSettings").mockResolvedValue();
		return { instance, tryRemove, save };
	}

	it("also leaves the plugin's list, so that it does not come back", async () => {
		const { instance, tryRemove, save } = plugin(true);
		expect(await instance.removeSharedWord("Velune")).toBe(true);
		expect(tryRemove).toHaveBeenCalledExactlyOnceWith("Velune");
		expect(instance.settings.ignoredWords).toEqual(["Kraxis"]);
		expect(save).toHaveBeenCalled();
	});

	it("keeps the plugin's list when the shared dictionary cannot be written", async () => {
		const { instance } = plugin(false);
		expect(await instance.removeSharedWord("Velune")).toBe(false);
		expect(instance.settings.ignoredWords).toEqual(["Velune", "Kraxis", "velune"]);
	});
});

describe("lines of the note that are not words", () => {
	it("skips comment blocks, code blocks and rules", () => {
		const note = "%%\nprive\n%%\n<!--\ncache\n-->\n```\ncode\n```\n---\n* * *\nVelune %% prénom %%\n";
		expect(dictionaryWords(note)).toEqual(["Velune"]);
		expect(removeWords(note, "prive")).toBe(note);
	});

	it("reads what follows a comment mark that is never closed", () => {
		expect(dictionaryWords("%%\nVelune\n")).toEqual(["Velune"]);
	});

	it("reads numbered items and tasks as their word", () => {
		expect(dictionaryWords("1. Velune\n- [ ] Kraxis\n2) Zorgan\n")).toEqual(["Velune", "Kraxis", "Zorgan"]);
	});

	it("keeps the line endings of the note when appending", () => {
		expect(appendWords("Velune\r\n", ["Kraxis"])).toBe("Velune\r\n- Kraxis\r\n");
	});
});

describe("robustness of the shared dictionary", () => {
	it("cleans a pasted list item before writing it in the note and in Obsidian", async () => {
		const { dictionary, vault, speller } = setup();
		expect(await dictionary.tryAdd("- Velune")).toBe(true);
		expect(vault.files.get(PATH)).toBe("- Velune\n");
		expect([...speller.words]).toEqual(["Velune"]);
	});

	it.each(["#tag", "%% x %%", "|a"])("refuses %s, which the note cannot hold", async (entry) => {
		const { dictionary, vault, speller } = setup();
		expect(await dictionary.tryAdd(entry)).toBe(false);
		expect(vault.create).not.toHaveBeenCalled();
		expect([...speller.words]).toEqual([]);
	});

	it("finds the note whatever the case of the chosen path", async () => {
		const { dictionary, vault } = setup({ files: { "dictionnaire grammalecte.md": "Velune\n" } });
		expect(await dictionary.listWords()).toEqual(["Velune"]);
		await dictionary.tryAdd("Kraxis");
		expect(vault.create).not.toHaveBeenCalled();
	});

	it("says so when Obsidian keeps a removed word", async () => {
		const { dictionary, speller } = setup({ files: { [PATH]: "Velune" }, obsidian: ["Velune"] });
		speller.remove.mockReturnValue(false);
		const { Notice } = await import("obsidian");
		const shown = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		expect(await dictionary.tryRemove("Velune")).toBe(true);
		expect(Notice).toBeDefined();
		expect(shown).toHaveBeenCalledOnce();
		shown.mockRestore();
	});

	it("does not send words to Obsidian while spelling is not checked", async () => {
		provider.check.mockResolvedValue([]);
		const { dictionary, settings, session } = setup({ files: { [PATH]: "Velune" } });
		settings.checkSpelling = false;
		await new Checker({ settings, dictionary } as never).check("Velune");
		expect(session).not.toHaveBeenCalled();
	});
});

describe("lists of the settings tab", () => {
	function hooks(shared: boolean) {
		const plugin = {
			settings: { ...createDefaultSettings(), sharedDictionary: shared, ignoredWords: ["Velune"] },
			saveSettings: vi.fn(async () => undefined),
			removeSharedWord: vi.fn(async () => true),
			dictionary: { tryAdd: vi.fn(async () => true), listWords: vi.fn(async () => []) },
		};
		const reload = vi.fn();
		return { plugin, reload, ...dictionaryHooks(plugin as never, reload) };
	}

	it("shares a word added to the plugin's list, then shows it with the note's words", async () => {
		const { own, plugin, reload } = hooks(true);
		await own.added?.(["Kraxis"]);
		expect(plugin.saveSettings).toHaveBeenCalled();
		expect(plugin.dictionary.tryAdd).toHaveBeenCalledExactlyOnceWith("Kraxis");
		expect(reload).toHaveBeenCalledWith("words");
	});

	it("only saves the settings while sharing is off, and leaves removals as they were", async () => {
		const { own, plugin } = hooks(false);
		await own.added?.(["Kraxis"]);
		expect(plugin.saveSettings).toHaveBeenCalled();
		expect(plugin.dictionary.tryAdd).not.toHaveBeenCalled();
		expect(own.removed?.("Velune")).toBeNull();
	});

	it("removes everywhere from either list, and reloads the other one", async () => {
		const { own, words, plugin, reload } = hooks(true);
		await own.removed?.("Velune");
		expect(reload).toHaveBeenLastCalledWith("words");
		await words.removed?.("Velune");
		expect(reload).toHaveBeenLastCalledWith("own");
		expect(plugin.removeSharedWord).toHaveBeenCalledTimes(2);
	});
});
