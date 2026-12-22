import { describe, expect, it, vi } from "vitest";
import {
	SuggestionStore,
	buildEntries,
	categoryOf,
	countByKind,
	excerptOf,
	filterIssues,
	invisibleKind,
	limitEntries,
	showInvisibles,
	spellingWords,
} from "../src/panel/panelLogic";
import type { Issue } from "../src/types";

function issue(from: number, to: number, kind: Issue["kind"] = "grammar"): Issue {
	return { from, to, kind, message: "m", suggestions: [], ruleId: "r", word: "w" };
}

describe("countByKind", () => {
	it("counts every kind and the total", () => {
		const counts = countByKind([issue(0, 1), issue(2, 3, "spelling"), issue(4, 5)]);
		expect(counts).toEqual({ all: 3, grammar: 2, spelling: 1 });
	});

	it("is all zero for no issue", () => {
		expect(countByKind([])).toEqual({ all: 0, grammar: 0, spelling: 0 });
	});
});

describe("filterIssues", () => {
	const issues = [issue(0, 1), issue(2, 3, "spelling")];

	it("keeps everything for all, without sharing the array", () => {
		const out = filterIssues(issues, "all");
		expect(out).toHaveLength(2);
		expect(out).not.toBe(issues);
	});

	it("keeps one kind", () => {
		expect(filterIssues(issues, "spelling").map((i) => i.from)).toEqual([2]);
		expect(filterIssues(issues, "grammar").map((i) => i.from)).toEqual([0]);
	});
});

describe("excerptOf", () => {
	it("returns the line around the match", () => {
		expect(excerptOf("un grand chat noir", 3, 8)).toEqual({ before: "un ", match: "grand", after: " chat noir" });
	});

	it("marks what it cuts with an ellipsis", () => {
		const line = "a".repeat(60) + "ERREUR" + "b".repeat(60);
		const out = excerptOf(line, 60, 66, 10);
		expect(out.before).toBe("…" + "a".repeat(10));
		expect(out.match).toBe("ERREUR");
		expect(out.after).toBe("b".repeat(10) + "…");
	});

	it("clamps offsets that fall outside the line", () => {
		expect(excerptOf("abc", 2, 99)).toEqual({ before: "ab", match: "c", after: "" });
		expect(excerptOf("abc", -5, 1)).toEqual({ before: "", match: "a", after: "bc" });
	});
});

describe("buildEntries", () => {
	const text = "premiere ligne\nseconde ligne fautive\ntroisieme";
	const lineAt = (pos: number) => {
		let from = 0;
		const lines = text.split("\n");
		for (let i = 0; i < lines.length; i++) {
			const lineText = lines[i] ?? "";
			const to = from + lineText.length;
			if (pos <= to) return { number: i + 1, from, text: lineText };
			from = to + 1;
		}
		throw new Error("out of range");
	};

	it("sorts by position and gives each entry its line", () => {
		const second = text.indexOf("fautive");
		const entries = buildEntries([issue(second, second + 7), issue(0, 8, "spelling")], "all", lineAt);
		expect(entries.map((e) => e.line)).toEqual([1, 2]);
		expect(entries[1]?.excerpt.match).toBe("fautive");
	});

	it("applies the filter", () => {
		const entries = buildEntries([issue(0, 8, "spelling"), issue(15, 21)], "grammar", lineAt);
		expect(entries).toHaveLength(1);
		expect(entries[0]?.line).toBe(2);
	});
});

describe("limitEntries", () => {
	const items = [1, 2, 3, 4, 5];

	it("keeps everything under the limit or when asked", () => {
		expect(limitEntries(items, 10, false)).toEqual({ shown: items, hidden: 0 });
		expect(limitEntries(items, 2, true)).toEqual({ shown: items, hidden: 0 });
	});

	it("cuts and counts what is hidden", () => {
		expect(limitEntries(items, 2, false)).toEqual({ shown: [1, 2], hidden: 3 });
	});
});

describe("invisibleKind", () => {
	it("names what shows as nothing", () => {
		expect(invisibleKind("")).toBe("empty");
		expect(invisibleKind("\u00a0")).toBe("nbsp");
		expect(invisibleKind("\u202f")).toBe("nnbsp");
		expect(invisibleKind(" ")).toBe("space");
	});

	it("leaves visible text alone", () => {
		expect(invisibleKind("chat")).toBeNull();
		expect(invisibleKind("l’")).toBeNull();
	});
});

