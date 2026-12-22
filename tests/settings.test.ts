import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, createDefaultSettings, sanitizeSettings, upgradeStoredSettings } from "../src/settings";

describe("createDefaultSettings", () => {
	it("returns a copy that shares no array or object with the defaults", () => {
		const settings = createDefaultSettings();
		settings.ignoredWords.push("mot");
		settings.ignoredRules.push("regle");
		settings.gcOptions.apos = false;
		expect(DEFAULT_SETTINGS.ignoredWords).toEqual([]);
		expect(DEFAULT_SETTINGS.ignoredRules).toEqual([]);
		expect(DEFAULT_SETTINGS.gcOptions).toEqual({});
		expect(createDefaultSettings()).toEqual(DEFAULT_SETTINGS);
	});
});

describe("Comment, field and URL settings", () => {
	it.each(["ignoreComments", "ignoreInlineFields", "ignoreUrls"] as const)(
		"%s is on by default and falls back to on for a value of the wrong type",
		(key) => {
			expect(DEFAULT_SETTINGS[key]).toBe(true);
			expect(sanitizeSettings({ [key]: "non" })[key]).toBe(true);
			expect(sanitizeSettings({ [key]: false })[key]).toBe(false);
		},
	);
});

describe("Templater setting", () => {
	it("is on by default and falls back to on for a value of the wrong type", () => {
		expect(DEFAULT_SETTINGS.ignoreTemplater).toBe(true);
		expect(sanitizeSettings({ ignoreTemplater: "non" }).ignoreTemplater).toBe(true);
		expect(sanitizeSettings({ ignoreTemplater: false }).ignoreTemplater).toBe(false);
	});
});

describe("appearance settings", () => {
	it("defaults to different shapes for the two kinds, and the split status bar", () => {
		expect(DEFAULT_SETTINGS.statusBarMode).toBe("breakdown");
		expect(DEFAULT_SETTINGS.grammarUnderline).not.toBe(DEFAULT_SETTINGS.spellingUnderline);
	});

	it("keeps a valid choice and falls back on an invalid one", () => {
		const kept = sanitizeSettings({ statusBarMode: "hidden", grammarUnderline: "solid", spellingUnderline: "dotted" });
		expect(kept.statusBarMode).toBe("hidden");
		expect(kept.grammarUnderline).toBe("solid");
		expect(kept.spellingUnderline).toBe("dotted");
		const bad = sanitizeSettings({ statusBarMode: "loud", grammarUnderline: 3, spellingUnderline: "double" });
		expect(bad.statusBarMode).toBe(DEFAULT_SETTINGS.statusBarMode);
		expect(bad.grammarUnderline).toBe(DEFAULT_SETTINGS.grammarUnderline);
		expect(bad.spellingUnderline).toBe(DEFAULT_SETTINGS.spellingUnderline);
	});
});

