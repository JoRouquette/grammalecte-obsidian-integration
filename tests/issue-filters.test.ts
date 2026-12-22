import { describe, expect, it } from "vitest";
import { followsMaskedZone, isListItemCapital, isMaskArtifact } from "../src/issueFilters";
import { maskText } from "../src/markdown";

const CAPITAL = "majuscule_début_paragraphe";
const SPACES = "esp_milieu_ligne";

function mask(text: string): string {
	return maskText(text, { markdown: true, phonetics: false, patterns: [], linkNames: true });
}

describe("isMaskArtifact", () => {
	it("drops the blanks left by a closing emphasis marker followed by one space", () => {
		const text = "- *chaînes* : trajectoires";
		const from = text.indexOf("* ");
		expect(isMaskArtifact(text, mask(text), { from, to: from + 2, ruleId: SPACES })).toBe(true);
	});

	it("drops the blanks left by the brackets of a link followed by one space", () => {
		const text = "de la [[Monairie]] sont";
		const from = text.indexOf("]] ");
		expect(isMaskArtifact(text, mask(text), { from, to: from + 3, ruleId: SPACES })).toBe(true);
	});

	it("keeps two spaces that are really in the note", () => {
		const text = "*a*  b";
		expect(isMaskArtifact(text, mask(text), { from: 2, to: 5, ruleId: SPACES })).toBe(false);
		const plain = "un  mot";
		expect(isMaskArtifact(plain, mask(plain), { from: 2, to: 4, ruleId: SPACES })).toBe(false);
	});

	it("drops the blank left by a leading emphasis marker that Grammalecte reads as a line indent", () => {
		const text = "*Lieux* : Toulouse";
		expect(isMaskArtifact(text, mask(text), { from: 0, to: 1, ruleId: "tab_début_ligne" })).toBe(true);
	});

	it("drops the blanks left by a trailing emphasis marker that Grammalecte reads as trailing spaces", () => {
		const text = "Un mot en **gras**";
		const from = text.indexOf("**gras**") + 6;
		expect(isMaskArtifact(text, mask(text), { from, to: text.length, ruleId: "tab_fin_ligne" })).toBe(true);
	});

	it("keeps blanks at the edge of a line that are really in the note", () => {
		const lead = " mot";
		expect(isMaskArtifact(lead, mask(lead), { from: 0, to: 1, ruleId: "tab_début_ligne" })).toBe(false);
		const tail = "mot  ";
		expect(isMaskArtifact(tail, mask(tail), { from: 3, to: 5, ruleId: "tab_fin_ligne" })).toBe(false);
	});

	it("keeps a real blank that sits right next to an emphasis marker", () => {
		const lead = " *mot*";
		expect(isMaskArtifact(lead, mask(lead), { from: 0, to: 2, ruleId: "tab_début_ligne" })).toBe(false);
		const tail = "*mot* ";
		expect(isMaskArtifact(tail, mask(tail), { from: 4, to: 6, ruleId: "tab_fin_ligne" })).toBe(false);
	});

	it("keeps an issue of a rule that is not about counting blanks", () => {
		const text = "- *chaînes* : trajectoires";
		const from = text.indexOf("* ");
		expect(isMaskArtifact(text, mask(text), { from, to: from + 2, ruleId: "nbsp_avant_deux_points" })).toBe(false);
	});

	it("only concerns ranges made of blanks", () => {
		const text = "un *mot* ici";
		expect(isMaskArtifact(text, mask(text), { from: 3, to: 6, ruleId: SPACES })).toBe(false);
	});
});

describe("isListItemCapital", () => {
	const at = (text: string, word: string, ruleId = CAPITAL) => isListItemCapital(text, { from: text.indexOf(word), ruleId });

	it("recognises the first word of a list item, whatever the marker", () => {
		expect(at("Voici :\n- arcanique, provient", "arcanique")).toBe(true);
		expect(at("1. arcanique", "arcanique")).toBe(true);
		expect(at("2) arcanique", "arcanique")).toBe(true);
		expect(at("  * arcanique", "arcanique")).toBe(true);
		expect(at("- [ ] arcanique", "arcanique")).toBe(true);
		expect(at("> - arcanique", "arcanique")).toBe(true);
		expect(at("- *arcanique*", "arcanique")).toBe(true);
		expect(at("- **arcanique** : sens", "arcanique")).toBe(true);
		expect(at("- [ ] _arcanique_", "arcanique")).toBe(true);
	});

	it("does not touch a paragraph, nor a word inside a list item", () => {
		expect(at("arcanique est un mot", "arcanique")).toBe(false);
		expect(at("- Une phrase. arcanique", "arcanique")).toBe(false);
		expect(at("Voici :\n\narcanique", "arcanique")).toBe(false);
	});

	it("only concerns the capital letter rule", () => {
		expect(at("- arcanique", "arcanique", "autre_regle")).toBe(false);
	});
});

describe("followsMaskedZone", () => {
	const zones = (text: string) =>
		maskText(text, { markdown: false, phonetics: false, templater: true, inlineFields: true, urls: true, patterns: [] });
	const at = (text: string, word: string) => ({ from: text.indexOf(word), ruleId: CAPITAL });

	it.each([
		["- statut:: en cours", "en"],
		["statut:: en cours", "en"],
		["<% tp.file.title %> le texte", "le"],
		["- https://exemple.fr le texte", "le"],
		["- [lieu:: ici] et la suite", "ici"],
		["Texte.\n<%\n x\n%> le mot", "le mot"],
	])("is true for %s", (text, word) => {
		expect(followsMaskedZone(text, zones(text), at(text, word))).toBe(true);
	});

	it.each([
		["- le texte", "le"],
		["le texte", "le"],
		["**le** texte", "le"],
		["Une phrase. le texte", "le"],
		["%% note %% le texte", "le"],
		["le texte <% x %> la suite", "le"],
	])("is false for %s", (text, word) => {
		expect(followsMaskedZone(text, zones(text), at(text, word))).toBe(false);
	});

	it("ignores a rule that is not about a capital letter", () => {
		const text = "statut:: en cours";
		expect(followsMaskedZone(text, zones(text), { from: text.indexOf("en"), ruleId: "esp_milieu_ligne" })).toBe(false);
	});

	it("only looks at the line of the issue", () => {
		const text = "statut:: ok\nle texte";
		expect(followsMaskedZone(text, zones(text), at(text, "le texte"))).toBe(false);
	});
});
