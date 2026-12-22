import type { Issue } from "./types";

/** Rules that ask for a capital letter where a paragraph starts. */
const CAPITAL_AT_START_RULES: ReadonlySet<string> = new Set(["majuscule_début_paragraphe"]);

/** Rules that complain about blanks: too many in a row (`esp_milieu_ligne`, ...) or at the edge of a line (`tab_début_ligne`, `tab_fin_ligne`). */
const SPACE_COUNT_RULES = /^(?:esp|tab)_/;

/** What can stand before the first word of a list item: quote marks, the bullet or number, a task box, emphasis markers. */
const LIST_ITEM_PREFIX = /^(?:[ \t]*>)*[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?[*_~=]*$/;

/**
 * True when the issue is a blank run that exists only because masking replaced emphasis
 * markers, link brackets and the like with spaces: the real text holds at most one space
 * there, so there is nothing to correct.
 */
export function isMaskArtifact(text: string, masked: string, issue: Pick<Issue, "from" | "to" | "ruleId">): boolean {
	// Only the rules that count or place blanks: a rule that asks for a no-break space there is right.
	if (!SPACE_COUNT_RULES.test(issue.ruleId)) return false;
	const visible = masked.slice(issue.from, issue.to);
	if (!/^\s+$/.test(visible)) return false;
	const original = text.slice(issue.from, issue.to);
	if (original === visible) return false;
	// A run of two blanks is the defect of esp_*; a single real blank is already the defect of tab_*, so there the real text must hold none.
	const realBlanks = original.replace(/\S/g, "").length;
	return realBlanks <= (issue.ruleId.startsWith("tab_") ? 0 : 1);
}

/**
 * True for a "capital letter at the start of a paragraph" issue on a word that follows a masked
 * zone on its line (a Templater tag, the key of a Dataview field, a comment, a URL): in the note
 * that word does not start the paragraph. `zoned` is the text with only those zones blanked, or a
 * function that makes it (called only for a capital-letter issue).
 */
export function followsMaskedZone(text: string, zoned: string | (() => string), issue: Pick<Issue, "from" | "ruleId">): boolean {
	if (!CAPITAL_AT_START_RULES.has(issue.ruleId.normalize("NFC"))) return false;
	const zones = typeof zoned === "function" ? zoned() : zoned;
	const lineStart = text.lastIndexOf("\n", issue.from - 1) + 1;
	for (let i = lineStart; i < issue.from; i++) {
		if (!/\s/.test(text.charAt(i)) && /\s/.test(zones.charAt(i))) return true;
	}
	return false;
}

/** True for a "capital letter at the start of a paragraph" issue sitting on the first word of a list item. */
export function isListItemCapital(text: string, issue: Pick<Issue, "from" | "ruleId">): boolean {
	if (!CAPITAL_AT_START_RULES.has(issue.ruleId.normalize("NFC"))) return false;
	const lineStart = text.lastIndexOf("\n", issue.from - 1) + 1;
	return LIST_ITEM_PREFIX.test(text.slice(lineStart, issue.from));
}