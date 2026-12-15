import { describe, expect, it } from "vitest";
import { codePointToUtf16, nfcRangeMapper, truncateText, wellFormed } from "../src/offsets";

describe("codePointToUtf16", () => {
	it("is the identity without astral characters", () => {
		expect(codePointToUtf16("Bonjour é", 5)).toBe(5);
	});

	it("counts an emoji as one code point and two UTF-16 units", () => {
		const text = "😀 mare";
		expect(codePointToUtf16(text, 0)).toBe(0);
		expect(codePointToUtf16(text, 2)).toBe(3);
		expect(text.slice(codePointToUtf16(text, 2), codePointToUtf16(text, 6))).toBe("mare");
	});

	it("clamps to the end of the text", () => {
		expect(codePointToUtf16("a😀", 99)).toBe(3);
	});
});

describe("nfcRangeMapper", () => {
	// Decomposed text is written with explicit escapes so the form cannot be lost to an editor.
	const DECOMPOSED = "e\u0301te\u0301";

	it("is the identity when the paragraph is already NFC", () => {
		const paragraph = "\u00e9t\u00e9 mare";
		expect(paragraph).toBe(paragraph.normalize("NFC"));
		expect(nfcRangeMapper(paragraph)(4, 8)).toEqual([4, 8]);
	});

	it("maps a range back onto a decomposed paragraph", () => {
		const paragraph = `${DECOMPOSED} mare`;
		expect(paragraph).not.toBe(paragraph.normalize("NFC"));
		const start = paragraph.normalize("NFC").indexOf("mare");
		const range = nfcRangeMapper(paragraph)(start, start + 4);
		expect(range).not.toBeNull();
		expect(paragraph.slice(range![0], range![1])).toBe("mare");
	});

	it("covers the whole decomposed cluster of an accented word", () => {
		const paragraph = `Un ${DECOMPOSED} chaud`;
		const start = paragraph.normalize("NFC").indexOf("\u00e9t\u00e9");
		const range = nfcRangeMapper(paragraph)(start, start + 3);
		expect(paragraph.slice(range![0], range![1])).toBe(DECOMPOSED);
	});

	it("handles an empty range", () => {
		const paragraph = "e\u0301a";
		expect(nfcRangeMapper(paragraph)(1, 1)).toEqual([2, 2]);
	});

	it("returns no range when clusters do not recompose into the normalized text", () => {
		const jamo = "\u1100\u1161"; // Hangul jamo that compose into one syllable across clusters
		expect(jamo).not.toBe(jamo.normalize("NFC"));
		expect(nfcRangeMapper(jamo)(0, 1)).toBeNull();
	});

	it("maps many ranges of the same paragraph from one mapper", () => {
		const paragraph = `${DECOMPOSED} ${DECOMPOSED}`;
		const map = nfcRangeMapper(paragraph);
		const second = paragraph.normalize("NFC").lastIndexOf("\u00e9t\u00e9");
		const [from, to] = map(second, second + 3)!;
		expect(paragraph.slice(from, to)).toBe(DECOMPOSED);
		expect(from).toBeGreaterThan(0);
	});
});

describe("truncateText", () => {
	it("leaves a short text alone", () => {
		expect(truncateText("abc", 10)).toBe("abc");
	});

	it("cuts at the limit", () => {
		expect(truncateText("abcdef", 3)).toBe("abc");
	});

	it("never leaves half of a surrogate pair at the end", () => {
		const text = "ab😀cd";
		expect(truncateText(text, 3)).toBe("ab");
		expect(() => encodeURIComponent(truncateText(text, 3))).not.toThrow();
		expect(truncateText(text, 4)).toBe("ab😀");
	});
});

describe("wellFormed", () => {
	it("keeps valid text, emoji included, untouched", () => {
		expect(wellFormed("Voilà 😀 !")).toBe("Voilà 😀 !");
	});

	it("replaces a lone surrogate one for one and makes the text encodable", () => {
		const broken = "a\ud83db\udc00c";
		const fixed = wellFormed(broken);
		expect(fixed).toHaveLength(broken.length);
		expect(fixed).toBe("a\ufffdb\ufffdc");
		expect(() => encodeURIComponent(fixed)).not.toThrow();
	});

	it("keeps a valid pair and replaces the lone surrogate that follows it", () => {
		expect(wellFormed("😀\ud83d")).toBe("😀\ufffd");
		expect(wellFormed("\udc00😀")).toBe("\ufffd😀");
	});
});
