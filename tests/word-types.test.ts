import { describe, expect, it, vi } from "vitest";
import { acceptedForms, applyInvariable, carryForms, engineEntries, formSlots, invariableForms, invariableOptions, proposeForms, untypedWords, WORD_TYPES, type Forms, type WordType } from "../src/dictionary/types";
import { setLocale, t } from "../src/i18n";
import { PersonalDictionary } from "../src/dictionary/store";
import { DICTIONARY_BUILDER } from "../src/engine/files";
import { ENGINE_GLUE } from "../src/engine/glue";
import { createDefaultSettings } from "../src/settings";

const DIR = "config/plugins/correcteur-grammalecte";
const FILE = `${DIR}/dictionnaire.json`;

function setup(words: unknown[]) {
	const files = new Map([[FILE, JSON.stringify({ version: 1, words })]]);
	const adapter = {
		exists: vi.fn(async (path: string) => files.has(path)),
		read: vi.fn(async (path: string) => files.get(path) ?? ""),
		write: vi.fn(async (path: string, data: string) => void files.set(path, data)),
		list: vi.fn(async () => ({ files: [], folders: [] })),
	};
	const host = { app: { vault: { adapter } }, manifest: { dir: DIR }, settings: createDefaultSettings() };
	const dictionary = new PersonalDictionary(host as never, () => null);
	const stored = () => (JSON.parse(files.get(FILE)!) as { words: Record<string, unknown>[] }).words;
	return { dictionary, stored, files };
}

describe("proposed forms", () => {
	it.each([
		["flurme", "flurmes"],
		["pas", "pas"],
		["nez", "nez"],
		["zorgal", "zorgaux"],
		["blureau", "blureaux"],
	])("makes the plural of %s", (word, plural) => {
		expect(proposeForms(word, "nom-m")).toEqual({ s: word, p: plural });
	});

	it("proposes the four forms of an adjective, without doubling a final e", () => {
		expect(proposeForms("blavu", "adjectif")).toEqual({ ms: "blavu", fs: "blavue", mp: "blavus", fp: "blavues" });
		expect(proposeForms("flave", "adjectif")).toEqual({ ms: "flave", fs: "flave", mp: "flaves", fp: "flaves" });
	});

	it("leaves the conjugated forms of a verb to be typed", () => {
		expect(proposeForms("zorguer", "verbe")).toEqual({ inf: "zorguer" });
		expect(formSlots("verbe")).toEqual(["inf", "p1s", "p2s", "p3s", "p1p", "p2p", "p3p", "pp"]);
	});
});

describe("entries given to the engine", () => {
	it("gives nothing for a word without a type, or of an unknown type", () => {
		expect(engineEntries([{ word: "Kraxis" }, { word: "Velune", type: "autre" }])).toEqual([]);
	});

	it("tags each form of a noun, and an invariable one once", () => {
		expect(engineEntries([{ word: "flurme", type: "nom-f", forms: { s: "flurme", p: "flurmes" } }])).toEqual([
			["flurme", "flurme", ":N:f:s/*"],
			["flurmes", "flurme", ":N:f:p/*"],
		]);
		expect(engineEntries([{ word: "nez", type: "nom-m", forms: { s: "nez", p: "nez" } }])).toEqual([["nez", "nez", ":N:m:i/*"]]);
	});

	it("tags adjectives, names, places, adverbs and verbs", () => {
		expect(engineEntries([{ word: "flave", type: "adjectif", forms: { ms: "flave", fs: "flave", mp: "flaves", fp: "flaves" } }])).toEqual([
			["flave", "flave", ":A:e:s/*"],
			["flaves", "flave", ":A:e:p/*"],
		]);
		expect(engineEntries([{ word: "Velune", type: "prenom-f" }, { word: "Kraxis", type: "lieu" }, { word: "vitemment", type: "adverbe" }])).toEqual([
			["Velune", "Velune", ":M1:f:i/*"],
			["Kraxis", "Kraxis", ":MP:e:i/*"],
			["vitemment", "vitemment", ":W/*"],
		]);
		expect(engineEntries([{ word: "zorguer", type: "verbe", forms: { inf: "zorguer", p3p: "zorguent" } }])).toEqual([
			["zorguer", "zorguer", ":V1_itnq__a:Y/*"],
			["zorguent", "zorguer", ":V1_itnq__a:Ip:3p/*"],
		]);
	});

	it("accepts the word and every form as spelled", () => {
		expect(acceptedForms({ word: "flurme", type: "nom-f", forms: { p: "flurmes" } })).toEqual(["flurme", "flurmes"]);
	});

	it("lists the words still to qualify", () => {
		expect(untypedWords([{ word: "a" }, { word: "b", type: "lieu" }])).toEqual(["a"]);
	});
});

