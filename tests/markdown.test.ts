import { describe, expect, it } from "vitest";
import { maskMarkdown } from "../src/markdown";

function assertSameLength(source: string): string {
	const masked = maskMarkdown(source);
	expect(masked).toHaveLength(source.length);
	return masked;
}

describe("maskMarkdown", () => {
	it("keeps offsets intact", () => {
		const source = "# Titre\n\nUn **texte** avec `du code` et [un lien](https://exemple.fr).\n";
		assertSameLength(source);
	});

	it("blanks fenced code blocks", () => {
		const source = "Avant.\n\n```js\nconst x = 1;\n```\n\nAprès.";
		const masked = assertSameLength(source);
		expect(masked).not.toContain("const x");
		expect(masked).toContain("Avant.");
		expect(masked).toContain("Après.");
	});

	it("blanks inline code and math but keeps the prose around them", () => {
		const source = "Voici `un_appel()` et $x^2$ dans la phrase.";
		const masked = assertSameLength(source);
		expect(masked).not.toContain("un_appel");
		expect(masked).not.toContain("x^2");
		expect(masked).toContain("Voici");
		expect(masked).toContain("dans la phrase.");
	});

	it("keeps the visible part of links at the right offset", () => {
		const source = "Voir [ma note](https://exemple.fr/page) et [[dossier/cible|mon alias]].";
		const masked = assertSameLength(source);
		expect(masked).toContain("ma note");
		expect(masked).toContain("mon alias");
		expect(masked).not.toContain("exemple.fr");
		expect(masked).not.toContain("dossier/cible");
	});

	it("blanks frontmatter", () => {
		const source = "---\ntitle: Essai\ntags: [un, deux]\n---\nLe texte.";
		const masked = assertSameLength(source);
		expect(masked.trim()).toBe("Le texte.");
	});
});

describe("maskMarkdown positions", () => {
	function indexOfIn(masked: string, needle: string): number {
		return masked.indexOf(needle);
	}

	it("leaves a link label at its original index", () => {
		const source = "Voir [ma note](https://exemple.fr/page) ici.";
		const masked = maskMarkdown(source);
		expect(indexOfIn(masked, "ma note")).toBe(source.indexOf("ma note"));
		expect(masked.slice(source.indexOf("ma note"), source.indexOf("ma note") + 7)).toBe("ma note");
	});

	it("leaves a wikilink alias at its original index", () => {
		const source = "Voir [[dossier/cible|mon alias]] ici.";
		const masked = maskMarkdown(source);
		expect(indexOfIn(masked, "mon alias")).toBe(source.indexOf("mon alias"));
	});

	it("leaves a plain wikilink target and an embed label at their original index", () => {
		const source = "[[Titre]] puis ![[Image|légende]] puis ![texte alt](img.png)";
		const masked = maskMarkdown(source);
		expect(indexOfIn(masked, "Titre")).toBe(source.indexOf("Titre"));
		expect(indexOfIn(masked, "légende")).toBe(source.indexOf("légende"));
		expect(indexOfIn(masked, "texte alt")).toBe(source.indexOf("texte alt"));
		expect(masked).not.toContain("Image");
		expect(masked).not.toContain("img.png");
	});

	it("blanks every line of a multi-line fenced block and nothing after it", () => {
		const source = "Avant.\n\n```js\nconst a = 1;\nconst b = 2;\nconst c = 3;\n```\n\nAprès le bloc.";
		const masked = maskMarkdown(source);
		expect(masked).not.toMatch(/const|js/);
		expect(indexOfIn(masked, "Après le bloc.")).toBe(source.indexOf("Après le bloc."));
		expect(masked.split("\n")).toHaveLength(source.split("\n").length);
	});

	it("does not treat the closing fence as a new opening fence", () => {
		const source = "```\ncode\n```\nTexte visible.\n```\nautre code\n```\nFin visible.";
		const masked = maskMarkdown(source);
		expect(masked).toContain("Texte visible.");
		expect(masked).toContain("Fin visible.");
		expect(masked).not.toContain("code");
	});

	it("keeps a longer fence open until a fence at least as long closes it", () => {
		const source = "````\n```\ndedans\n```\nencore dedans\n````\nDehors.";
		const masked = maskMarkdown(source);
		expect(masked).not.toContain("dedans");
		expect(masked).toContain("Dehors.");
	});

	it("blanks an unclosed fence up to the end of the document", () => {
		const source = "Avant.\n```\nnon fermé\nsuite";
		const masked = maskMarkdown(source);
		expect(masked).toContain("Avant.");
		expect(masked).not.toContain("non fermé");
		expect(masked).not.toContain("suite");
	});

	it("handles tilde fences and CRLF line endings", () => {
		const source = "~~~\r\ncode\r\n~~~\r\nTexte.\r\n";
		const masked = maskMarkdown(source);
		expect(masked).toHaveLength(source.length);
		expect(masked).not.toContain("code");
		expect(masked).toContain("Texte.");
	});

	it("keeps newlines so paragraphs keep their boundaries", () => {
		const source = "```\na\nb\n```\nTexte.";
		expect(maskMarkdown(source).split("\n")).toHaveLength(source.split("\n").length);
	});

	it("does not take an inline triple backtick with a backtick in its info string for a fence", () => {
		const source = "```code``` reste visible.";
		expect(maskMarkdown(source)).toContain("reste visible.");
	});
});
