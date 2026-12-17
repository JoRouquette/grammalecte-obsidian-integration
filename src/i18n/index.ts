import * as obsidian from "obsidian";
import { DICTIONARIES, LOCALES, type Locale, type TranslationKey } from "./locales";

export type { Locale, TranslationKey } from "./locales";

/** What the settings store: a fixed language, or "system" to follow Obsidian. */
export type LanguageSetting = "system" | Locale;

export const LANGUAGE_SETTINGS: readonly LanguageSetting[] = ["system", ...LOCALES];

const FALLBACK: Locale = "en";

let current: Locale = FALLBACK;

/** The language Obsidian itself runs in, narrowed to a language the plugin ships. */
export function detectSystemLocale(): Locale {
	// getLanguage() only exists from Obsidian 1.8.7, while the plugin supports 1.4: look it up at run time.
	const getLanguage = (obsidian as { getLanguage?: () => string }).getLanguage;
	return pickLocale(typeof getLanguage === "function" ? getLanguage() : "", typeof navigator === "undefined" ? "" : navigator.language);
}

/** Obsidian's language when known, else the browser's (older Obsidian), narrowed to a shipped language. */
export function pickLocale(obsidianLanguage: string, browserLanguage: string): Locale {
	const base = (obsidianLanguage || browserLanguage).toLowerCase().split(/[-_]/)[0] ?? "";
	return LOCALES.find((locale) => locale === base) ?? FALLBACK;
}

export function resolveLocale(setting: LanguageSetting): Locale {
	return setting === "system" ? detectSystemLocale() : setting;
}

/** Sets the language used by every later call to `t`. */
export function setLocale(locale: Locale): void {
	current = locale;
}

export function getLocale(): Locale {
	return current;
}

function lookup(locale: Locale, key: string): string | undefined {
	let node: unknown = DICTIONARIES[locale];
	for (const part of key.split(".")) {
		if (typeof node !== "object" || node === null || !Object.prototype.hasOwnProperty.call(node, part)) return undefined;
		node = (node as Record<string, unknown>)[part];
	}
	return typeof node === "string" ? node : undefined;
}

/** The sentence for `key` in the current language; each {name} is replaced from `params`. */
export function t(key: TranslationKey, params?: Record<string, string | number>): string {
	const text = lookup(current, key) ?? lookup(FALLBACK, key) ?? key;
	if (!params) return text;
	return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
		Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole,
	);
}
