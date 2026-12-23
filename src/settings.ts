import { LANGUAGE_SETTINGS, type LanguageSetting } from "./i18n";

export type ProviderId = "local" | "remote" | "js";

/** What a bulk fix does with an issue whose rule offers several corrections. */
export type AmbiguityPolicy = "skip" | "first";

/** Bounds on the stored list of families, so that a damaged file cannot flood the settings tab. */
const MAX_FAMILIES = 64;
const MAX_FAMILY_LENGTH = 40;

export const AMBIGUITY_POLICIES: readonly AmbiguityPolicy[] = ["skip", "first"];

/** How a click on an underlined issue is answered: the correction card, or Obsidian's native menu. */
export type IssueUi = "card" | "menu";

export const ISSUE_UIS: readonly IssueUi[] = ["card", "menu"];

/** What the status bar item shows: the count split by kind, the total only, or nothing. */
export type StatusBarMode = "breakdown" | "total" | "hidden";

export const STATUS_BAR_MODES: readonly StatusBarMode[] = ["breakdown", "total", "hidden"];

/** How the underline of an issue is drawn. */
export type UnderlineStyle = "wavy" | "dotted" | "solid";

export const UNDERLINE_STYLES: readonly UnderlineStyle[] = ["wavy", "dotted", "solid"];

export interface GrammalecteSettings {
	/** Interface language: "system" follows Obsidian. */
	language: LanguageSetting;
	provider: ProviderId;
	localServerUrl: string;
	remoteServerUrl: string;
	/** Lets a server URL use plain HTTP towards a host other than this machine. */
	allowInsecureHttp: boolean;
	checkAsYouType: boolean;
	debounceMs: number;
	checkGrammar: boolean;
	checkSpelling: boolean;
	/** Blank out code, math, links and frontmatter before checking. */
	ignoreMarkdownSyntax: boolean;
	/** Skip Templater tags (`<% ... %>` and its variants, on one line or several). */
	ignoreTemplater: boolean;
	/** Skip Obsidian comments (`%% ... %%`) and HTML comments, on one line or several. */
	ignoreComments: boolean;
	/** Skip the key and the `::` of Dataview inline fields (`key:: value`); the value stays checked. */
	ignoreInlineFields: boolean;
	/** Skip bare `http://` and `https://` URLs. */
	ignoreUrls: boolean;
	/** Skip transcriptions such as /likɔtʃe/ (text between slashes or brackets that holds IPA symbols). */
	ignorePhonetics: boolean;
	/** Let the name of a wikilink be read as part of its sentence; the name itself is never checked. */
	readLinkNames: boolean;
	/** Do not ask for a capital letter at the start of a list item. */
	ignoreListItemCapital: boolean;
	/** Grammalecte rule options, e.g. `{ "apos": false }`. */
	gcOptions: Record<string, boolean>;
	/** Rule ids the user chose never to see again. */
	ignoredRules: string[];
	/** Words of earlier versions, read once to create the dictionary file. */
	ignoredWords: string[];
	/** Share the personal dictionary with Obsidian's spellchecker. */
	sharedDictionary: boolean;
	/** The dictionary note of earlier versions, read once to create the dictionary file. */
	sharedDictionaryPath: string;
	/** Regular expressions (JavaScript syntax): the text they match is never checked. */
	ignoredPatterns: string[];
	/** Max characters sent in a single check. */
	maxTextLength: number;
	/** Grammalecte rule families (`apos`, `nbsp`, ...) that the "fix typography" commands correct. */
	bulkFixCategories: string[];
	/** What a bulk fix does with an issue that has several suggestions. */
	bulkFixAmbiguity: AmbiguityPolicy;
	/** What opens when an issue is clicked. */
	issueUi: IssueUi;
	/** Digits and letters trigger the suggestions and actions of the correction card. */
	cardShortcuts: boolean;
	statusBarMode: StatusBarMode;
	grammarUnderline: UnderlineStyle;
	spellingUnderline: UnderlineStyle;
}

export const DEFAULT_SETTINGS: GrammalecteSettings = {
	language: "system",
	provider: "local",
	// The default port of the Grammalecte server.
	localServerUrl: "http://localhost:8080",
	remoteServerUrl: "",
	allowInsecureHttp: false,
	// Off by default: nothing is sent to any server until the user asks for a check.
	checkAsYouType: false,
	debounceMs: 1200,
	checkGrammar: true,
	checkSpelling: true,
	ignoreMarkdownSyntax: true,
	ignoreTemplater: true,
	ignoreComments: true,
	ignoreInlineFields: true,
	ignoreUrls: true,
	ignorePhonetics: true,
	readLinkNames: true,
	ignoreListItemCapital: true,
	gcOptions: {},
	ignoredRules: [],
	ignoredWords: [],
	sharedDictionary: false,
	sharedDictionaryPath: "Dictionnaire Grammalecte.md",
	ignoredPatterns: [],
	maxTextLength: 60000,
	// Families with a single obvious correction: punctuation, spacing and apostrophes.
	bulkFixCategories: ["apos", "nbsp", "unit", "esp", "typo", "num"],
	bulkFixAmbiguity: "skip",
	issueUi: "card",
	cardShortcuts: true,
	statusBarMode: "breakdown",
	// Different shapes, as well as different colours, so the two kinds stay apart for everyone.
	grammarUnderline: "dotted",
	spellingUnderline: "wavy",
};