describe("the type kept in the dictionary file", () => {
	it("writes the type and forms on the word, and keeps the rest", async () => {
		const { dictionary, stored } = setup([{ word: "flurme", note: 1 }, { word: "Kraxis" }]);
		expect(await dictionary.qualify("flurme", { type: "nom-f", forms: { s: " flurme ", p: "flurmes", x: "" } as never })).toBe(true);
		expect(stored()).toEqual([{ word: "flurme", note: 1, type: "nom-f", forms: { s: "flurme", p: "flurmes" } }, { word: "Kraxis" }]);
		expect([...(await dictionary.keys())]).toEqual(["flurme", "flurmes", "kraxis"]);
		expect(await dictionary.engineWords()).toHaveLength(2);
	});

	it("removes the type", async () => {
		const { dictionary, stored } = setup([{ word: "flurme", type: "nom-f", forms: { p: "flurmes" } }]);
		await dictionary.qualify("flurme", null);
		expect(stored()).toEqual([{ word: "flurme" }]);
		expect(await dictionary.engineWords()).toEqual([]);
	});

	it("never rejects when the file cannot be read", async () => {
		const { dictionary, files } = setup([]);
		files.set(FILE, "{");
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		expect(await dictionary.engineWords()).toEqual([]);
		expect(await dictionary.qualify("a", null)).toBe(false);
		expect(files.get(FILE)).toBe("{");
		vi.restoreAllMocks();
	});
});

describe("the engine's personal dictionary", () => {
	function load(withBuilder: boolean) {
		const checker = {
			setPersonalDictionary: vi.fn(),
			deactivatePersonalDictionary: vi.fn(),
			_dMorphologies: new Map([["a", 1]]),
			_dLemmas: new Map(),
			parseParagraph: () => [],
		};
		const builder = withBuilder ? "var str_transform = { defineAffixCode: function () { 'use strict'; return this.common(); }, common: function () { return 0; } }; class DAWG { constructor (entries, code, langName, dicName, description) { if (typeof dicName !== 'string' || typeof description !== 'string') throw new TypeError(); const stem = str_transform.defineAffixCode; stem(); this.entries = entries; } createBinaryJSON () { return this.entries.length; } }" : "";
		const engine = `var helpers = {}, conj = { init(){} }, phonet = conj, mfsp = conj;
var gc_engine = { load(){}, getSpellChecker: () => checker, resetOptions(){}, parse: () => [], version: "t" };`;
		const api = new Function("checker", `${engine}\n${builder}\n${ENGINE_GLUE}`)(checker) as {
			init(data: object): void;
			check(text: string, options: object): unknown;
		};
		api.init({});
		const check = (words?: string[][]) => api.check("a", { grammar: true, spelling: true, gcOptions: {}, words });
		return { checker, check };
	}

	it("compiles the words once, again when they change, and drops them when none is left", () => {
		const { checker, check } = load(true);
		const words = [["a", "a", ":W/*"]];
		check(words);
		check(words);
		expect(checker.setPersonalDictionary).toHaveBeenCalledExactlyOnceWith(1);
		expect(checker._dMorphologies.size).toBe(0);
		check([]);
		expect(checker.deactivatePersonalDictionary).toHaveBeenCalledOnce();
	});

	it("checks without them on an engine installed before the builder was kept", () => {
		const { checker, check } = load(false);
		expect(() => check([["a", "a", ":W/*"]])).not.toThrow();
		expect(checker.setPersonalDictionary).not.toHaveBeenCalled();
	});

	it("names the builder of the add-on", () => {
		expect(DICTIONARY_BUILDER).toBe("grammalecte/graphspell/dawg.js");
	});
});

