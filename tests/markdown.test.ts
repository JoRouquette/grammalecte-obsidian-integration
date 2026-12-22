import { describe, expect, it } from "vitest";
import { blankTemplater, compilePattern, compilePatterns, isValidPattern, maskMarkdown, maskText } from "../src/markdown";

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

	it("leaves an embed caption and an image label at their original index, and blanks plain targets", () => {
		const source = "[[Titre]] puis ![[Image|légende]] puis ![texte alt](img.png)";
		const masked = maskMarkdown(source);
		expect(masked).not.toContain("Titre");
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

describe("maskMarkdown protected zones", () => {
	function expectBlanked(source: string, hidden: string[], kept: string[] = []): void {
		const masked = maskMarkdown(source);
		expect(masked).toHaveLength(source.length);
		for (const word of hidden) expect(masked).not.toContain(word);
		for (const word of kept) expect(masked).toContain(word);
	}

	it("never exposes the target of a wikilink", () => {
		expectBlanked("Voir [[Compte rendu reunion]] hier", ["reunion", "Compte"], ["Voir", "hier"]);
	});

	it("never exposes an embedded file name or a heading anchor", () => {
		expectBlanked("![[Capture d'ecran.png]] et [[Note#Section ecrite]] et [[#Titre local]]", [
			"ecran",
			"Note",
			"Section",
			"Titre",
		]);
	});

	it("keeps only the alias of a wikilink with one", () => {
		expectBlanked("Voir [[Note#Section|mon alias]] ici", ["Note", "Section"], ["mon alias"]);
	});

	it("blanks callout types, footnote labels and link reference definitions", () => {
		expectBlanked("> [!warning] Attention ici\n> suite", ["warning"], ["Attention ici", "suite"]);
		expectBlanked("Un fait[^note] connu.\n\n[^note]: La note elle-même.", ["^note"], ["La note elle-même."]);
		expectBlanked("Texte.\n\n[ref]: https://exemple.fr/page \"Titre\"\n", ["ref", "exemple", "Titre"], ["Texte."]);
	});

	it("blanks code fenced inside a nested list and indented code blocks", () => {
		expectBlanked("- liste\n    ```js\n    const secret = 1;\n    ```\n- suite", ["secret"], ["suite"]);
		expectBlanked("Paragraphe.\n\n    du_code_indente(1)\n\nAprès.", ["du_code_indente"], ["Paragraphe.", "Après."]);
	});

	it("does not take a nested list item for an indented code block", () => {
		expectBlanked("- parent\n\n    enfant du parent\n", [], ["enfant du parent"]);
	});

	it("blanks frontmatter that ends the document without a newline", () => {
		expectBlanked("---\ntitle: Essai\n---", ["title", "Essai"]);
	});
});

describe("maskMarkdown block edges", () => {
	it("does not treat a fence indented by four spaces outside a list as a fence", () => {
		const source = "Exemple :\n\n    ```js\n    foo()\n\nSuite du texte avec des fautes.";
		const masked = assertSameLength(source);
		expect(masked).toContain("Suite du texte avec des fautes.");
	});

	it("still masks a fence nested in a list item", () => {
		const source = "- item\n    ```js\n    foo()\n    ```\nFin du texte.";
		const masked = assertSameLength(source);
		expect(masked).not.toContain("foo()");
		expect(masked).toContain("Fin du texte.");
	});

	it("keeps checking a paragraph of a list item that follows a lazy continuation", () => {
		const source = "- item\nsuite paresseuse\n\n    second paragraphe de l'item";
		expect(assertSameLength(source)).toContain("second paragraphe de l'item");
	});

	it("masks a nested fence that follows a lazy continuation line", () => {
		const source = "- item\nsuite paresseuse\n    ```js\n    foo()\n    ```\nFin du texte.";
		const masked = assertSameLength(source);
		expect(masked).not.toContain("foo()");
		expect(masked).toContain("Fin du texte.");
	});

	it("keeps checking a sub-list that follows a second paragraph of an item", () => {
		const source = "- item\n\n  deuxième paragraphe\n\n    - sous-élément à vérifier";
		expect(assertSameLength(source)).toContain("sous-élément à vérifier");
	});

	it("does not close a fence on a much more indented fence line", () => {
		const source = "```md\n- item\n    ```js\n    foo()\n    ```\n```\nFin du texte.";
		const masked = assertSameLength(source);
		expect(masked).not.toContain("foo()");
		expect(masked).toContain("Fin du texte.");
	});
	it("masks the type of a nested callout", () => {
		const masked = assertSameLength("> > [!faq] Question ouverte");
		expect(masked).not.toContain("faq");
		expect(masked).toContain("Question ouverte");
	});
});

describe("maskText with Templater tags", () => {
	const on = { markdown: false, phonetics: false, templater: true, patterns: [] as RegExp[] };

	it("blanks a tag on one line and keeps every offset", () => {
		const source = "Date : <% tp.date.now() %> fin.";
		const masked = maskText(source, on);
		expect(masked).toHaveLength(source.length);
		expect(masked).toBe("Date : " + " ".repeat("<% tp.date.now() %>".length) + " fin.");
	});

	it.each(["<%* tR += 1 %>", "<%- x -%>", "<%_ x _%>", "<%+ x +%>"])("blanks the variant %s", (tag) => {
		const source = `avant ${tag} après`;
		expect(maskText(source, on)).toBe(`avant ${" ".repeat(tag.length)} après`);
	});

	it("blanks a tag on several lines and keeps the line breaks", () => {
		const source = "Début\n<%*\n  const a = 1;\n  tR += a;\n%>\nFin";
		const masked = maskText(source, on);
		expect(masked).toHaveLength(source.length);
		expect(masked.split("\n")).toHaveLength(source.split("\n").length);
		expect(masked).not.toContain("const");
		expect(masked.startsWith("Début\n")).toBe(true);
		expect(masked.endsWith("\nFin")).toBe(true);
	});

	it("blanks a tag whose code holds the character > , with Markdown masking on too", () => {
		const source = "Texte <% tp.x > 1 ? \"a\" : \"b\" %> fin";
		const masked = maskText(source, { ...on, markdown: true });
		expect(masked).toBe("Texte " + " ".repeat(source.length - "Texte ".length - " fin".length) + " fin");
	});

	it("blanks every tag of a note, not only the first", () => {
		const masked = maskText("<% a %> et <% b %>", on);
		expect(masked.trim()).toBe("et");
	});

	it("leaves an unclosed <% alone", () => {
		const source = "Un <% jamais fermé et du texte après.";
		expect(maskText(source, on)).toBe(source);
	});

	it("keeps the carriage returns of a tag written with CRLF line ends", () => {
		const source = "Avant\r\n<%*\r\n  tR += 1;\r\n%>\r\nAprès";
		const masked = maskText(source, on);
		expect(masked).toHaveLength(source.length);
		expect(masked.split("\r\n")).toHaveLength(source.split("\r\n").length);
		expect(masked).not.toContain("tR");
	});

	it("blanks a tag at the very start of the text", () => {
		const masked = maskText("<% tp.file.title %> est une note.", on);
		expect(masked).toBe(" ".repeat("<% tp.file.title %>".length) + " est une note.");
	});

	it("leaves an unclosed <% alone with Markdown masking on", () => {
		const source = "Un <% jamais fermé et du texte après.";
		expect(maskText(source, { ...on, markdown: true })).toBe(source);
	});

	it("ignores a closing %> with no opening tag", () => {
		const source = "Un %> orphelin dans le texte.";
		expect(maskText(source, on)).toBe(source);
	});

	it("pairs a <% with the next %> even when the text between is prose", () => {
		const source = "Ouvrir avec <% puis du texte puis fermer avec %> fin.";
		const masked = maskText(source, on);
		expect(masked).toHaveLength(source.length);
		expect(masked).not.toContain("puis");
	});

	it("stays fast on a long text full of unclosed <% tags", () => {
		const source = "<% mot ".repeat(20000);
		const start = Date.now();
		const masked = maskText(source, on);
		expect(Date.now() - start).toBeLessThan(1000);
		expect(masked).toBe(source);
	});

	it("leaves the tags when the option is off or missing", () => {
		const source = "Date : <% tp.date.now() %>";
		expect(maskText(source, { ...on, templater: false })).toBe(source);
		expect(maskText(source, { markdown: false, phonetics: false, patterns: [] })).toBe(source);
	});
});

describe("maskText with comments", () => {
	const on = { markdown: false, phonetics: false, comments: true, patterns: [] as RegExp[] };

	it("blanks an Obsidian comment on one line and keeps every offset", () => {
		const source = "Avant %%note privée%% après.";
		const masked = maskText(source, on);
		expect(masked).toHaveLength(source.length);
		expect(masked).toBe("Avant " + " ".repeat("%%note privée%%".length) + " après.");
	});

	it("blanks an Obsidian comment on several lines and keeps the line breaks", () => {
		const source = "Début\n%%\nune note\nsur trois lignes\n%%\nFin";
		const masked = maskText(source, on);
		expect(masked).toHaveLength(source.length);
		expect(masked.split("\n")).toHaveLength(source.split("\n").length);
		expect(masked).not.toContain("note");
		expect(masked.endsWith("\nFin")).toBe(true);
	});

	it("blanks an HTML comment on several lines, with Markdown masking on too", () => {
		const source = "Début\n<!--\nun commentaire\nmulti-lignes\n-->\nFin";
		const masked = maskText(source, { ...on, markdown: true });
		expect(masked).toHaveLength(source.length);
		expect(masked).not.toContain("commentaire");
		expect(masked.split("\n")).toHaveLength(source.split("\n").length);
	});

	it("blanks every comment, not only the first", () => {
		expect(maskText("%% a %% et <!-- b --> et %% c %%", on).replace(/\s+/g, " ").trim()).toBe("et et");
	});

	it("leaves an unclosed comment alone", () => {
		const unclosedObsidian = "Un %% jamais fermé et du texte après.";
		const unclosedHtml = "Un <!-- jamais fermé et du texte après.";
		expect(maskText(unclosedObsidian, on)).toBe(unclosedObsidian);
		expect(maskText(unclosedHtml, on)).toBe(unclosedHtml);
	});

	it("stays fast on a long text full of unclosed comments", () => {
		const source = "<!-- mot ".repeat(20000);
		const start = Date.now();
		expect(maskText(source, on)).toBe(source);
		expect(Date.now() - start).toBeLessThan(1000);
	});

	it("does not take a %% inside a code block for a comment mark", () => {
		const source = "Texte un.\n\n```\nprintf(\"100%%\");\n```\n\nTexte deux %%note%% fin.";
		const masked = maskText(source, on);
		expect(masked).toContain("Texte un.");
		expect(masked).toContain("Texte deux ");
		expect(masked).not.toContain("note");
		expect(masked).toHaveLength(source.length);
	});

	it("does not pair a %% inside an HTML comment with a later one", () => {
		const source = "<!-- a %% --> Texte visible %% b %% fin.";
		const masked = maskText(source, on);
		expect(masked).toContain("Texte visible");
		expect(masked).not.toContain(" b ");
	});

	it("does not pair a <!-- inside an Obsidian comment with a later -->", () => {
		const source = "%% a <!-- %% Texte visible --> fin.";
		const masked = maskText(source, on);
		expect(masked).toContain("Texte visible");
	});

	it("keeps CRLF line ends in a multi-line comment", () => {
		const source = "Avant\r\n%%\r\nnote\r\n%%\r\nAprès";
		const masked = maskText(source, on);
		expect(masked).toHaveLength(source.length);
		expect(masked.split("\r\n")).toHaveLength(source.split("\r\n").length);
		expect(masked).not.toContain("note");
	});

	it("leaves comments when the option is off or missing", () => {
		const source = "Avant %%note%% après.";
		expect(maskText(source, { ...on, comments: false })).toBe(source);
		expect(maskText(source, { markdown: false, phonetics: false, patterns: [] })).toBe(source);
	});
});

describe("maskText with inline fields", () => {
	const on = { markdown: false, phonetics: false, inlineFields: true, patterns: [] as RegExp[] };

	it("blanks the key and the separator of a field at the start of a line, keeps the value", () => {
		const source = "statut:: en cours de rédaction";
		const masked = maskText(source, on);
		expect(masked).toHaveLength(source.length);
		expect(masked).toBe(" ".repeat("statut::".length) + " en cours de rédaction");
	});

	it("blanks the key of a field in a list item and in a bracket or parenthesis form", () => {
		expect(maskText("- auteur:: Jean", on)).toBe("- " + " ".repeat("auteur::".length) + " Jean");
		expect(maskText("Voir [humeur:: bonne] ici", on)).toBe("Voir " + " ".repeat("[humeur::".length) + " bonne] ici");
		expect(maskText("Voir (humeur:: bonne) ici", on)).toBe("Voir " + " ".repeat("(humeur::".length) + " bonne) ici");
	});

	it("accepts a key with spaces, accents and digits", () => {
		expect(maskText("Date de début 2:: lundi", on).trim()).toBe("lundi");
	});

	it("leaves ordinary text alone", () => {
		for (const source of [
			"On écrit std::vector en C++.",
			"Une phrase, avec:: deux points collés ? Oui.",
			"Une phrase. Milieu de ligne mot:: valeur.",
			"Texte sans rien de spécial.",
		]) {
			expect(maskText(source, on)).toBe(source);
		}
	});

	it("blanks several fields on a line, a numbered list item, a tab indent and CRLF line ends", () => {
		expect(maskText("[a:: 1] et [b:: 2]", on)).toBe(" ".repeat("[a::".length) + " 1] et " + " ".repeat("[b::".length) + " 2]");
		expect(maskText("1. clé:: v", on)).toBe("1. " + " ".repeat("clé::".length) + " v");
		expect(maskText("\tclé:: v", on)).toBe("\t" + " ".repeat("clé::".length) + " v");
		const crlf = "a\r\nclé:: v\r\nb";
		expect(maskText(crlf, on)).toBe("a\r\n" + " ".repeat("clé::".length) + " v\r\nb");
	});

	it("keeps the offsets when the masked text holds the key of a field next to another family", () => {
		const source = "statut:: voir https://x.fr/a_b %%note%% fin";
		const masked = maskText(source, { ...on, urls: true, comments: true });
		expect(masked).toHaveLength(source.length);
		expect(masked).toBe(" ".repeat("statut::".length) + " voir " + " ".repeat("https://x.fr/a_b".length) + " " + " ".repeat("%%note%%".length) + " fin");
	});

	it("stays fast on a very long line of key characters with no separator", () => {
		const source = "a ".repeat(100000);
		const start = Date.now();
		expect(maskText(source, on)).toBe(source);
		expect(Date.now() - start).toBeLessThan(1000);
	});

	it("leaves fields when the option is off or missing", () => {
		const source = "statut:: en cours";
		expect(maskText(source, { ...on, inlineFields: false })).toBe(source);
		expect(maskText(source, { markdown: false, phonetics: false, patterns: [] })).toBe(source);
	});
});

describe("maskText with bare URLs", () => {
	const on = { markdown: false, phonetics: false, urls: true, patterns: [] as RegExp[] };

	it("blanks a bare URL that holds underscores, with Markdown masking on too", () => {
		const source = "Voir https://exemple.fr/a_b_c/page ici.";
		const masked = maskText(source, { ...on, markdown: true });
		expect(masked).toBe("Voir " + " ".repeat("https://exemple.fr/a_b_c/page".length) + " ici.");
	});

	it("keeps the final punctuation of a sentence out of the URL", () => {
		expect(maskText("Voir http://exemple.fr/x.", on)).toBe("Voir " + " ".repeat("http://exemple.fr/x".length) + ".");
		expect(maskText("(voir https://exemple.fr/x), puis", on)).toBe(
			"(voir " + " ".repeat("https://exemple.fr/x".length) + "), puis",
		);
	});

	it("blanks every URL of a note and keeps the offsets", () => {
		const source = "a https://x.fr/1 b http://y.fr/2 c";
		const masked = maskText(source, on);
		expect(masked).toHaveLength(source.length);
		expect(masked.replace(/\s+/g, " ")).toBe("a b c");
	});

	it("leaves ordinary text alone", () => {
		const source = "Le protocole https se lit à voix haute : http, puis deux points.";
		expect(maskText(source, on)).toBe(source);
	});

	it("recognises an upper-case scheme and keeps a closing quote out of the URL", () => {
		expect(maskText("HTTPS://X.FR/A fin", on)).toBe(" ".repeat("HTTPS://X.FR/A".length) + " fin");
		expect(maskText("«https://x.fr/a» fin", on)).toBe("«" + " ".repeat("https://x.fr/a".length) + "» fin");
	});

	it("leaves the closing parenthesis of a wiki address visible", () => {
		const masked = maskText("Voir https://fr.wikipedia.org/wiki/Python_(langage) ici", on);
		expect(masked).toContain(") ici");
		expect(masked).not.toContain("wikipedia");
	});

	it("stays fast on a long text of repeated scheme prefixes", () => {
		const source = "http://.".repeat(50000);
		const start = Date.now();
		maskText(source, on);
		expect(Date.now() - start).toBeLessThan(1000);
	});

	it("leaves URLs when the option is off or missing", () => {
		const source = "Voir https://exemple.fr/x ici.";
		expect(maskText(source, { ...on, urls: false })).toBe(source);
		expect(maskText(source, { markdown: false, phonetics: false, patterns: [] })).toBe(source);
	});
});

describe("maskText", () => {
	const none = { markdown: false, phonetics: true, patterns: [] as RegExp[] };

	it("blanks a transcription between slashes and keeps every offset", () => {
		const source = "La prononciation /likɔtʃe/ est notée.";
		const masked = maskText(source, none);
		expect(masked).toHaveLength(source.length);
		expect(masked).not.toContain("likɔtʃe");
		expect(masked.startsWith("La prononciation ")).toBe(true);
		expect(masked.endsWith(" est notée.")).toBe(true);
	});

	it("blanks a transcription between square brackets", () => {
		expect(maskText("Le chat [ʃa] dort.", none)).toBe("Le chat      dort.");
	});

	it("keeps ordinary slashes and brackets, even when a transcription follows later", () => {
		const source = "et/ou [note] puis un chemin a/b";
		expect(maskText(source, none)).toBe(source);
	});

	it("does not treat French letters as phonetic symbols", () => {
		const source = "Un cœur /très/ gros, à [côté].";
		expect(maskText(source, none)).toBe(source);
	});

	it("leaves transcriptions alone when the option is off", () => {
		const source = "Voir /likɔtʃe/.";
		expect(maskText(source, { ...none, phonetics: false })).toBe(source);
	});

	it("does not run across lines or past the length bound", () => {
		const source = "/ab\nɔ/ et /" + "a".repeat(100) + "ɔ/";
		expect(maskText(source, none)).toBe(source);
	});

	it("applies the user patterns to the text as written, per line", () => {
		const patterns = compilePatterns(["\\bCSS\\w*", "^TODO.*$"]);
		const source = "On parle de CSSX ici.\nTODO: revoir\nFin.";
		const masked = maskText(source, { markdown: false, phonetics: false, patterns });
		expect(masked).toHaveLength(source.length);
		expect(masked).toBe("On parle de      ici.\n           \nFin.".replace("           ", " ".repeat("TODO: revoir".length)));
	});

	it("combines Markdown masking and patterns", () => {
		const masked = maskText("`code` et ABC123", { markdown: true, phonetics: false, patterns: compilePatterns(["[A-Z]+\\d+"]) });
		expect(masked.trim()).toBe("et");
	});
});

describe("user patterns", () => {
	it("accepts a valid pattern and rejects one that does not compile", () => {
		expect(isValidPattern("a+b")).toBe(true);
		expect(isValidPattern("(")).toBe(false);
		expect(isValidPattern("")).toBe(false);
	});

	it("rejects a pattern that is too long", () => {
		expect(compilePattern("a".repeat(301))).toBeNull();
		expect(compilePattern("a".repeat(300))).not.toBeNull();
	});

	it("skips unusable patterns and takes at most a hundred", () => {
		expect(compilePatterns(["(", "ok"])).toHaveLength(1);
		expect(compilePatterns(Array.from({ length: 150 }, () => "a"))).toHaveLength(100);
	});

	it("does not loop on a pattern that matches nothing", () => {
		expect(maskText("abc", { markdown: false, phonetics: false, patterns: compilePatterns(["x*"]) })).toBe("abc");
	});
});

describe("wikilink names", () => {
	const names = (source: string) => maskMarkdown(source, { linkNames: true });

	it("keeps the name of a plain link next to the words around it, and every offset after it", () => {
		const source = "de la [[Monairie]] sont";
		const masked = names(source);
		expect(masked).toBe(`de la Monairie${" ".repeat(4)} sont`);
		expect(masked).toHaveLength(source.length);
	});

	it("brings an apostrophe and the name together", () => {
		const masked = maskText("Voici l'[[Arali]] est", { markdown: true, phonetics: false, patterns: [], linkNames: true });
		expect(masked.startsWith("Voici l'Arali")).toBe(true);
		expect(masked).toHaveLength("Voici l'[[Arali]] est".length);
	});

	it("shows the note of a link to a heading or a block, and the heading of a link inside the note", () => {
		expect(names("[[Note#Titre]]").trim()).toBe("Note");
		expect(names("[[Note^abc123]]").trim()).toBe("Note");
		expect(names("[[#Titre]]").trim()).toBe("Titre");
	});

	it("blanks what has no name to read: embeds and empty links", () => {
		expect(names("![[image.png]]").trim()).toBe("");
		expect(names("[[]]").trim()).toBe("");
		expect(names("[[#]]").trim()).toBe("");
	});

	it("leaves an alias where it is, and the link whole when the option is off", () => {
		expect(names("[[Cible|alias]]")).toBe(maskMarkdown("[[Cible|alias]]"));
		expect(maskMarkdown("de la [[Monairie]] sont")).toBe(`de la ${" ".repeat("[[Monairie]]".length)} sont`);
		expect(maskMarkdown("de la [[Monairie]] sont", { linkNames: false })).toBe(maskMarkdown("de la [[Monairie]] sont"));
	});
});

describe("maskText: a Templater tag quoted in code", () => {
	const on = { markdown: true, phonetics: false, templater: true, patterns: [] as RegExp[] };
	const off = { ...on, markdown: false };

	it("does not open a tag at a `<%` written in inline code", () => {
		const source = "Voir `<%` pour ouvrir.\nUne phrase à vérifier.\nPuis `%>` pour fermer.";
		expect(maskText(source, on)).toContain("Une phrase à vérifier.");
	});

	it("does not open a tag at a `<%` written in a fenced block", () => {
		const source = "```\n<%\n```\n\nProse visible.\n\n```\n%>\n```\n";
		expect(maskText(source, on)).toContain("Prose visible.");
	});

	it("still blanks a real tag next to a quoted one", () => {
		const source = "Écrire `<%` ouvre une balise : <% tp.date.now() %> ici.";
		const masked = maskText(source, on);
		expect(masked).toHaveLength(source.length);
		expect(masked).not.toContain("tp.date");
		expect(masked.endsWith(" ici.")).toBe(true);
	});

	it("blanks a tag that holds a template literal", () => {
		const source = "avant <% `a` + tp.file.title %> après";
		expect(maskText(source, on)).toBe("avant " + " ".repeat("<% `a` + tp.file.title %>".length) + " après");
	});

	it("blanks a tag in the frontmatter", () => {
		const source = "---\ntitre: <% tp.file.title %>\n---\nTexte.";
		expect(maskText(source, off)).toBe("---\ntitre: " + " ".repeat("<% tp.file.title %>".length) + "\n---\nTexte.");
	});

	it("closes a tag at the first %> even when a lone backtick stands in it", () => {
		const source = "<% tp.x + '`' %> puis `code` fin";
		const masked = maskText(source, on);
		expect(masked).not.toContain("tp.x");
		expect(masked.startsWith(" ".repeat("<% tp.x + '`' %>".length))).toBe(true);
	});

	it("closes a tag at the first %> even when that %> stands between backticks", () => {
		const source = "<% tp.x(`a%>b`) %> reste";
		// `quoted` is the text with its code blanked: the `%>` inside the backticks is hidden there, but the tag still ends at it.
		const quoted = source.replace(/`[^`]+`/, (code) => " ".repeat(code.length));
		expect(blankTemplater(source, source, quoted)).toBe(" ".repeat("<% tp.x(`a%>".length) + "b`) %> reste");
	});

	it("keeps masking a tag written in a code block when Markdown masking is off", () => {
		const source = "```js\nconst d = '<% tp.date.now() %>';\n```";
		expect(maskText(source, off)).toBe("```js\nconst d = '" + " ".repeat("<% tp.date.now() %>".length) + "';\n```");
	});
});
