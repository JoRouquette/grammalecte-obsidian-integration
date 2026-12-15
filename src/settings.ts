export type ProviderId = "local" | "remote" | "js";

export interface GrammalecteSettings {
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
	/** Grammalecte rule options, e.g. `{ "apos": false }`. */
	gcOptions: Record<string, boolean>;
	/** Rule ids the user chose never to see again. */
	ignoredRules: string[];
	/** Words the user added to their personal dictionary. */
	ignoredWords: string[];
	/** Max characters sent in a single check. */
	maxTextLength: number;
}

export const DEFAULT_SETTINGS: GrammalecteSettings = {
	provider: "local",
	// A dedicated, uncommon port, so another local service is never mistaken for the server.
	localServerUrl: "http://localhost:47480",
	remoteServerUrl: "",
	allowInsecureHttp: false,
	// Off by default: nothing is sent to any server until the user asks for a check.
	checkAsYouType: false,
	debounceMs: 1200,
	checkGrammar: true,
	checkSpelling: true,
	ignoreMarkdownSyntax: true,
	gcOptions: {},
	ignoredRules: [],
	ignoredWords: [],
	maxTextLength: 60000,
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
