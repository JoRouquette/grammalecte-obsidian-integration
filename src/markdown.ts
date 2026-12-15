/**
 * Blank out Markdown syntax that Grammalecte would otherwise flag, replacing it
 * with spaces so every offset in the masked text still matches the original.
 *
 * What is blanked is never checked: link targets, embeds, anchors, code,
 * frontmatter and the like. An issue whose range reaches into blanked text is
 * dropped by the checker, so applying its suggestion does not rewrite that text.
 * That guard is a character-class heuristic: spaces and emphasis markers do not count.
 *
 * Newlines are never blanked: paragraph boundaries must survive masking.
 */

function blank(text: string): string {
	return text.replace(/[^\r\n]/g, " ");
}

/** Blank everything in `match` except `length` characters starting at `start`. */
function keepRange(match: string, start: number, length: number): string {
	return blank(match.slice(0, start)) + match.slice(start, start + length) + blank(match.slice(start + length));
}

const FRONTMATTER = /^---\n[\s\S]*?\n---[ \t]*(?:\n|$)/;
const FENCE_OPEN = /^([ \t]*)(`{3,}|~{3,})([^\n]*)$/;
const LIST_MARKER = /^ {0,3}(?:[-*+]|\d+[.)])[ \t]+/;

/**
 * Blank fenced code blocks, fences included. A block ends at a closing fence
 * of the same character and at least the same length, or at the end of the
 * document when it is never closed. Outside a list, an opening fence is
 * indented by three spaces at most (four make it indented code); inside a list
 * it may be indented further, as in nested items.
 */
function blankFencedCode(text: string): string {
	const lines = text.split("\n");
	let fence: { char: string; length: number; indent: number } | null = null;
	let inList = false;
	let previousBlank = true;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		if (fence) {
			// A closing fence is indented by three spaces at most beyond the opening one.
			const closing = new RegExp(`^([ \\t]*)${fence.char === "`" ? "`" : "~"}{${fence.length},}[ \\t\\r]*$`).exec(line);
			if (closing && (closing[1] ?? "").replace(/\t/g, "    ").length <= fence.indent + 3) {
				fence = null;
				previousBlank = false;
			}
			lines[i] = blank(line);
			continue;
		}
		const open = FENCE_OPEN.exec(line);
		const marker = open?.[2];
		const indent = (open?.[1] ?? "").replace(/\t/g, "    ").length;
		// A backtick fence cannot carry a backtick in its info string.
		if (open && marker && (indent <= 3 || inList) && !(marker.startsWith("`") && (open[3] ?? "").includes("`"))) {
			fence = { char: marker.charAt(0), length: marker.length, indent };
			lines[i] = blank(line);
			continue;
		}
		if (line.trim() === "") {
			previousBlank = true;
			continue;
		}
		// Same rule as for indented code: a lazy continuation line stays in the item.
		if (LIST_MARKER.test(line)) inList = true;
		else if (!/^[ \t]/.test(line)) inList = inList && !previousBlank;
		previousBlank = false;
	}
	return lines.join("\n");
}

/**
 * Blank indented code blocks: lines indented by four spaces or a tab that follow
 * a blank line (or the start of the document) and do not belong to a list item.
 */
function blankIndentedCode(text: string): string {
	const lines = text.split("\n");
	let inList = false;
	let previousBlank = true;
	let inCode = false;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		if (line.trim() === "") {
			previousBlank = true;
			continue;
		}
		const indented = /^(?: {4}|\t)/.test(line);
		if (indented && (inCode || (previousBlank && !inList))) {
			inCode = true;
			previousBlank = false;
			lines[i] = blank(line);
			continue;
		}
		inCode = false;
		// A lazy continuation line (no blank line before it) stays part of the list item.
		if (!indented) {
			if (LIST_MARKER.test(line)) inList = true;
			else if (!/^[ \t]/.test(line)) inList = inList && !previousBlank;
		}
		previousBlank = false;
	}
	return lines.join("\n");
}
const BLANKED: RegExp[] = [
	/`[^`\n]+`/g, // inline code
	/\$\$[\s\S]*?\$\$/g, // block math
	/\$[^$\n]+\$/g, // inline math
	/<[^>\n]+>/g, // HTML tags and autolinks
	/^[ \t]*(?:>[ \t]*)+\[![^\]\n]*\][+-]?/gm, // callout type, including the quote markers, nested ones too
	/\[\^[^\]\n]+\]:?/g, // footnote references and definition labels
	/^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]*\S+(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$/gm, // link reference definitions
	/^[ \t]*(#{1,6}|>+|[-*+]|\d+[.)])[ \t]+(\[[ x]\][ \t]+)?/gm, // heading, quote, list and task markers
	/(^|\s)(#[\p{L}\d/_-]+|\^[\w-]+)/gu, // tags and block ids
	/^\s*\|[\s:|-]*\|\s*$/gm, // table delimiter rows
	/\|/g, // remaining table pipes
	/~~|\*\*|__|==|\*|_/g, // emphasis markers
];

export function maskMarkdown(text: string): string {
	let masked = text.replace(FRONTMATTER, blank);
	masked = blankFencedCode(masked);
	masked = blankIndentedCode(masked);
	// Wikilinks. A target is never checked: a suggestion accepted on it would
	// rewrite the link and point it at a note that does not exist. Only a
	// written alias or caption is kept, exactly where it sits.
	masked = masked.replace(
		/(!?)\[\[([^\]|\n]*)(?:\|([^\]\n]*))?\]\]/g,
		(m, embed: string, target: string, alias?: string) =>
			alias === undefined ? blank(m) : keepRange(m, embed.length + 2 + target.length + 1, alias.length),
	);
	// Links: keep the human-readable part exactly where it sits, blank the target.
	masked = masked.replace(/(!?)\[([^\]\n]*)\]\([^)\n]*\)/g, (m, embed: string, label: string) =>
		keepRange(m, embed.length + 1, label.length),
	);
	for (const pattern of BLANKED) {
		masked = masked.replace(pattern, (m) => blank(m));
	}
	return masked;
}