describe("showInvisibles", () => {
	it("marks no-break spaces", () => {
		expect(showInvisibles("a\u00a0b\u202fc")).toBe("a␣b␣c");
	});
});

describe("categoryOf", () => {
	const base = { from: 0, to: 1, message: "m", suggestions: [], ruleId: "r", word: "w" };

	it("gives the family of a grammar issue", () => {
		expect(categoryOf({ ...base, kind: "grammar", category: "conj" })).toBe("conj");
	});

	it("gives nothing without a family, with an empty one, or for a spelling issue", () => {
		expect(categoryOf({ ...base, kind: "grammar" })).toBeUndefined();
		expect(categoryOf({ ...base, kind: "grammar", category: "" })).toBeUndefined();
		expect(categoryOf({ ...base, kind: "spelling", category: "spelling" })).toBeUndefined();
	});
});

describe("spellingWords", () => {
	const spelling = (word: string, suggestions: string[] = []): Issue => ({ ...issue(0, 1, "spelling"), word, suggestions });

	it("lists each spelling word once, normalised, in order", () => {
		const entries = [spelling("chat"), spelling("chien"), spelling("chat"), { ...issue(0, 1), word: "x" }].map((i) => ({ issue: i }));
		expect(spellingWords(entries)).toEqual(["chat", "chien"]);
		expect(spellingWords([{ issue: spelling("e\u0301te\u0301") }])).toEqual(["\u00e9t\u00e9"]);
	});

	it("skips a token too long to be a word", () => {
		expect(spellingWords([{ issue: spelling("x".repeat(41)) }])).toEqual([]);
		expect(spellingWords([{ issue: spelling("x".repeat(40)) }])).toEqual(["x".repeat(40)]);
	});

	it("skips an issue that already carries suggestions", () => {
		expect(spellingWords([{ issue: spelling("chat", ["chats"]) }])).toEqual([]);
	});
});

