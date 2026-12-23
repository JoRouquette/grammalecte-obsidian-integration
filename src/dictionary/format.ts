/**
 * How words are compared, and how the dictionary note of earlier versions is read: one entry per line,
 * plain or as a list item. What follows a bar is not part of the word. Frontmatter, headings and
 * comments are not entries.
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
