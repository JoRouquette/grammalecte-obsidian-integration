/**
 * The dictionary note: one entry per line, plain or as a list item. What follows a bar belongs to
 * the entry but not to the word. Frontmatter, headings and comments are not entries.
 */

/** How two words are compared: the same way as the plugin's own list of ignored words. */
export function wordKey(word: string): string {
	return word.normalize("NFC").toLowerCase();
}

/** The word of a line, or an empty string when the line is not an entry. */
export function lineWord(line: string): string {
	const text = line.replace(/%%.*?%%|<!--.*?-->/g, "").trim();
	if (text.startsWith("#") || text.startsWith("%%") || text.startsWith("<!--") || /^([-*_])(\s*\1){2,}$/.test(text)) {
		return "";
	}
	const item = text.replace(/^(?:[-*+]|\d+[.)])(\s+|$)/, "").replace(/^\[.\](\s+|$)/, "");
	return (item.split("|")[0] ?? "").trim();
}

/** Whether the note can hold this word as it is written. */
export function isEntry(word: string): boolean {
	return word !== "" && lineWord(word) === word;
}

/** Index of the first line after the frontmatter block, if the note opens with one. */
export function bodyStart(lines: readonly string[]): number {
	if (lines[0]?.trim() !== "---") return 0;
	const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
	return end < 0 ? 0 : end + 1;
}

/** The blocks whose lines are not entries. A mark that is never closed opens none. */
const BLOCKS: readonly (readonly [string, string])[] = [
	["%%", "%%"],
	["<!--", "-->"],
	["```", "```"],
	["~~~", "~~~"],
];

/** The word of each line, empty for those of the frontmatter and of blocks. */
function lineWords(lines: readonly string[]): string[] {
	const words = lines.map(() => "");
	for (let index = bodyStart(lines); index < lines.length; index++) {
		const text = (lines[index] ?? "").trim();
		const block = BLOCKS.find(([open, close]) => text.startsWith(open) && !text.slice(open.length).includes(close));
		if (block) {
			const end = lines.findIndex((line, at) => at > index && line.includes(block[1]));
			if (end > index) {
				index = end;
				continue;
			}
		}
		words[index] = lineWord(text);
	}
	return words;
}

export function dictionaryWords(content: string): string[] {
	return lineWords(content.split(/\r?\n/)).filter(Boolean);
}

/** The note with the words it lacked added at its end; the existing lines are left as they are. */
export function appendWords(content: string, words: readonly string[]): string {
	const known = new Set(dictionaryWords(content).map(wordKey));
	const eol = content.includes("\r\n") ? "\r\n" : "\n";
	let next = content;
	for (const word of words) {
		const entry = word.trim().normalize("NFC");
		if (!isEntry(entry) || known.has(wordKey(entry))) continue;
		known.add(wordKey(entry));
		if (next !== "" && !next.endsWith("\n")) next += eol;
		next += `- ${entry}${eol}`;
	}
	return next;
}

/** The note without the lines of this word; every other line is left as it is. */
export function removeWords(content: string, word: string): string {
	// Each line keeps its ending. No lookbehind: iOS before 16.4 cannot read one.
	const lines = content.match(/[^\n]*\n|[^\n]+$/g) ?? [];
	const words = lineWords(lines);
	const key = wordKey(word.trim());
	return lines.filter((_line, index) => words[index] === "" || wordKey(words[index] ?? "") !== key).join("");
}
