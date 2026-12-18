import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requestUrl = vi.hoisted(() => vi.fn());
vi.mock("obsidian", () => ({ requestUrl }));

import { ServerProvider } from "../src/providers/server";

const options = { grammar: true, spelling: true, gcOptions: {} };

function reply(json: unknown, status = 200): void {
	requestUrl.mockResolvedValue({ status, json });
}

function provider(): ServerProvider {
	return new ServerProvider("https://srv", "local");
}

const grammarError = { nStart: 0, nEnd: 3, sLineId: "1", sRuleId: "r", sType: "t", sMessage: "m", aSuggestions: ["a"] };

beforeEach(() => {
	requestUrl.mockReset();
	// The source uses `window` timers; in Node `window` is the global object.
	vi.stubGlobal("window", globalThis);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("ServerProvider response validation", () => {
	it("accepts a well-formed response", async () => {
		reply({ version: "2", data: [{ iParagraph: 2, lGrammarErrors: [grammarError], lSpellingErrors: [] }] });
		const issues = await provider().check("ab\nabcd", options);
		expect(issues).toHaveLength(1);
		expect(issues[0]).toMatchObject({ from: 3, to: 6, kind: "grammar" });
	});

	it("rejects a response whose data is not an array", async () => {
		reply({ version: "2", data: { oops: true } });
		await expect(provider().check("abc", options)).rejects.toThrow(/unexpected response/i);
	});

	it("rejects a response without data", async () => {
		reply({ version: "2" });
		await expect(provider().check("abc", options)).rejects.toThrow(/unexpected response/i);
	});

	it.each([0, 3, 1.5, "1", null])("rejects iParagraph %j", async (iParagraph) => {
		reply({ data: [{ iParagraph, lGrammarErrors: [] }] });
		await expect(provider().check("a\nb", options)).rejects.toThrow(/paragraph/i);
	});

	it.each([
		[-1, 2],
		[2, 1],
		[0, 4],
		[0.5, 2],
		[0, "2"],
	])("rejects offsets %j..%j", async (nStart, nEnd) => {
		reply({ data: [{ iParagraph: 1, lGrammarErrors: [{ ...grammarError, nStart, nEnd }] }] });
		await expect(provider().check("abc", options)).rejects.toThrow(/offsets/i);
	});

	it("rejects spelling errors with bad offsets", async () => {
		reply({ data: [{ iParagraph: 1, lSpellingErrors: [{ nStart: 0, nEnd: 9, sValue: "x", sType: "t" }] }] });
		await expect(provider().check("abc", options)).rejects.toThrow(/offsets/i);
	});

	it("rejects suggestions that are not an array of strings", async () => {
		reply({ data: [{ iParagraph: 1, lGrammarErrors: [{ ...grammarError, aSuggestions: [1] }] }] });
		await expect(provider().check("abc", options)).rejects.toThrow(/suggestions/i);
		reply({ data: [{ iParagraph: 1, lGrammarErrors: [{ ...grammarError, aSuggestions: "a" }] }] });
		await expect(provider().check("abc", options)).rejects.toThrow(/suggestions/i);
	});

	it("rejects error lists that are not arrays", async () => {
		reply({ data: [{ iParagraph: 1, lGrammarErrors: "nope" }] });
		await expect(provider().check("abc", options)).rejects.toThrow(/unexpected response/i);
	});

	it("surfaces the error message sent by the server", async () => {
		reply({ error: "boom", data: [] });
		await expect(provider().check("abc", options)).rejects.toThrow("boom");
	});

	it("does not validate error kinds that were switched off", async () => {
		reply({ data: [{ iParagraph: 1, lGrammarErrors: "nope", lSpellingErrors: [] }] });
		await expect(provider().check("abc", { ...options, grammar: false })).resolves.toEqual([]);
	});
});

describe("ServerProvider.version", () => {
	it("returns the version of a healthy server", async () => {
		reply({ version: "2.1", data: [] });
		await expect(provider().version()).resolves.toBe("2.1");
	});

	it("fails when the response carries an error", async () => {
		reply({ error: "broken", version: "2.1", data: [] });
		await expect(provider().version()).rejects.toThrow("broken");
	});

	it.each([[{}], [[]], [null], [{ version: 3, data: [] }], [{ version: "2" }]])(
		"fails on a response of the wrong shape %j",
		async (body) => {
			reply(body);
			await expect(provider().version()).rejects.toThrow(/Grammalecte server/);
		},
	);
});

describe("ServerProvider.suggest", () => {
	it("returns the suggestions", async () => {
		reply({ suggestions: ["mot"] });
		await expect(provider().suggest("mott")).resolves.toEqual(["mot"]);
	});

	it("rejects malformed suggestions", async () => {
		reply({ suggestions: [1] });
		await expect(provider().suggest("mott")).rejects.toThrow(/suggestions/i);
	});
});

describe("ServerProvider timeout", () => {
	it("gives up after 15 seconds with a readable message", async () => {
		vi.useFakeTimers();
		requestUrl.mockReturnValue(new Promise(() => {}));
		const outcome = provider()
			.check("abc", options)
			.then(
				() => "resolved",
				(error: Error) => error.message,
			);
		await vi.advanceTimersByTimeAsync(15_001);
		expect(await outcome).toContain("https://srv did not answer within 15 s.");
	});

	it("does not fire when the server answers in time", async () => {
		vi.useFakeTimers();
		reply({ version: "2", data: [] });
		await expect(provider().check("abc", options)).resolves.toEqual([]);
		expect(vi.getTimerCount()).toBe(0);
	});
});
