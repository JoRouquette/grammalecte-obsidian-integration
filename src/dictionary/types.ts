import { wordKey } from "./format";

/** What a word of the personal dictionary can be, for the built-in engine to agree around it. */
export const WORD_TYPES = [
	"nom-m",
	"nom-f",
	"nom-e",
	"nom-mf",
	"nom-adj",
	"nom-m-pl",
	"nom-f-pl",
	"adjectif",
	"adverbe",
	"prenom-m",
	"prenom-f",
	"prenom-e",
	"famille",
	"lieu",
	"lieu-m",
	"lieu-f",
	"verbe",
] as const;
export type WordType = (typeof WORD_TYPES)[number];

export type FormSlot = "s" | "p" | "ms" | "fs" | "mp" | "fp" | "inf" | "p1s" | "p2s" | "p3s" | "p1p" | "p2p" | "p3p" | "pp";
export type Forms = Partial<Record<FormSlot, string>>;

export interface Qualification {
	type: WordType;
	forms: Forms;
}

/** A word of the file, with what qualifies it when something does. */
export interface TypedWord {
	word: string;
	type?: unknown;
	forms?: unknown;
}

/** Inflected form, lemma and Grammalecte tag. */
export type EngineEntry = [string, string, string];

const NOUN: FormSlot[] = ["s", "p"];
const BOTH_GENDERS: FormSlot[] = ["ms", "fs", "mp", "fp"];
const SLOTS: Partial<Record<WordType, FormSlot[]>> = {
	"nom-m": NOUN,
	"nom-f": NOUN,
	"nom-e": NOUN,
	"nom-mf": BOTH_GENDERS,
	"nom-adj": BOTH_GENDERS,
	"nom-m-pl": ["p"],
	"nom-f-pl": ["p"],
	adjectif: BOTH_GENDERS,
};
/** Proper nouns: one form, written with its capital. */
const PROPER_TAGS: Partial<Record<WordType, string>> = {
	"prenom-m": ":M1:m:i",
	"prenom-f": ":M1:f:i",
	"prenom-e": ":M1:e:i",
	famille: ":M2:e:i",
	lieu: ":MP:e:i",
	"lieu-m": ":MP:m:i",
	"lieu-f": ":MP:f:i",
};
const VERB: FormSlot[] = ["inf", "p1s", "p2s", "p3s", "p1p", "p2p", "p3p", "pp"];
const VERB_TAGS: Partial<Record<FormSlot, string>> = {
	inf: "Y",
	p1s: "Ip:1s",
	p2s: "Ip:2s",
	p3s: "Ip:3s",
	p1p: "Ip:1p",
	p2p: "Ip:2p",
	p3p: "Ip:3p",
	pp: "Q:A:m:s",
};

export function isWordType(value: unknown): value is WordType {
	return (WORD_TYPES as readonly unknown[]).includes(value);
}

/** The forms asked for a type; a type that does not inflect has none. */
export function formSlots(type: WordType): FormSlot[] {
	return [...(type === "verbe" ? VERB : (SLOTS[type] ?? []))];
}

function plural(word: string): string {
	if (/[sxz]$/i.test(word)) return word;
	if (/al$/i.test(word)) return `${word.slice(0, -2)}aux`;
	if (/(au|eu)$/i.test(word)) return `${word}x`;
	return `${word}s`;
}

/** The regular forms, to be corrected by hand. A verb is not conjugated. */
export function proposeForms(word: string, type: WordType): Forms {
	const slots = formSlots(type);
	if (slots.includes("s")) return { s: word, p: plural(word) };
	if (slots.includes("ms")) {
		const feminine = /e$/i.test(word) ? word : `${word}e`;
		return { ms: word, fs: feminine, mp: plural(word), fp: plural(feminine) };
	}
	// A noun without a singular is added as it is: in the plural.
	if (slots.includes("p")) return { p: word };
	return type === "verbe" ? { inf: word } : {};
}

/**
 * Puts the forms of the type being left into the slots the next one reads, so that a corrected
 * plural is not replaced by the regular one. A feminine noun stays on the feminine side.
 */
export function carryForms(from: WordType | "", to: WordType, forms: Forms): Forms {
	const carried: Forms = { ...forms };
	const set = (slot: FormSlot, value: string | undefined): void => {
		if (value !== undefined) carried[slot] = value;
	};
	const slots = from ? formSlots(from) : [];
	if (slots.includes("s")) {
		set(from === "nom-f" ? "fs" : "ms", forms.s);
		set(from === "nom-f" ? "fp" : "mp", forms.p);
	} else if (slots.includes("ms")) {
		const feminine = to === "nom-f" || to === "nom-f-pl";
		set("s", feminine ? forms.fs : forms.ms);
		set("p", feminine ? forms.fp : forms.mp);
	} else if (slots.includes("p")) {
		set(from === "nom-f-pl" ? "fp" : "mp", forms.p);
	}
	return carried;
}

