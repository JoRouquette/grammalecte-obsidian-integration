import { afterEach, describe, expect, it } from "vitest";
import { getLocale, pickLocale, resolveLocale, setLocale, t } from "../src/i18n";
import { checkServerUrl } from "../src/url";
import { en, fr } from "../src/i18n/locales";
import { describeBulkFix, categoryLabel, type BulkPlan } from "../src/editor/bulk";
import { DEFAULT_SETTINGS, sanitizeSettings } from "../src/settings";
import { setStubLanguage } from "./stubs/obsidian";

function leaves(node: unknown, prefix = ""): Map<string, string> {
	const found = new Map<string, string>();
	for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
		if (typeof value === "string") found.set(`${prefix}${key}`, value);
		else for (const [path, text] of leaves(value, `${prefix}${key}.`)) found.set(path, text);
	}
	return found;
}

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!).sort();

afterEach(() => setLocale("en"));

describe("dictionaries", () => {
	const english = leaves(en);
	const french = leaves(fr);

	it("French has exactly the keys of English", () => {
		expect([...french.keys()].sort()).toEqual([...english.keys()].sort());
	});

	it("no sentence is empty", () => {
		for (const [key, text] of [...english, ...french]) expect(text.trim(), key).not.toBe("");
	});

	it("both languages use the same {placeholders}", () => {
		for (const [key, text] of english) expect(placeholders(french.get(key)!), key).toEqual(placeholders(text));
	});
});

describe("t", () => {
	it("speaks English until a language is set", () => {
		expect(getLocale()).toBe("en");
		expect(t("menu.learnMore")).toBe("Learn more");
	});

	it("follows the current language", () => {
		setLocale("fr");
		expect(t("menu.learnMore")).toBe("En savoir plus");
	});

	it("fills placeholders and leaves unknown ones visible", () => {
		expect(t("menu.fixRule", { count: 3 })).toBe("Fix the 3 occurrences of this rule");
		expect(t("menu.fixRule")).toBe("Fix the {count} occurrences of this rule");
	});

	it("does not interpret the values it inserts", () => {
		expect(t("menu.ruleIgnored", { rule: "{count}" })).toBe("Rule {count} ignored.");
	});
});

describe("resolveLocale", () => {
	const obsidianLanguage = setStubLanguage;

	afterEach(() => setStubLanguage("en"));

	it("keeps an explicit language", () => {
		expect(resolveLocale("fr")).toBe("fr");
		expect(resolveLocale("en")).toBe("en");
	});

	it("follows Obsidian's language when it is one the plugin ships", () => {
		obsidianLanguage("fr");
		expect(resolveLocale("system")).toBe("fr");
		obsidianLanguage("fr-CA");
		expect(resolveLocale("system")).toBe("fr");
	});

	it("falls back to English for any other language", () => {
		obsidianLanguage("zh");
		expect(resolveLocale("system")).toBe("en");
	});
});

describe("pickLocale", () => {
	it("prefers Obsidian's language and falls back to the browser's on older Obsidian", () => {
		expect(pickLocale("fr", "en-US")).toBe("fr");
		expect(pickLocale("", "fr-FR")).toBe("fr");
		expect(pickLocale("", "de")).toBe("en");
		expect(pickLocale("", "")).toBe("en");
	});
});

describe("English wording is unchanged", () => {
	it.each([
		["notices.openNoteFirst", "open a note in edit mode first."],
		["settings.engine.removed", "engine removed."],
		["engine.installedNotice", "engine installed."],
		["engine.installed", "Engine installed."],
		["menu.addToDictionary", "Add to personal dictionary"],
		["modal.apply", "Apply"],
		["errors.noServerUrl", "No server URL configured."],
		["errors.installRunning", "Another engine install or removal is already running."],
	] as const)("%s", (key, expected) => {
		expect(t(key)).toBe(expected);
	});
});

describe("messages in French", () => {
	it("translates URL errors", () => {
		setLocale("fr");
		expect(checkServerUrl("")).toEqual({ status: "invalid", message: "Aucune adresse de serveur n’est configurée." });
	});
});

describe("language setting", () => {
	it("defaults to following Obsidian", () => {
		expect(DEFAULT_SETTINGS.language).toBe("system");
	});

	it("accepts the known languages and rejects anything else", () => {
		expect(sanitizeSettings({ language: "fr" }).language).toBe("fr");
		expect(sanitizeSettings({ language: "en" }).language).toBe("en");
		expect(sanitizeSettings({ language: "system" }).language).toBe("system");
		expect(sanitizeSettings({ language: "de" }).language).toBe("system");
		expect(sanitizeSettings({ language: 3 }).language).toBe("system");
	});
});

describe("translated labels", () => {
	const plan: BulkPlan = { changes: [], fixed: 2, rules: new Map(), ambiguous: 1, unsafe: 0, stale: 0, overlapping: 0 };

	it("labels a family in each language and shows an unknown family as is", () => {
		expect(categoryLabel("nbsp")).toBe("non-breaking space");
		setLocale("fr");
		expect(categoryLabel("nbsp")).toBe("espace insécable");
		expect(categoryLabel("inconnue")).toBe("inconnue");
	});

	it("describes a bulk fix in French", () => {
		setLocale("fr");
		expect(describeBulkFix(plan)).toBe("2 corrigée(s), 1 laissée(s) de côté (1 avec plusieurs suggestions).");
	});
});
