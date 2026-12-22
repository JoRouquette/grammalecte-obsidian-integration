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
	const text = line.trim();
	if (text.startsWith("#") || text.startsWith("%%") || text.startsWith("<!--")) return "";
	return (text.replace(/^[-*+](\s+|$)/, "").split("|")[0] ?? "").trim();
}

/** Index of the first line after the frontmatter block, if the note opens with one. */
export function bodyStart(lines: readonly string[]): number {
	if (lines[0]?.trim() !== "---") return 0;
	const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
	return end < 0 ? 0 : end + 1;
}

export function dictionaryWords(content: string): string[] {
	const lines = content.split(/\r?\n/);
	return lines.slice(bodyStart(lines)).map(lineWord).filter(Boolean);
}

/** The note with the words it lacked added at its end; the existing lines are left as they are. */
export function appendWords(content: string, words: readonly string[]): string {
	const known = new Set(dictionaryWords(content).map(wordKey));
	let next = content;
	for (const word of words) {
		const entry = word.trim().normalize("NFC");
		if (lineWord(entry) !== entry || entry === "" || known.has(wordKey(entry))) continue;
		known.add(wordKey(entry));
		if (next !== "" && !next.endsWith("\n")) next += "\n";
		next += `- ${entry}\n`;
	}
	return next;
}