describe("review fixes", () => {
	it("gives the engine common words in lower case, and keeps the capital of names", () => {
		expect(
			engineEntries([
				{ word: "Flurme", type: "nom-f", forms: { s: "Flurme", p: "Flurmes" } },
				{ word: "Vitemment", type: "adverbe" },
				{ word: "Velune", type: "prenom-f" },
				{ word: "ZRG", type: "nom-m", forms: { s: "ZRG", p: "ZRG" } },
			]),
		).toEqual([
			["flurme", "flurme", ":N:f:s/*"],
			["flurmes", "flurme", ":N:f:p/*"],
			["vitemment", "vitemment", ":W/*"],
			["Velune", "Velune", ":M1:f:i/*"],
			["ZRG", "ZRG", ":N:m:i/*"],
		]);
	});

	it("keeps accepting the typed forms when the file becomes unreadable", async () => {
		const { dictionary, files } = setup([{ word: "flurme", type: "nom-f", forms: { s: "flurme", p: "flurmes" } }]);
		await dictionary.keys();
		files.set(FILE, "{");
		expect((await dictionary.keys()).has("flurmes")).toBe(true);
	});

	it("does not report success for a word that is no longer in the file", async () => {
		const { dictionary, stored } = setup([{ word: "flurme" }]);
		expect(await dictionary.qualify("zorglu", { type: "adverbe", forms: {} })).toBe(false);
		expect(stored()).toEqual([{ word: "flurme" }]);
	});
});

describe("further qualifiers", () => {
	const given = (word: string, type: WordType, forms: Forms = proposeForms(word, type)) => engineEntries([{ word, type, forms }]);

	it("tags an epicene noun for both genders, and once when it does not vary", () => {
		expect(given("zorgliste", "nom-e")).toEqual([
			["zorgliste", "zorgliste", ":N:e:s/*"],
			["zorglistes", "zorgliste", ":N:e:p/*"],
		]);
		expect(given("flux", "nom-e")).toEqual([["flux", "flux", ":N:e:i/*"]]);
	});

	it("takes the four forms of a noun of two genders", () => {
		expect(given("drume", "nom-mf", { ms: "drume", fs: "drumesse", mp: "drumes", fp: "drumesses" })).toEqual([
			["drume", "drume", ":N:m:s/*"],
			["drumesse", "drume", ":N:f:s/*"],
			["drumes", "drume", ":N:m:p/*"],
			["drumesses", "drume", ":N:f:p/*"],
		]);
	});

	it("tags a word that is both a noun and an adjective", () => {
		expect(given("Zorglu", "nom-adj")).toEqual([
			["zorglu", "zorglu", ":N:A:m:s/*"],
			["zorglue", "zorglu", ":N:A:f:s/*"],
			["zorglus", "zorglu", ":N:A:m:p/*"],
			["zorglues", "zorglu", ":N:A:f:p/*"],
		]);
	});

	it("asks only the plural of a noun that has no singular", () => {
		expect(formSlots("nom-f-pl")).toEqual(["p"]);
		expect(proposeForms("flurmailles", "nom-f-pl")).toEqual({ p: "flurmailles" });
		expect(given("Flurmailles", "nom-f-pl")).toEqual([["flurmailles", "flurmailles", ":N:f:p/*"]]);
		expect(given("zorgiens", "nom-m-pl")).toEqual([["zorgiens", "zorgiens", ":N:m:p/*"]]);
	});

	it.each([
		["prenom-e", ":M1:e:i/*"],
		["famille", ":M2:e:i/*"],
		["lieu", ":MP:e:i/*"],
		["lieu-m", ":MP:m:i/*"],
		["lieu-f", ":MP:f:i/*"],
	] as const)("keeps the capital of a proper noun: %s", (type, tag) => {
		expect(formSlots(type)).toEqual([]);
		expect(given("Kraxis", type)).toEqual([["Kraxis", "Kraxis", tag]]);
	});

	it("lists every qualifier, each with a label in both languages", () => {
		expect(WORD_TYPES).toHaveLength(17);
		for (const language of ["en", "fr"] as const) {
			setLocale(language);
			for (const type of WORD_TYPES) expect(t(`wordModal.types.${type}`)).not.toContain("wordModal.");
		}
		setLocale("en");
	});
});

