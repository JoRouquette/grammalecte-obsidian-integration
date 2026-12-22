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

export interface MarkdownMaskOptions {
	/**
	 * Keep the name of a plain wikilink in the text Grammalecte reads, so the sentence around it
	 * stays whole. The name is moved to the start of the link and the rest is blanked, which
	 * keeps every offset after the link. Whatever overlaps the link is never reported.
	 */
	linkNames?: boolean;
}

/** What Obsidian shows for a wikilink target: the note name, or the heading or block for a same-note link. */
function shownLinkName(target: string): string {
	return (target.replace(/^[#^]+/, "").split(/[#^]/)[0] ?? "").trim();
}

export function maskMarkdown(text: string, options: MarkdownMaskOptions = {}): string {
	let masked = text.replace(FRONTMATTER, blank);
	masked = blankFencedCode(masked);
	masked = blankIndentedCode(masked);
	// Wikilinks. A target is never checked: a suggestion accepted on it would
	// rewrite the link and point it at a note that does not exist. Only a
	// written alias or caption is kept, exactly where it sits.
	masked = masked.replace(
		/(!?)\[\[([^\]|\n]*)(?:\|([^\]\n]*))?\]\]/g,
		(m, embed: string, target: string, alias?: string) => {
			if (alias !== undefined) return keepRange(m, embed.length + 2 + target.length + 1, alias.length);
			const name = embed === "" && options.linkNames ? shownLinkName(target) : "";
			return name === "" ? blank(m) : name + " ".repeat(m.length - name.length);
		},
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

/**
 * Characters that only the International Phonetic Alphabet uses in running text: the IPA
 * extensions, the modifier letters (stress, length), the phonetic extensions, and the eng,
 * theta and eth. Letters that French also uses (e, a, o, the oe ligature) are not in the set.
 */
const IPA_CHARACTER = "[\\u0250-\\u02FF\\u1D00-\\u1DBF\\u014B]";

/**
 * A transcription: text between slashes or between square brackets that holds at least one
 * IPA character, such as /likɔtʃe/ or [ʃa]. Text without such a character is not matched, so
 * an ordinary "et/ou" or "[note]" is still checked. The length is bounded on each side.
 */
export const PHONETIC_PATTERN = new RegExp(
	`/[^/\\n]{0,80}?${IPA_CHARACTER}[^/\\n]{0,80}/|\\[[^\\]\\n]{0,80}?${IPA_CHARACTER}[^\\]\\n]{0,80}\\]`,
	"gu",
);

/** Longest pattern and highest number of patterns taken into account, so a damaged file cannot stall a check. */
export const MAX_PATTERN_LENGTH = 300;
export const MAX_PATTERNS = 100;

/** Compiles a user pattern (JavaScript syntax, matched per line), or returns null when it is not usable. */
export function compilePattern(source: string): RegExp | null {
	if (source === "" || source.length > MAX_PATTERN_LENGTH) return null;
	try {
		return new RegExp(source, "gmu");
	} catch {
		return null;
	}
}

export function isValidPattern(source: string): boolean {
	return compilePattern(source) !== null;
}

export function compilePatterns(sources: readonly string[]): RegExp[] {
	const patterns: RegExp[] = [];
	for (const source of sources.slice(0, MAX_PATTERNS)) {
		const pattern = compilePattern(source);
		if (pattern) patterns.push(pattern);
	}
	return patterns;
}

/** Blanks in `masked` every range that `pattern` (global) matches in `original`. Offsets do not move. */
export function blankMatches(masked: string, original: string, pattern: RegExp): string {
	const parts: string[] = [];
	let cursor = 0;
	for (const match of original.matchAll(pattern)) {
		if (match[0].length === 0) continue;
		const start = match.index;
		if (start < cursor) continue;
		parts.push(masked.slice(cursor, start), blank(match[0]));
		cursor = start + match[0].length;
	}
	if (cursor === 0) return masked;
	parts.push(masked.slice(cursor));
	return parts.join("");
}

/**
 * Blanks in `masked` every Templater tag found in `original`: from `<%` to the next `%>`, on one
 * line or on several. The variants `<%*`, `<%-`, `<%_`, `-%>` and `_%>` all start with `<%` and end
 * with `%>`. A `<%` with no closing `%>` is left alone, so a stray `<%` cannot blank the rest of
 * the note. The scan is linear: once no `%>` is left, no later `<%` can be closed either.
 * Offsets do not move.
 *
 * `quoted` is `original` with the code blanked (same length): a `<%` that is blank there is only
 * quoted in code and opens nothing. The tag still ends at the first `%>` of `original`, as in
 * Templater, whatever the code around it.
 */
export function blankTemplater(masked: string, original: string, quoted: string = original): string {
	const parts: string[] = [];
	let cursor = 0;
	let from = 0;
	for (;;) {
		const start = original.indexOf("<%", from);
		if (start === -1) break;
		if (quoted.charAt(start) !== "<") {
			from = start + 2;
			continue;
		}
		const close = original.indexOf("%>", start + 2);
		if (close === -1) break;
		const end = close + 2;
		parts.push(masked.slice(cursor, start), blank(original.slice(start, end)));
		cursor = end;
		from = end;
	}
	if (cursor === 0) return masked;
	parts.push(masked.slice(cursor));
	return parts.join("");
}

/** The comment marks: Obsidian `%% ... %%` and HTML `<!-- ... -->`. */
const COMMENT_MARKS: readonly (readonly [string, string])[] = [
	["%%", "%%"],
	["<!--", "-->"],
];

/**
 * Blanks in `masked` every comment of `original`, on one line or on several, marks included.
 * One pass: the nearest opening mark wins, so a `%%` inside an HTML comment, or a `<!--` inside
 * an Obsidian comment, is not paired on its own. A mark with no closing mark after it is left
 * alone, and its kind is dropped from then on: no later mark of that kind can be closed either,
 * so the scan stays linear. Offsets do not move.
 *
 * `original` should come with code, maths and frontmatter already blanked (see `maskText`), so a
 * `%%` inside a code block is not taken for a comment mark.
 */
function blankComments(masked: string, original: string): string {
	const parts: string[] = [];
	const next: number[] = COMMENT_MARKS.map(() => -2);
	const alive: boolean[] = COMMENT_MARKS.map(() => true);
	let cursor = 0;
	let from = 0;
	for (;;) {
		let kind = -1;
		let start = -1;
		for (let k = 0; k < COMMENT_MARKS.length; k++) {
			if (!alive[k]) continue;
			const mark = COMMENT_MARKS[k];
			if (mark === undefined) continue;
			if ((next[k] ?? -2) < from) next[k] = original.indexOf(mark[0], from);
			const position = next[k] ?? -1;
			if (position === -1) {
				alive[k] = false;
				continue;
			}
			if (start === -1 || position < start) {
				start = position;
				kind = k;
			}
		}
		if (kind === -1) break;
		const [open, close] = COMMENT_MARKS[kind] ?? ["", ""];
		const closing = original.indexOf(close, start + open.length);
		if (closing === -1) {
			alive[kind] = false;
			continue;
		}
		const end = closing + close.length;
		parts.push(masked.slice(cursor, start), blank(original.slice(start, end)));
		cursor = end;
		from = end;
	}
	if (cursor === 0) return masked;
	parts.push(masked.slice(cursor));
	return parts.join("");
}

/**
 * `text` with fenced code and inline code blanked: where a `<%` is only quoted, not a Templater tag.
 * The frontmatter, the maths and the indented code stay as they are: a tag may stand in the
 * frontmatter, hold a `$`, or span indented lines.
 */
function withoutCodeSpans(text: string): string {
	return blankFencedCode(text).replace(/`[^`\n]+`/g, blank);
}

/** `text` with the frontmatter, fenced and indented code, inline code and maths blanked: where a comment mark means nothing. */
function withoutCode(text: string): string {
	const scan = blankIndentedCode(blankFencedCode(text.replace(FRONTMATTER, blank)));
	return scan.replace(/`[^`\n]+`/g, blank).replace(/\$\$[\s\S]*?\$\$/g, blank).replace(/\$[^$\n]+\$/g, blank);
}

/**
 * A Dataview inline field: `key:: value` at the start of a line (after an optional list marker),
 * or `[key:: value]` and `(key:: value)`. A key is letters, digits, `_`, `-`, `/` and spaces, at
 * most 60 characters, and the `::` must be followed by a space or a tab, so `std::vector` or a
 * key in the middle of a line is never matched. Group 1 is the text before the key on a line,
 * group 2 the key and `::` of that form, group 3 the key and `::` of a bracket form (its opening
 * bracket is part of the match).
 */
const INLINE_FIELD_PATTERN =
	/^([ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?)([\p{L}\p{N}_][\p{L}\p{N}_ /-]{0,59}::)(?=[ \t])|([[(][\p{L}\p{N}_][\p{L}\p{N}_ /-]{0,59}::)(?=[ \t])/gmu;

/** Blanks the key and the `::` of every Dataview inline field of `original` in `masked`. Offsets do not move. */
function blankInlineFields(masked: string, original: string): string {
	const parts: string[] = [];
	let cursor = 0;
	for (const match of original.matchAll(INLINE_FIELD_PATTERN)) {
		const key = match[2] ?? match[3] ?? "";
		const start = match.index + (match[2] === undefined ? 0 : (match[1] ?? "").length);
		if (key === "" || start < cursor) continue;
		parts.push(masked.slice(cursor, start), blank(key));
		cursor = start + key.length;
	}
	if (cursor === 0) return masked;
	parts.push(masked.slice(cursor));
	return parts.join("");
}

/**
 * A bare URL: `http://` or `https://` up to the next space, angle bracket or square bracket,
 * without the punctuation that ends a sentence, a closing quote, or a trailing emphasis marker.
 * A closing parenthesis is left out too, so a wiki address that ends with one keeps it visible.
 */
const BARE_URL_PATTERN = /https?:\/\/[^\s<>[\]]*[^\s<>[\].,;:!?'"*_)»”’…]/gi;

export interface MaskOptions {
	markdown: boolean;
	phonetics: boolean;
	/** Skip Templater tags. Independent of `markdown`, like `phonetics`. */
	templater?: boolean;
	/** Skip Obsidian comments (`%% %%`) and HTML comments, on one line or several. Independent of `markdown`. */
	comments?: boolean;
	/** Skip the key and the `::` of Dataview inline fields. Independent of `markdown`. */
	inlineFields?: boolean;
	/** Skip bare `http://` and `https://` URLs. Independent of `markdown`. */
	urls?: boolean;
	patterns: readonly RegExp[];
	/** Let Grammalecte read the name of a wikilink in its sentence (see `MarkdownMaskOptions`). */
	linkNames?: boolean;
}

/**
 * The text Grammalecte is given: Markdown syntax, Templater tags, comments, Dataview field keys,
 * bare URLs, transcriptions and user patterns replaced by spaces.
 */
export function maskText(text: string, options: MaskOptions): string {
	let masked = options.markdown ? maskMarkdown(text, { linkNames: options.linkNames === true }) : text;
	// With Markdown masking on, code is not read: a `<%` quoted there is no tag. With it off, code is checked like prose, so a tag stays a tag everywhere (a template file is run as a whole).
	if (options.templater) masked = blankTemplater(masked, text, options.markdown ? withoutCodeSpans(text) : text);
	if (options.comments) {
		masked = blankComments(masked, withoutCode(text));
	}
	if (options.inlineFields) masked = blankInlineFields(masked, text);
	if (options.urls) masked = blankMatches(masked, text, BARE_URL_PATTERN);
	if (options.phonetics) masked = blankMatches(masked, text, PHONETIC_PATTERN);
	for (const pattern of options.patterns) masked = blankMatches(masked, text, pattern);
	return masked;
}
