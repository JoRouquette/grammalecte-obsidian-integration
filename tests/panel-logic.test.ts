import { describe, expect, it } from "vitest";
import { buildEntries, countByKind, excerptOf, filterIssues, invisibleKind, limitEntries, showInvisibles } from "../src/panel/panelLogic";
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
