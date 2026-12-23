/**
 * Appended after the Grammalecte sources and evaluated in the same scope, this
 * returns the small API the plugin drives the engine with.
 *
 * The whole bundle runs inside `new Function("process", "require", "self", …)`,
 * so `process` and `require` read as undefined and the engine takes its
 * browser code path even inside Electron.
 */
export const ENGINE_GLUE = String.raw`
"use strict";

var __data = {};
var __spellChecker = null;
var __optionsKey = "";
var __wordsKey = "[]";

function __loadFile (path) {
	var name = String(path).split("/").pop();
	return Object.prototype.hasOwnProperty.call(__data, name) ? __data[name] : null;
}

function __init (data) {
	__data = data;
	helpers.loadFile = __loadFile;
	conj.init(__loadFile("conj_data.json"));
	phonet.init(__loadFile("phonet_data.json"));
	mfsp.init(__loadFile("mfsp_data.json"));
	gc_engine.load("JavaScript", "aHSL", "");
	__spellChecker = gc_engine.getSpellChecker();
	if (!__spellChecker) {
		throw new Error("Grammalecte engine loaded but no spell checker is available.");
	}
	// The parsed structures are kept by the engine; drop the raw JSON strings.
	__data = {};
	return gc_engine.version || "unknown";
}

function __setOptions (gcOptions) {
	var key = JSON.stringify(gcOptions || {});
	if (key === __optionsKey) {
		return;
	}
	__optionsKey = key;
	gc_engine.resetOptions();
	if (gcOptions && Object.keys(gcOptions).length > 0) {
		gc_engine.setOptions(helpers.objectToMap(gcOptions));
	}
}

function __setWords (words) {
	var key = JSON.stringify(words || []);
	if (key === __wordsKey) {
		return;
	}
	__wordsKey = key;
	// Engines installed without the builder check as before.
	if (typeof DAWG !== "function") {
		return;
	}
	var built = false;
	if (words && words.length > 0) {
		// The builder prints what it reads: nothing of the dictionary goes to the console.
		var log = console.log;
		console.log = function () {};
		try {
			// The builder calls it unbound, which fails under "use strict" for a form that does not
			// hold its lemma, such as a conjugated verb.
			if (typeof str_transform !== "undefined") {
				str_transform.defineAffixCode = str_transform.defineAffixCode.bind(str_transform);
			}
			__spellChecker.setPersonalDictionary(new DAWG(words, "A", "fr", "French", "perso").createBinaryJSON());
			built = true;
		} catch (error) {
			console.error("Grammalecte: cannot build the personal dictionary", error && error.name);
		} finally {
			console.log = log;
		}
	}
	if (!built) {
		__spellChecker.deactivatePersonalDictionary();
	}
	// Morphologies are cached by word, whatever dictionary gave them.
	if (__spellChecker._dMorphologies) {
		__spellChecker._dMorphologies.clear();
		__spellChecker._dLemmas.clear();
	}
}

function __check (text, options) {
	__setOptions(options.gcOptions);
	__setWords(options.words);
	var results = [];
	var offset = 0;
	// Offsets stay in the caller's text: only each paragraph is normalized, and the
	// provider maps the reported ranges back onto the original paragraph.
	var paragraphs = text.split("\n");
	for (var i = 0; i < paragraphs.length; i++) {
		var paragraph = paragraphs[i].normalize("NFC");
		if (paragraph.trim() !== "") {
			var grammar = options.grammar ? gc_engine.parse(paragraph, "FR", false, null, false) : [];
			var spelling = options.spelling ? __spellChecker.parseParagraph(paragraph) : [];
			if (grammar.length > 0 || spelling.length > 0) {
				results.push({ offset: offset, grammar: grammar, spelling: spelling });
			}
		}
		offset += paragraphs[i].length + 1;
	}
	return results;
}

function __suggest (word) {
	var suggestions = [];
	for (var group of __spellChecker.suggest(word)) {
		suggestions = suggestions.concat(group);
	}
	return suggestions;
}

return { init: __init, check: __check, suggest: __suggest };
`;

/**
 * Worker bootstrap: builds the engine from sources sent by the main thread.
 *
 * Before any engine code is evaluated, the network entry points of the worker
 * scope are replaced by functions that throw. This shrinks the surface a
 * tampered engine could use to send text out; it is not a security boundary
 * (among others nested workers, dynamic import(), BroadcastChannel, WebTransport, indexedDB and the
 * prototype copies of fetch remain), so the
 * installer's integrity checks are what protect the engine itself.
 */
export const ENGINE_WORKER = String.raw`
"use strict";
var __api = null;

(function __disableNetwork (scope) {
	var blocked = function () {
		throw new Error("Network access is disabled in the Grammalecte worker.");
	};
	function lock (target, name) {
		try {
			Object.defineProperty(target, name, { value: blocked, writable: false, configurable: false });
		} catch (e) {
			try { target[name] = blocked; } catch (e2) { /* best effort */ }
		}
	}
	["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts"].forEach(function (name) {
		lock(scope, name);
	});
	if (scope.navigator) {
		lock(scope.navigator, "sendBeacon");
	}
})(self);

self.onmessage = function (event) {
	var msg = event.data;
	try {
		var result = null;
		if (msg.action === "load") {
			var body = msg.sources.join("\n;\n");
			__api = new Function("process", "require", "self", body)(undefined, undefined, self);
			result = __api.init(msg.data);
		} else if (msg.action === "check") {
			result = __api.check(msg.text, msg.options);
		} else if (msg.action === "suggest") {
			result = __api.suggest(msg.word);
		} else {
			throw new Error("Unknown action: " + msg.action);
		}
		self.postMessage({ id: msg.id, ok: true, result: result });
	} catch (error) {
		self.postMessage({ id: msg.id, ok: false, error: String((error && error.message) || error) });
	}
};
`;
