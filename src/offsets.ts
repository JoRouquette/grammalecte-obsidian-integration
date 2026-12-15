/**
 * Conversions between the offsets Grammalecte reports and the UTF-16 offsets
 * the editor uses.
 */

const ASTRAL = /[\uD800-\uDBFF]/;

/**
 * Converts an offset counted in Unicode code points (what Python reports) into
 * a UTF-16 code unit offset within the same text.
 */
export function codePointToUtf16(text: string, codePointOffset: number): number {
	if (!ASTRAL.test(text)) return codePointOffset;
	let index = 0;
	for (let seen = 0; seen < codePointOffset && index < text.length; seen++) {
		const code = text.charCodeAt(index);
		const next = text.charCodeAt(index + 1);
		index += code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff ? 2 : 1;
	}
	return index;
}

/**
 * Builds a mapper from ranges found in `paragraph.normalize("NFC")` back onto
 * `paragraph` itself, as the engine only ever sees the normalized text.
 *
 * The paragraph is cut into clusters (a base character and its combining
 * marks), which normalize independently of each other. The tables are built
 * once, so mapping many ranges of the same paragraph stays cheap. When the
 * clusters do not recompose into the normalized paragraph (some Hangul jamo
 * sequences), no safe mapping exists and the mapper returns `null` so callers
 * drop the range instead of guessing.
 */
export function nfcRangeMapper(paragraph: string): (start: number, end: number) => [number, number] | null {
	const normalized = paragraph.normalize("NFC");
	if (normalized === paragraph) return (start, end) => [start, end];

	const clusters = paragraph.match(/[^\p{M}]\p{M}*|\p{M}+/gu) ?? [];
	const origStarts: number[] = [];
	const origEnds: number[] = [];
	let rebuilt = "";
	let origin = 0;
	for (const cluster of clusters) {
		const composed = cluster.normalize("NFC");
		for (let i = 0; i < composed.length; i++) {
			origStarts.push(origin);
			origEnds.push(origin + cluster.length);
		}
		rebuilt += composed;
		origin += cluster.length;
	}
	if (rebuilt !== normalized) return () => null;

	return (start, end) => {
		const from = origStarts[start] ?? paragraph.length;
		const to = end > start ? (origEnds[end - 1] ?? paragraph.length) : (origStarts[end] ?? paragraph.length);
		return [from, Math.max(from, to)];
	};
}
