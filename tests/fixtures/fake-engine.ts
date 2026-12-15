/**
 * A tiny fake of the Grammalecte engine: it defines the globals that
 * `ENGINE_GLUE` expects (`helpers`, `conj`, `phonet`, `mfsp`, `gc_engine`) and
 * records every call on `self.__fake`, so tests can drive the worker protocol
 * without the real, downloaded engine.
 *
 * Rules of the fake: the word "mare" is a grammar error (suggesting "marre")
 * and the word "luii" is a spelling error, wherever they appear.
 */
export interface FakeEngineOptions {
	/** Make `gc_engine.getSpellChecker()` return nothing. */
	noSpellChecker?: boolean;
	/** Make a top-level statement throw while the sources are evaluated. */
	throwOnEvaluate?: boolean;
}

export function fakeEngineSource(options: FakeEngineOptions = {}): string {
	return String.raw`
self.__fake = { calls: [], loaded: {}, dictionary: null, version: "fake-1.0" };
${options.throwOnEvaluate ? 'throw new Error("syntax broke in engine source");' : ""}
var helpers = {
	loadFile: function () { return null; },
	objectToMap: function (object) { return new Map(Object.entries(object)); }
};
var conj = { init: function (data) { self.__fake.loaded.conj = data; } };
var phonet = { init: function (data) { self.__fake.loaded.phonet = data; } };
var mfsp = { init: function (data) { self.__fake.loaded.mfsp = data; } };

function findAll (text, word) {
	var found = [];
	var from = text.indexOf(word);
	while (from !== -1) {
		found.push({ start: from, end: from + word.length });
		from = text.indexOf(word, from + word.length);
	}
	return found;
}

var spellChecker = {
	parseParagraph: function (paragraph) {
		self.__fake.calls.push(["spelling", paragraph]);
		return findAll(paragraph, "luii").map(function (m) {
			return { nStart: m.start, nEnd: m.end, sValue: "luii", sType: "WORD" };
		});
	},
	suggest: function (word) {
		self.__fake.calls.push(["suggest", word]);
		return [["mot", "mots"], ["moi"]];
	}
};

var gc_engine = {
	version: self.__fake.version,
	load: function (language, context, dictionary) {
		self.__fake.calls.push(["load", language, context, dictionary]);
		self.__fake.dictionary = helpers.loadFile("grammalecte/graphspell/_dictionaries/fr-allvars.json");
	},
	getSpellChecker: function () { return ${options.noSpellChecker ? "null" : "spellChecker"}; },
	resetOptions: function () { self.__fake.calls.push(["resetOptions"]); },
	setOptions: function (map) { self.__fake.calls.push(["setOptions", Object.fromEntries(map)]); },
	parse: function (paragraph) {
		self.__fake.calls.push(["grammar", paragraph]);
		return findAll(paragraph, "mare").map(function (m) {
			return {
				nStart: m.start, nEnd: m.end, sLineId: "1", sRuleId: "fake_rule",
				sType: "vmode", sMessage: "Fake message.", aSuggestions: ["marre"]
			};
		});
	}
};
`;
}

/** Data files as the main thread sends them, keyed by file name. */
export const FAKE_DATA: Record<string, string> = {
	"conj_data.json": "CONJ",
	"phonet_data.json": "PHONET",
	"mfsp_data.json": "MFSP",
	"fr-allvars.json": "DICTIONARY",
};