describe("SuggestionStore", () => {
	const flush = async () => {
		for (let i = 0; i < 10; i++) await Promise.resolve();
	};

	function deferred() {
		let resolve!: (value: string[]) => void;
		let reject!: (reason: unknown) => void;
		const promise = new Promise<string[]>((res, rej) => {
			resolve = res;
			reject = rej;
		});
		return { promise, resolve, reject };
	}

	it("loads a word once, caches the first suggestion and tells the view", async () => {
		const load = vi.fn((word: string) => Promise.resolve([`${word}s`, "autre"]));
		const onChange = vi.fn();
		const store = new SuggestionStore(load, onChange);
		store.request(["chat", "chat"]);
		await flush();
		expect(load).toHaveBeenCalledTimes(1);
		expect(store.first("chat")).toBe("chats");
		expect(onChange).toHaveBeenCalled();
		store.request(["chat"]);
		await flush();
		expect(load).toHaveBeenCalledTimes(1);
	});

	it("runs at most three requests at a time", async () => {
		const jobs = [deferred(), deferred(), deferred(), deferred(), deferred()];
		let next = 0;
		let running = 0;
		let peak = 0;
		const load = vi.fn(() => {
			const job = jobs[next++]!;
			running++;
			peak = Math.max(peak, running);
			return job.promise.finally(() => running--);
		});
		const store = new SuggestionStore(load, () => undefined);
		store.request(["a", "b", "c", "d", "e"]);
		await flush();
		expect(load).toHaveBeenCalledTimes(3);
		jobs[0]!.resolve(["A"]);
		await flush();
		expect(load).toHaveBeenCalledTimes(4);
		jobs[1]!.resolve(["B"]);
		jobs[2]!.resolve(["C"]);
		jobs[3]!.resolve(["D"]);
		jobs[4]!.resolve(["E"]);
		await flush();
		expect(peak).toBeLessThanOrEqual(3);
		expect(store.first("e")).toBe("E");
	});

	it("drops the words that did not start when a newer request comes", async () => {
		const jobs = [deferred(), deferred(), deferred()];
		let next = 0;
		const load = vi.fn((_word: string) => jobs[next++]!.promise);
		const store = new SuggestionStore(load, () => undefined, 1);
		store.request(["a", "b", "c"]);
		store.request(["c"]);
		jobs[0]!.resolve(["A"]);
		await flush();
		jobs[1]!.resolve(["C"]);
		await flush();
		expect(load.mock.calls.map((call) => call[0])).toEqual(["a", "c"]);
		expect(store.first("a")).toBe("A");
		expect(store.first("b")).toBeUndefined();
	});

	it("keeps no button for a failure or an empty list, and does not ask again", async () => {
		const load = vi.fn((word: string) => (word === "bad" ? Promise.reject(new Error("no")) : Promise.resolve([])));
		const store = new SuggestionStore(load, () => undefined);
		store.request(["bad", "none"]);
		await flush();
		expect(store.first("bad")).toBeUndefined();
		expect(store.first("none")).toBeUndefined();
		store.request(["bad", "none"]);
		await flush();
		expect(load).toHaveBeenCalledTimes(2);
	});

	it("forgets everything on clear", async () => {
		const load = vi.fn(() => Promise.resolve(["x"]));
		const store = new SuggestionStore(load, () => undefined);
		store.request(["a"]);
		await flush();
		store.clear();
		expect(store.first("a")).toBeUndefined();
		store.request(["a"]);
		await flush();
		expect(load).toHaveBeenCalledTimes(2);
	});

	it("ignores an answer that comes back after clear", async () => {
		const job = deferred();
		const onChange = vi.fn();
		const store = new SuggestionStore(() => job.promise, onChange);
		store.request(["a"]);
		store.clear();
		job.resolve(["A"]);
		await flush();
		expect(store.first("a")).toBeUndefined();
		expect(onChange).not.toHaveBeenCalled();
	});

	it("asks again for a word that was in flight when the store was cleared", async () => {
		const jobs = [deferred(), deferred()];
		let next = 0;
		const load = vi.fn((_word: string) => jobs[next++]!.promise);
		const store = new SuggestionStore(load, () => undefined);
		store.request(["a"]);
		store.clear();
		store.request(["a"]);
		jobs[0]!.resolve(["old"]);
		jobs[1]!.resolve(["new"]);
		await flush();
		expect(load).toHaveBeenCalledTimes(2);
		expect(store.first("a")).toBe("new");
	});

	it("does not load a word twice while it is in flight", async () => {
		const job = deferred();
		const load = vi.fn((_word: string) => job.promise);
		const store = new SuggestionStore(load, () => undefined);
		store.request(["a"]);
		store.request(["a"]);
		store.request(["e\u0301", "\u00e9"]);
		store.request(["e\u0301", "\u00e9"]);
		await flush();
		expect(load).toHaveBeenCalledTimes(2);
	});

	it("passes over empty suggestions and the word itself", async () => {
		const store = new SuggestionStore(() => Promise.resolve(["", "chat", "chats"]), () => undefined);
		store.request(["chat"]);
		await flush();
		expect(store.first("chat")).toBe("chats");
	});

	it("does not evict the words of the current list, so a long list settles", async () => {
		const load = vi.fn((word: string) => Promise.resolve([`${word}!`]));
		const store = new SuggestionStore(load, () => undefined, 3, 2);
		const words = ["a", "b", "c"];
		store.request(words);
		await flush();
		store.request(words);
		await flush();
		expect(load).toHaveBeenCalledTimes(3);
		expect(words.map((word) => store.first(word))).toEqual(["a!", "b!", "c!"]);
	});

	it("drops what is queued when asked for nothing", async () => {
		const jobs = [deferred(), deferred()];
		let next = 0;
		const load = vi.fn((_word: string) => jobs[next++]!.promise);
		const store = new SuggestionStore(load, () => undefined, 1);
		store.request(["a", "b"]);
		store.request([]);
		jobs[0]!.resolve(["A"]);
		await flush();
		expect(load).toHaveBeenCalledTimes(1);
	});

	it("bounds the cache", async () => {
		const store = new SuggestionStore((word) => Promise.resolve([`${word}!`]), () => undefined, 3, 2);
		store.request(["a"]);
		await flush();
		store.request(["b"]);
		await flush();
		store.request(["c"]);
		await flush();
		expect(store.first("a")).toBeUndefined();
		expect(store.first("c")).toBe("c!");
	});
});
