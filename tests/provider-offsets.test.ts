import { beforeEach, describe, expect, it, vi } from "vitest";

const requestUrl = vi.fn<(...args: unknown[]) => Promise<unknown>>();
vi.mock("obsidian", () => ({ requestUrl: (...args: unknown[]): Promise<unknown> => requestUrl(...args) }));

const engineCheck = vi.fn<(...args: unknown[]) => Promise<unknown>>();
vi.mock("../src/engine/runner", () => ({
	EngineRunner: class {
		version = "test";
		load = vi.fn().mockResolvedValue(undefined);
		unload = vi.fn();
		suggest = vi.fn().mockResolvedValue([]);
		check = (...args: unknown[]): Promise<unknown> => engineCheck(...args);
	},
}));
vi.mock("../src/engine/installer", () => ({
	isEngineInstalled: vi.fn().mockResolvedValue(true),
	enginePath: (_plugin: unknown, file: string) => file,
}));

vi.stubGlobal("window", globalThis);

import { JsProvider } from "../src/providers/js";
import { ServerProvider } from "../src/providers/server";

const options = { grammar: true, spelling: true, gcOptions: {} };

function spelling(nStart: number, nEnd: number, sValue: string) {
	return { nStart, nEnd, sValue, sType: "WORD" };
}

describe("ServerProvider offsets", () => {
	beforeEach(() => requestUrl.mockReset());

	it("converts code point offsets to UTF-16 after an emoji", async () => {
		const text = "😀 Une mare.";
		requestUrl.mockResolvedValue({
			status: 200,
			json: { data: [{ iParagraph: 1, lGrammarErrors: [], lSpellingErrors: [spelling(6, 10, "mare")] }] },
		});
		const provider = new ServerProvider("http://127.0.0.1:47480", "local");
		const issues = await provider.check(text, options);
		expect(issues).toHaveLength(1);
		expect(text.slice(issues[0]!.from, issues[0]!.to)).toBe("mare");
	});

	it("keeps offsets unchanged when the text has no astral character", async () => {
		const text = "Ligne.\nUne mare.";
		requestUrl.mockResolvedValue({
			status: 200,
			json: { data: [{ iParagraph: 2, lSpellingErrors: [spelling(4, 8, "mare")] }] },
		});
		const provider = new ServerProvider("http://127.0.0.1:47480", "local");
		const issues = await provider.check(text, options);
		expect(text.slice(issues[0]!.from, issues[0]!.to)).toBe("mare");
	});
});

describe("JsProvider offsets", () => {
	beforeEach(() => engineCheck.mockReset());

	function provider(): JsProvider {
		const adapter = { read: vi.fn().mockResolvedValue("") };
		return new JsProvider({ app: { vault: { adapter } } } as never);
	}

	it("maps engine offsets back onto a decomposed (NFD) paragraph", async () => {
		const text = "Premier.\ne\u0301te\u0301 mare."; // second paragraph is NFD
		const second = text.indexOf("\n") + 1;
		const normalized = text.slice(second).normalize("NFC");
		const start = normalized.indexOf("mare");
		engineCheck.mockResolvedValue([
			{ offset: second, grammar: [], spelling: [spelling(start, start + 4, "mare")] },
		]);
		const issues = await provider().check(text, options);
		expect(issues).toHaveLength(1);
		expect(text.slice(issues[0]!.from, issues[0]!.to)).toBe("mare");
		expect(issues[0]!.word).toBe("mare");
	});

	it("drops an error whose range cannot be mapped back safely", async () => {
		const text = "\u1100\u1161 mare"; // jamo compose across clusters: no safe mapping
		engineCheck.mockResolvedValue([{ offset: 0, grammar: [], spelling: [spelling(0, 1, "x")] }]);
		expect(await provider().check(text, options)).toEqual([]);
	});

	it("keeps the original decomposed word for the apply guard", async () => {
		const text = "e\u0301te\u0301 mare";
		const normalized = text.normalize("NFC");
		engineCheck.mockResolvedValue([
			{ offset: 0, grammar: [], spelling: [spelling(0, 3, normalized.slice(0, 3))] },
		]);
		const [issue] = await provider().check(text, options);
		expect(text.slice(issue!.from, issue!.to)).toBe(issue!.word);
	});
});