describe("forms carried over a change of type", () => {
	it("takes a corrected plural from a noun to both genders, and back", () => {
		expect(carryForms("nom-m", "nom-adj", { s: "zorgal", p: "zorgals" })).toMatchObject({ ms: "zorgal", mp: "zorgals" });
		expect(carryForms("nom-adj", "nom-m", { ms: "zorgal", mp: "zorgals" })).toMatchObject({ s: "zorgal", p: "zorgals" });
	});

	it("keeps a feminine noun on the feminine side", () => {
		expect(carryForms("nom-f", "nom-mf", { s: "drumesse", p: "drumesses" })).toEqual({ s: "drumesse", p: "drumesses", fs: "drumesse", fp: "drumesses" });
		expect(carryForms("nom-mf", "nom-f", { ms: "drume", fs: "drumesse", fp: "drumesses" })).toMatchObject({ s: "drumesse", p: "drumesses" });
		expect(carryForms("nom-mf", "nom-f-pl", { fp: "drumesses" })).toMatchObject({ p: "drumesses" });
	});
});

describe("invariable words", () => {
	it.each([
		["nom-m", { number: true, gender: false }],
		["nom-e", { number: true, gender: false }],
		["nom-mf", { number: true, gender: true }],
		["nom-adj", { number: true, gender: true }],
		["adjectif", { number: true, gender: true }],
		["nom-f-pl", { number: false, gender: false }],
		["adverbe", { number: false, gender: false }],
		["verbe", { number: false, gender: false }],
	] as const)("offers for %s only what its forms can vary in", (type, options) => {
		expect(invariableOptions(type)).toEqual(options);
	});

	it("reads it from identical forms", () => {
		expect(invariableForms("nom-m", { s: "nez", p: "nez" })).toEqual({ number: true, gender: false });
		expect(invariableForms("adjectif", { ms: "zorgue", fs: "zorgue", mp: "zorgues", fp: "zorgues" })).toEqual({ number: false, gender: true });
		expect(invariableForms("adjectif", { ms: "blis", fs: "blise", mp: "blis", fp: "blises" })).toEqual({ number: false, gender: false });
		expect(invariableForms("adjectif", {})).toEqual({ number: false, gender: false });
	});

	it("copies the forms that no longer vary", () => {
		const forms = { ms: "blavu", fs: "blavue", mp: "blavus", fp: "blavues" };
		expect(applyInvariable("adjectif", forms, { number: true, gender: false })).toEqual({ ms: "blavu", fs: "blavue", mp: "blavu", fp: "blavue" });
		expect(applyInvariable("adjectif", forms, { number: false, gender: true })).toEqual({ ms: "blavu", fs: "blavu", mp: "blavus", fp: "blavus" });
		expect(applyInvariable("adjectif", forms, { number: true, gender: true })).toEqual({ ms: "blavu", fs: "blavu", mp: "blavu", fp: "blavu" });
		expect(applyInvariable("nom-f", { s: "flurme", p: "flurmes" }, { number: true, gender: true })).toEqual({ s: "flurme", p: "flurme" });
	});

	it("tags an adjective that does not vary in number as invariable", () => {
		expect(engineEntries([{ word: "zorgo", type: "adjectif", forms: { ms: "zorgo", fs: "zorgo", mp: "zorgo", fp: "zorgo" } }])).toEqual([["zorgo", "zorgo", ":A:e:i/*"]]);
		expect(engineEntries([{ word: "blis", type: "adjectif", forms: { ms: "blis", fs: "blise", mp: "blis", fp: "blises" } }])).toEqual([
			["blis", "blis", ":A:m:i/*"],
			["blise", "blis", ":A:f:s/*"],
			["blises", "blis", ":A:f:p/*"],
		]);
	});
});