export function serverUrl(settings: GrammalecteSettings): string {
	const url = settings.provider === "remote" ? settings.remoteServerUrl : settings.localServerUrl;
	return url.replace(/\/+$/, "");
}

/** A fresh copy of the defaults: arrays and objects are never shared with `DEFAULT_SETTINGS`. */
export function createDefaultSettings(): GrammalecteSettings {
	return structuredClone(DEFAULT_SETTINGS);
}

const PROVIDERS: readonly ProviderId[] = ["local", "remote", "js"];

/** Inclusive integer bounds for numeric settings; they match the settings UI. */
const INTEGER_BOUNDS: Partial<Record<keyof GrammalecteSettings, readonly [number, number]>> = {
	debounceMs: [300, 5000],
	maxTextLength: [1, 10_000_000],
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Settings saved before the underline shapes existed keep the wavy grammar underline they had,
 * so an update does not change how an install that had saved settings looks (nor make a colour
 * override of the wavy shape stop working). A fresh install, or one that never saved anything,
 * gets the dotted default.
 */
export function upgradeStoredSettings(raw: unknown): unknown {
	if (!isRecord(raw) || Object.keys(raw).length === 0) return raw;
	if (Object.prototype.hasOwnProperty.call(raw, "grammarUnderline")) return raw;
	return { ...raw, grammarUnderline: "wavy" };
}

/**
 * Builds usable settings from whatever `data.json` holds. Each known key is
 * checked against the type of its default (and its bounds); anything invalid
 * falls back to the default, and unknown keys are dropped.
 */
export function sanitizeSettings(raw: unknown): GrammalecteSettings {
	const settings = createDefaultSettings() as unknown as Record<string, unknown>;
	if (!isRecord(raw)) return settings as unknown as GrammalecteSettings;

	for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof GrammalecteSettings)[]) {
		const fallback = DEFAULT_SETTINGS[key];
		const value = Object.prototype.hasOwnProperty.call(raw, key) ? raw[key] : undefined;
		if (key === "provider") {
			if (PROVIDERS.includes(value as ProviderId)) settings[key] = value;
		} else if (key === "language") {
			if (LANGUAGE_SETTINGS.includes(value as LanguageSetting)) settings[key] = value;
		} else if (key === "issueUi") {
			if (ISSUE_UIS.includes(value as IssueUi)) settings[key] = value;
		} else if (key === "statusBarMode") {
			if (STATUS_BAR_MODES.includes(value as StatusBarMode)) settings[key] = value;
		} else if (key === "grammarUnderline" || key === "spellingUnderline") {
			if (UNDERLINE_STYLES.includes(value as UnderlineStyle)) settings[key] = value;
		} else if (key === "bulkFixAmbiguity") {
			if (AMBIGUITY_POLICIES.includes(value as AmbiguityPolicy)) settings[key] = value;
		} else if (typeof fallback === "boolean") {
			if (typeof value === "boolean") settings[key] = value;
		} else if (typeof fallback === "string") {
			if (typeof value === "string") settings[key] = value.trim();
		} else if (typeof fallback === "number") {
			const bounds = INTEGER_BOUNDS[key];
			const valid =
				typeof value === "number" &&
				Number.isFinite(value) &&
				(!bounds || (Number.isInteger(value) && value >= bounds[0] && value <= bounds[1]));
			if (valid) settings[key] = value;
		} else if (key === "bulkFixCategories") {
			if (Array.isArray(value)) {
				const families = value
					.filter((item): item is string => typeof item === "string")
					.map((item) => item.trim())
					.filter((item) => item !== "" && item.length <= MAX_FAMILY_LENGTH);
				settings[key] = [...new Set(families)].slice(0, MAX_FAMILIES);
			}
		} else if (Array.isArray(fallback)) {
			if (Array.isArray(value)) {
				settings[key] = value.filter((item): item is string => typeof item === "string" && item !== "");
			}
		} else if (isRecord(value)) {
			const options: Record<string, boolean> = {};
			for (const [name, enabled] of Object.entries(value)) {
				if (name !== "__proto__" && typeof enabled === "boolean") options[name] = enabled;
			}
			settings[key] = options;
		}
	}
	return settings as unknown as GrammalecteSettings;
}