/** The forms of the asked slots that hold something, trimmed. */
export function cleanForms(type: WordType, forms: unknown): Forms {
	const given = (typeof forms === "object" && forms !== null ? forms : {}) as Record<string, unknown>;
	const kept: Forms = {};
	for (const slot of formSlots(type)) {
		const value = given[slot];
		const form = typeof value === "string" ? value.trim().normalize("NFC") : "";
		if (form) kept[slot] = form;
	}
	return kept;
}

/** The word and its forms, all accepted as spelled. */
export function acceptedForms(entry: TypedWord): string[] {
	const forms = isWordType(entry.type) ? Object.values(cleanForms(entry.type, entry.forms)) : [];
	const kept = new Map([entry.word, ...forms].map((form) => [wordKey(form), form]));
	return [...kept.values()];
}

export function untypedWords(entries: readonly TypedWord[]): string[] {
	return entries.filter((entry) => !isWordType(entry.type)).map((entry) => entry.word);
}

function nounEntries(word: string, gender: "m" | "f" | "e", forms: Forms): EngineEntry[] {
	const singular = forms.s ?? word;
	const many = forms.p;
	if (singular === many) return [[singular, singular, `:N:${gender}:i/*`]];
	const entries: EngineEntry[] = [[singular, singular, `:N:${gender}:s/*`]];
	if (many) entries.push([many, singular, `:N:${gender}:p/*`]);
	return entries;
}

/** The four forms of a word that varies in gender; a form shared by both is tagged once. */
function genderedEntries(word: string, category: ":N" | ":A" | ":N:A", forms: Forms): EngineEntry[] {
	const lemma = forms.ms ?? word;
	const entries: EngineEntry[] = [];
	const pair = (masculine: string | undefined, feminine: string | undefined, number: "s" | "p"): void => {
		if (masculine && masculine === feminine) entries.push([masculine, lemma, `${category}:e:${number}/*`]);
		else {
			if (masculine) entries.push([masculine, lemma, `${category}:m:${number}/*`]);
			if (feminine) entries.push([feminine, lemma, `${category}:f:${number}/*`]);
		}
	};
	pair(lemma, forms.fs, "s");
	pair(forms.mp, forms.fp, "p");
	return entries;
}

function verbEntries(word: string, forms: Forms): EngineEntry[] {
	const infinitive = forms.inf ?? word;
	const group = /er$/i.test(infinitive) ? "V1" : "V3";
	return formSlots("verbe").flatMap((slot): EngineEntry[] => {
		const form = slot === "inf" ? infinitive : forms[slot];
		return form ? [[form, infinitive, `:${group}_itnq__a:${VERB_TAGS[slot]}/*`]] : [];
	});
}

/**
 * A common word added from the start of a sentence is kept with its capital, which the engine
 * would then ask for. Acronyms and mixed case stay as written.
 */
function common(form: string): string {
	return /^\p{Lu}[\p{Ll}'’-]*$/u.test(form) ? form.toLowerCase() : form;
}

/** What the engine's personal dictionary is built from. A word without a type is left out. */
export function engineEntries(entries: readonly TypedWord[]): EngineEntry[] {
	return entries.flatMap((entry): EngineEntry[] => {
		const { word, type } = entry;
		if (!isWordType(type)) return [];
		const proper = PROPER_TAGS[type];
		if (proper) return [[word, word, `${proper}/*`]];
		const base = common(word);
		const forms: Forms = {};
		for (const [slot, form] of Object.entries(cleanForms(type, entry.forms))) forms[slot as FormSlot] = common(form);
		switch (type) {
			case "nom-m":
				return nounEntries(base, "m", forms);
			case "nom-f":
				return nounEntries(base, "f", forms);
			case "nom-e":
				return nounEntries(base, "e", forms);
			case "nom-mf":
				return genderedEntries(base, ":N", forms);
			case "nom-adj":
				return genderedEntries(base, ":N:A", forms);
			case "adjectif":
				return genderedEntries(base, ":A", forms);
			case "nom-m-pl":
			case "nom-f-pl": {
				const form = forms.p ?? base;
				return [[form, form, `:N:${type === "nom-m-pl" ? "m" : "f"}:p/*`]];
			}
			case "verbe":
				return verbEntries(base, forms);
			default:
				return [[base, base, ":W/*"]];
		}
	});
}