describe("sanitizeSettings", () => {
	it("falls back to the defaults for missing or non-object data", () => {
		for (const raw of [null, undefined, "x", 3, [], true]) {
			expect(sanitizeSettings(raw)).toEqual(DEFAULT_SETTINGS);
		}
	});

	it("never shares mutable defaults between calls", () => {
		const first = sanitizeSettings({});
		first.ignoredWords.push("mot");
		expect(sanitizeSettings({}).ignoredWords).toEqual([]);
		expect(DEFAULT_SETTINGS.ignoredWords).toEqual([]);
	});

	it("keeps valid stored values", () => {
		const stored = {
			language: "fr",
			provider: "js",
			localServerUrl: "http://example:1",
			remoteServerUrl: "https://remote",
			allowInsecureHttp: true,
			checkAsYouType: false,
			debounceMs: 2000,
			checkGrammar: false,
			checkSpelling: false,
			ignoreMarkdownSyntax: false,
			ignoreTemplater: false,
			ignoreComments: false,
			ignoreInlineFields: false,
			ignoreUrls: false,
			ignorePhonetics: false,
			readLinkNames: false,
			ignoreListItemCapital: false,
			gcOptions: { apos: false },
			ignoredRules: ["a", "b"],
			ignoredWords: ["mot"],
			sharedDictionary: true,
			sharedDictionaryPath: "mots.md",
			ignoredPatterns: ["a+"],
			maxTextLength: 1234,
			bulkFixCategories: ["apos", "ocr"],
			bulkFixAmbiguity: "first",
			issueUi: "menu",
			cardShortcuts: false,
			statusBarMode: "total",
			grammarUnderline: "solid",
			spellingUnderline: "dotted",
		};
		expect(sanitizeSettings(stored)).toEqual(stored);
	});

	it("replaces values of the wrong type with the default", () => {
		const result = sanitizeSettings({
			provider: "cloud",
			localServerUrl: 12,
			checkAsYouType: "yes",
			debounceMs: "1200",
			ignoredWords: "mot",
			ignoredRules: { a: 1 },
			gcOptions: [true],
			maxTextLength: null,
			bulkFixCategories: "apos",
			bulkFixAmbiguity: "all",
		});
		expect(result).toEqual(DEFAULT_SETTINGS);
	});

	it("replaces out-of-range numbers with the default", () => {
		for (const debounceMs of [-5, 0, 299, 5001, 1.5, NaN, Infinity]) {
			expect(sanitizeSettings({ debounceMs }).debounceMs).toBe(DEFAULT_SETTINGS.debounceMs);
		}
		for (const maxTextLength of [0, -1, 2.5, NaN, 1e12]) {
			expect(sanitizeSettings({ maxTextLength }).maxTextLength).toBe(DEFAULT_SETTINGS.maxTextLength);
		}
		expect(sanitizeSettings({ debounceMs: 300 }).debounceMs).toBe(300);
		expect(sanitizeSettings({ debounceMs: 5000 }).debounceMs).toBe(5000);
	});

	it("keeps only well-formed entries in lists and option maps", () => {
		const result = sanitizeSettings({
			ignoredWords: ["ok", 3, "", null, "bien"],
			ignoredRules: ["r1", {}, "r2"],
			gcOptions: { apos: false, typo: "yes", nbsp: true },
		});
		expect(result.ignoredWords).toEqual(["ok", "bien"]);
		expect(result.ignoredRules).toEqual(["r1", "r2"]);
		expect(result.gcOptions).toEqual({ apos: false, nbsp: true });
	});

	it("ignores unknown keys and prototype pollution attempts", () => {
		const raw: unknown = JSON.parse('{"__proto__": {"polluted": true}, "extra": 1, "gcOptions": {"__proto__": true}}');
		const result = sanitizeSettings(raw);
		expect(result).toEqual(DEFAULT_SETTINGS);
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
	});

	it("lets the user pick any family or none for bulk fixes", () => {
		expect(sanitizeSettings({ bulkFixCategories: [] }).bulkFixCategories).toEqual([]);
		expect(sanitizeSettings({ bulkFixCategories: ["ocr", 3, "liga"] }).bulkFixCategories).toEqual(["ocr", "liga"]);
		expect(sanitizeSettings({}).bulkFixCategories).toEqual(["apos", "nbsp", "unit", "esp", "typo", "num"]);
	});

	it("normalizes the bulk fix families: trims, removes duplicates, caps the list", () => {
		expect(sanitizeSettings({ bulkFixCategories: [" apos ", "apos", "nbsp"] }).bulkFixCategories).toEqual(["apos", "nbsp"]);
		expect(sanitizeSettings({ bulkFixCategories: ["x".repeat(41)] }).bulkFixCategories).toEqual([]);
		const many = Array.from({ length: 200 }, (_, index) => `f${index}`);
		expect(sanitizeSettings({ bulkFixCategories: many }).bulkFixCategories).toHaveLength(64);
	});

	it("does not share the default families with the result", () => {
		sanitizeSettings({}).bulkFixCategories.push("ocr");
		expect(DEFAULT_SETTINGS.bulkFixCategories).not.toContain("ocr");
	});

	it("only accepts known bulk fix ambiguity policies", () => {
		expect(sanitizeSettings({ bulkFixAmbiguity: "first" }).bulkFixAmbiguity).toBe("first");
		expect(sanitizeSettings({ bulkFixAmbiguity: "skip" }).bulkFixAmbiguity).toBe("skip");
		expect(sanitizeSettings({ bulkFixAmbiguity: "all" }).bulkFixAmbiguity).toBe("skip");
	});

	it("trims server URLs", () => {
		expect(sanitizeSettings({ localServerUrl: "  http://x:1  " }).localServerUrl).toBe("http://x:1");
	});
});

describe("correction card settings", () => {
	it("defaults to the card with shortcuts on", () => {
		expect(DEFAULT_SETTINGS.issueUi).toBe("card");
		expect(DEFAULT_SETTINGS.cardShortcuts).toBe(true);
	});

	it("accepts the known displays and rejects anything else", () => {
		expect(sanitizeSettings({ issueUi: "menu" }).issueUi).toBe("menu");
		expect(sanitizeSettings({ issueUi: "card" }).issueUi).toBe("card");
		expect(sanitizeSettings({ issueUi: "popup" }).issueUi).toBe("card");
		expect(sanitizeSettings({ issueUi: 1 }).issueUi).toBe("card");
	});

	it("only takes a boolean for the shortcuts", () => {
		expect(sanitizeSettings({ cardShortcuts: false }).cardShortcuts).toBe(false);
		expect(sanitizeSettings({ cardShortcuts: "no" }).cardShortcuts).toBe(true);
	});
});

describe("upgradeStoredSettings", () => {
	it("keeps the wavy grammar underline of a profile saved before the shapes existed", () => {
		const upgraded = sanitizeSettings(upgradeStoredSettings({ provider: "js" }));
		expect(upgraded.grammarUnderline).toBe("wavy");
		expect(upgraded.spellingUnderline).toBe("wavy");
	});

	it("leaves a fresh install and a profile that already chose a shape alone", () => {
		expect(sanitizeSettings(upgradeStoredSettings(null)).grammarUnderline).toBe("dotted");
		expect(sanitizeSettings(upgradeStoredSettings({})).grammarUnderline).toBe("dotted");
		expect(sanitizeSettings(upgradeStoredSettings({ grammarUnderline: "solid" })).grammarUnderline).toBe("solid");
	});
});
