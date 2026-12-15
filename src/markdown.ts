/**
 * Blank out Markdown syntax that Grammalecte would otherwise flag, replacing it
 * with spaces so every offset in the masked text still matches the original.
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

const FRONTMATTER = /^---\n[\s\S]*?\n---\n/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/;

/**
 * Blank fenced code blocks, fences included. A block ends at a closing fence
 * of the same character and at least the same length, or at the end of the
 * document when it is never closed.
 */
function blankFencedCode(text: string): string {
	const lines = text.split("\n");
	let fence: { char: string; length: number } | null = null;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		if (fence) {
			const closing = new RegExp(`^ {0,3}${fence.char === "`" ? "`" : "~"}{${fence.length},}[ \\t\\r]*$`);
			if (closing.test(line)) fence = null;
			lines[i] = blank(line);
			continue;
		}
		const open = FENCE_OPEN.exec(line);
		const marker = open?.[1];
		// A backtick fence cannot carry a backtick in its info string.
		if (open && marker && !(marker.startsWith("`") && (open[2] ?? "").includes("`"))) {
			fence = { char: marker.charAt(0), length: marker.length };
			lines[i] = blank(line);
		}
	}
	return lines.join("\n");
}

const BLANKED: RegExp[] = [
	/`[^`\n]+`/g, // inline code
	/\$\$[\s\S]*?\$\$/g, // block math
	/\$[^$\n]+\$/g, // inline math
	/<[^>\n]+>/g, // HTML tags and autolinks
	/^\s{0,3}(#{1,6}|>+|[-*+]|\d+[.)])\s+(\[[ x]\]\s+)?/gm, // heading, quote, list and task markers
	/(^|\s)(#[\p{L}\d/_-]+|\^[\w-]+)/gu, // tags and block ids
	/^\s*\|[\s:|-]*\|\s*$/gm, // table delimiter rows
	/\|/g, // remaining table pipes
	/~~|\*\*|__|==|\*|_/g, // emphasis markers
];

export function maskMarkdown(text: string): string {
	let masked = text.replace(FRONTMATTER, blank);
	masked = blankFencedCode(masked);
	// Links: keep the human-readable part exactly where it sits, blank the target.
	masked = masked.replace(
		/(!?)\[\[([^\]|\n]*)(?:\|([^\]\n]*))?\]\]/g,
		(m, embed: string, target: string, alias?: string) =>
			alias === undefined
				? keepRange(m, embed.length + 2, target.length)
				: keepRange(m, embed.length + 2 + target.length + 1, alias.length),
	);
	masked = masked.replace(/(!?)\[([^\]\n]*)\]\([^)\n]*\)/g, (m, embed: string, label: string) =>
		keepRange(m, embed.length + 1, label.length),
	);
	for (const pattern of BLANKED) {
		masked = masked.replace(pattern, (m) => blank(m));
	}
	return masked;
}
