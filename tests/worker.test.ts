import { beforeEach, describe, expect, it } from "vitest";
import { ENGINE_GLUE, ENGINE_WORKER } from "../src/engine/glue";
import { FAKE_DATA, fakeEngineSource, type FakeEngineOptions } from "./fixtures/fake-engine";

interface WorkerReply {
	id: number;
	ok: boolean;
	result?: unknown;
	error?: string;
}

interface FakeState {
	calls: unknown[][];
	loaded: Record<string, string>;
	dictionary: string | null;
}

interface FakeSelf {
	onmessage: ((event: { data: unknown }) => void) | null;
	postMessage(message: WorkerReply): void;
	__fake?: FakeState;
}

interface ParagraphResult {
	offset: number;
	grammar: { nStart: number; nEnd: number; sRuleId: string }[];
	spelling: { nStart: number; nEnd: number; sValue: string }[];
}

const checkOptions = { grammar: true, spelling: true, gcOptions: {} };

/** Evaluates the worker bootstrap against a fake `self` and returns a driver. */
function startWorker() {
	const replies: WorkerReply[] = [];
	const self: FakeSelf = {
		onmessage: null,
		postMessage: (message) => replies.push(message),
	};
	new Function("self", ENGINE_WORKER)(self);
	expect(self.onmessage).toBeTypeOf("function");
	let nextId = 1;
	return {
		self,
		replies,
		send(message: Record<string, unknown>): WorkerReply {
			const before = replies.length;
			self.onmessage!({ data: { id: nextId++, ...message } });
			expect(replies).toHaveLength(before + 1);
			return replies.at(-1)!;
		},
		load(options?: FakeEngineOptions): WorkerReply {
			return this.send({
				action: "load",
				sources: [fakeEngineSource(options), "/* second source */", ENGINE_GLUE],
				data: { ...FAKE_DATA },
			});
		},
		check(text: string, options = checkOptions): ParagraphResult[] {
			const reply = this.send({ action: "check", text, options });
			expect(reply.error).toBeUndefined();
			expect(reply.ok).toBe(true);
			return reply.result as ParagraphResult[];
		},
		calls(name: string): unknown[][] {
			return self.__fake!.calls.filter((call) => call[0] === name);
		},
	};
}

describe("engine worker protocol", () => {
	let worker: ReturnType<typeof startWorker>;

	beforeEach(() => {
		worker = startWorker();
	});

	describe("load", () => {
		it("answers with the engine version and echoes the request id", () => {
			const reply = worker.load();
			expect(reply).toEqual({ id: 1, ok: true, result: "fake-1.0" });
		});

		it("hands the data files to the engine, then reads them by file name", () => {
			worker.load();
			expect(worker.self.__fake?.loaded).toEqual({ conj: "CONJ", phonet: "PHONET", mfsp: "MFSP" });
			expect(worker.self.__fake?.dictionary).toBe("DICTIONARY");
			expect(worker.calls("load")).toEqual([["load", "JavaScript", "aHSL", ""]]);
		});

		it("reports an engine without a spell checker", () => {
			const reply = worker.load({ noSpellChecker: true });
			expect(reply.ok).toBe(false);
			expect(reply.error).toContain("no spell checker is available");
		});

		it("reports an error thrown while evaluating the sources", () => {
			const reply = worker.load({ throwOnEvaluate: true });
			expect(reply).toMatchObject({ ok: false, error: "syntax broke in engine source" });
		});
	});

	describe("check", () => {
		beforeEach(() => {
			expect(worker.load().ok).toBe(true);
		});

		it("splits on line breaks and accumulates offsets, skipping blank paragraphs", () => {
			const text = "Bonjour.\n\n   \nJ'en aie mare de luii.\nmare";
			const results = worker.check(text);
			expect(results).toHaveLength(2);
			const [first, second] = results as [ParagraphResult, ParagraphResult];

			expect(first.offset).toBe(text.indexOf("J'en"));
			expect(text.slice(first.offset + first.grammar[0]!.nStart, first.offset + first.grammar[0]!.nEnd)).toBe("mare");
			expect(first.spelling).toHaveLength(1);
			expect(text.slice(first.offset + first.spelling[0]!.nStart, first.offset + first.spelling[0]!.nEnd)).toBe("luii");

			expect(second.offset).toBe(text.lastIndexOf("mare"));
			expect(second.grammar[0]).toMatchObject({ nStart: 0, nEnd: 4 });
			expect(second.spelling).toEqual([]);
		});

		it("counts precomposed accents as one character each", () => {
			const text = "Un été chaud.\nIl a mare.";
			const [result] = worker.check(text);
			expect(result?.offset).toBe(text.indexOf("Il a"));
			const error = result!.grammar[0]!;
			expect(text.slice(result!.offset + error.nStart, result!.offset + error.nEnd)).toBe("mare");
		});

		it("returns nothing for a text without errors", () => {
			expect(worker.check("Bonjour.\nAu revoir.")).toEqual([]);
			expect(worker.check("")).toEqual([]);
		});

		it("skips the checks that are turned off", () => {
			const text = "mare luii";
			const grammarOnly = worker.check(text, { ...checkOptions, spelling: false });
			expect(grammarOnly[0]?.grammar).toHaveLength(1);
			expect(grammarOnly[0]?.spelling).toEqual([]);
			expect(worker.calls("spelling")).toEqual([]);

			const spellingOnly = worker.check(text, { ...checkOptions, grammar: false });
			expect(spellingOnly[0]?.spelling).toHaveLength(1);
			expect(spellingOnly[0]?.grammar).toEqual([]);
			expect(worker.calls("grammar")).toHaveLength(1);
		});

		it("applies rule options only when they change", () => {
			worker.check("mare", checkOptions);
			expect(worker.calls("setOptions")).toEqual([]);

			const withOption = { ...checkOptions, gcOptions: { apos: false } };
			worker.check("mare", withOption);
			worker.check("mare", withOption);
			expect(worker.calls("setOptions")).toEqual([["setOptions", { apos: false }]]);
			expect(worker.calls("resetOptions")).toHaveLength(2);

			worker.check("mare", checkOptions);
			expect(worker.calls("resetOptions")).toHaveLength(3);
			expect(worker.calls("setOptions")).toHaveLength(1);
		});
	});

	describe("suggest", () => {
		it("flattens the suggestion groups", () => {
			worker.load();
			const reply = worker.send({ action: "suggest", word: "mott" });
			expect(reply).toMatchObject({ ok: true, result: ["mot", "mots", "moi"] });
			expect(worker.calls("suggest")).toEqual([["suggest", "mott"]]);
		});
	});

	describe("errors", () => {
		it("rejects an unknown action", () => {
			worker.load();
			const reply = worker.send({ action: "explode" });
			expect(reply).toMatchObject({ ok: false, error: "Unknown action: explode" });
		});

		it("rejects an unknown action even before load", () => {
			expect(worker.send({ action: "explode" })).toMatchObject({ ok: false, error: "Unknown action: explode" });
		});

		it("reports check and suggest before load instead of crashing", () => {
			const check = worker.send({ action: "check", text: "mare", options: checkOptions });
			expect(check.ok).toBe(false);
			expect(check.error).toMatch(/null/);
			const suggest = worker.send({ action: "suggest", word: "mott" });
			expect(suggest.ok).toBe(false);
			expect(suggest.error).toMatch(/null/);
		});

		it("keeps answering after an error", () => {
			worker.send({ action: "explode" });
			expect(worker.load().ok).toBe(true);
			expect(worker.check("mare")).toHaveLength(1);
		});
	});
});
