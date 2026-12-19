import { describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { applyBulkFix, byCategories, categoryLabel, knownCategoryLabel, byRule, describeBulkFix, planBulkFix, type BulkOptions } from "../src/editor/bulk";
import type { Issue } from "../src/types";

const NBSP = "\u00a0";

function issue(doc: string, word: string, overrides: Partial<Issue> = {}): Issue {
	const from = overrides.from ?? doc.indexOf(word);
	return {
		kind: "grammar",
		from,
		to: from + word.length,
		message: "m",
		suggestions: [],
		ruleId: "r",
		category: "typo",
		word,
		...overrides,
	};
}

function viewOf(doc: string) {
	const state = EditorState.create({ doc });
	const dispatch = vi.fn();
	return { state, dispatch };
}

const any: BulkOptions = { match: () => true, ambiguity: "skip" };

describe("planBulkFix", () => {
	it("leaves blanks at the very start of the note alone, and fixes those that end it", () => {
		const start = "  a";
		const end = "a  ";
		const atStart = planBulkFix(viewOf(start), [issue(start, "  ", { from: 0, suggestions: [" "], category: "esp" })], any);
		const atEnd = planBulkFix(viewOf(end), [issue(end, "  ", { from: 1, suggestions: [""], category: "tab" })], any);
		expect([atStart.fixed, atStart.unsafe]).toEqual([0, 1]);
		expect([atEnd.fixed, atEnd.unsafe]).toEqual([1, 0]);
	});

	describe("blanks at the end of a line", () => {
		/** The blanks that end the first line of `doc`. */
		const trailing = (doc: string, word: string) => {
			const from = doc.search(/\r?\n/) - word.length;
			return planBulkFix(viewOf(doc), [issue(doc, word, { from, suggestions: [""], category: "tab" })], any);
		};

		it("fixes a single stray space", () => {
			const plan = trailing("un mot \nautre ligne", " ");
			expect([plan.fixed, plan.unsafe]).toEqual([1, 0]);
			expect(plan.changes).toEqual([{ from: 6, to: 7, insert: "" }]);
		});

		it("fixes stray blanks before an empty line, where no line break can follow", () => {
			expect(trailing("fin de phrase. \n\nsuite", " ").fixed).toBe(1);
			expect(trailing("fin de phrase.  \n\nsuite", "  ").fixed).toBe(1);
			expect(trailing("fin de phrase.  \r\n\r\nsuite", "  ").fixed).toBe(1);
		});

		it("fixes a stray tab, which is never a line break", () => {
			expect(trailing("mot\t\nsuite", "\t").fixed).toBe(1);
		});

		it("fixes the blanks of a list item", () => {
			const doc = "- abjuration, \n- conjuration, \n- illusion";
			const issues = [
				issue(doc, " ", { from: 13, suggestions: [""], category: "tab" }),
				issue(doc, " ", { from: 29, suggestions: [""], category: "tab" }),
			];
			expect(planBulkFix(viewOf(doc), issues, any).fixed).toBe(2);
		});

		it("leaves two spaces alone when the text goes on on the next line: that is a hard line break", () => {
			for (const doc of ["adresse  \nville", "adresse  \r\nville"]) {
				const plan = trailing(doc, "  ");
				expect([plan.fixed, plan.unsafe]).toEqual([0, 1]);
			}
		});
	});
	it("leaves blanks at the edge of a line alone, they can be a hard line break or an indentation", () => {
		const doc = "a  \nb\n  - item\nc  d";
		const issues = [
			issue(doc, "  ", { from: 1, suggestions: [" "], category: "esp" }),
			issue(doc, "  ", { from: 6, suggestions: [" "], category: "esp" }),
			issue(doc, "  ", { from: 16, suggestions: [" "], category: "esp" }),
		];
		const plan = planBulkFix(viewOf(doc), issues, any);
		expect(plan.fixed).toBe(1);
		expect(plan.unsafe).toBe(2);
		expect(plan.changes).toEqual([{ from: 16, to: 18, insert: " " }]);
	});
	it("fixes issues with a single suggestion", () => {
		const doc = "a  b  c";
		const issues = [
			issue(doc, "  ", { from: 1, suggestions: [" "], ruleId: "esp", category: "esp" }),
			issue(doc, "  ", { from: 4, suggestions: [" "], ruleId: "esp", category: "esp" }),
		];
		const plan = planBulkFix(viewOf(doc), issues, any);
		expect(plan.fixed).toBe(2);
		expect(plan.changes).toEqual([
			{ from: 1, to: 3, insert: " " },
			{ from: 4, to: 6, insert: " " },
		]);
		expect(plan.rules.get("esp")).toBe(2);
	});

	it("leaves issues with several suggestions alone, or takes the first, as configured", () => {
		const doc = "un \"mot";
		const guillemet = issue(doc, "\"", { suggestions: ["« ", "“"] });
		const skipped = planBulkFix(viewOf(doc), [guillemet], any);
		expect(skipped.fixed).toBe(0);
		expect(skipped.ambiguous).toBe(1);
		const first = planBulkFix(viewOf(doc), [guillemet], { ...any, ambiguity: "first" });
		expect(first.fixed).toBe(1);
		expect(first.changes[0]?.insert).toBe("« ");
	});

	it("ignores issues without suggestion and spelling issues without correction", () => {
		const doc = "mot";
		const plan = planBulkFix(viewOf(doc), [issue(doc, "mot", { suggestions: [] })], any);
		expect(plan).toMatchObject({ fixed: 0, ambiguous: 0, unsafe: 0, stale: 0 });
	});

	it("skips an issue when the text changed since the check", () => {
		const plan = planBulkFix(viewOf("xyz"), [issue("abc", "abc", { suggestions: ["d"] })], any);
		expect(plan.fixed).toBe(0);
		expect(plan.stale).toBe(1);
	});

	it("skips a replacement that is out of bounds", () => {
		const doc = "a";
		const plan = planBulkFix(viewOf(doc), [issue(doc, "a", { suggestions: ["x".repeat(500)] })], any);
		expect(plan.fixed).toBe(0);
		expect(plan.unsafe).toBe(1);
	});

	it("never produces overlapping changes", () => {
		const doc = "abcdef";
		const issues = [
			issue(doc, "abcd", { from: 0, suggestions: ["X"] }),
			issue(doc, "cdef", { from: 2, suggestions: ["Y"] }),
		];
		const plan = planBulkFix(viewOf(doc), issues, any);
		expect(plan.fixed).toBe(1);
		expect(plan.overlapping).toBe(1);
		expect(plan.changes).toEqual([{ from: 0, to: 4, insert: "X" }]);
	});

	it("orders changes by position whatever the order of the issues", () => {
		const doc = "a  b  c";
		const issues = [
			issue(doc, "  ", { from: 4, suggestions: [" "] }),
			issue(doc, "  ", { from: 1, suggestions: [" "] }),
		];
		const plan = planBulkFix(viewOf(doc), issues, any);
		expect(plan.changes.map((c) => c.from)).toEqual([1, 4]);
	});

	it("keeps Markdown syntax intact when the issue spans masked text", () => {
		const doc = "l'**gras**";
		const target = issue(doc, doc, {
			from: 0,
			word: doc,
			visible: "l'        ",
			suggestions: ["l’        "],
			category: "apos",
		});
		const plan = planBulkFix(viewOf(doc), [target], any);
		expect(plan.fixed).toBe(1);
		expect(plan.changes).toEqual([{ from: 0, to: 2, insert: "l’" }]);
	});

	it("filters by rule, by family and by range", () => {
		const doc = "a  b l'a";
		const issues = [
			issue(doc, "  ", { from: 1, suggestions: [" "], ruleId: "esp1", category: "esp" }),
			issue(doc, "'", { from: 6, suggestions: ["’"], ruleId: "apos1", category: "apos" }),
		];
		expect(planBulkFix(viewOf(doc), issues, { ...any, match: byRule("apos1") }).fixed).toBe(1);
		expect(planBulkFix(viewOf(doc), issues, { ...any, match: byCategories(["esp", "apos"]) }).fixed).toBe(2);
		expect(planBulkFix(viewOf(doc), issues, { ...any, match: byCategories(["nbsp"]) }).fixed).toBe(0);
		expect(planBulkFix(viewOf(doc), issues, { ...any, range: { from: 0, to: 4 } }).fixed).toBe(1);
	});

	it("accepts a family chosen by the user, such as ocr", () => {
		const doc = "voila";
		const plan = planBulkFix(viewOf(doc), [issue(doc, "voila", { suggestions: ["voilà"], category: "ocr" })], {
			...any,
			match: byCategories(["ocr"]),
		});
		expect(plan.fixed).toBe(1);
	});

	it("handles no-break spaces in replacements", () => {
		const doc = "Bonjour !";
		const plan = planBulkFix(viewOf(doc), [issue(doc, " !", { from: 7, suggestions: [`${NBSP}!`], category: "nbsp" })], any);
		expect(plan.fixed).toBe(1);
		expect(plan.changes[0]?.insert).toBe(`${NBSP}!`);
	});
});

describe("planBulkFix edge cases", () => {
	it("deletes the text when the single suggestion is empty", () => {
		const doc = "a  b";
		const plan = planBulkFix(viewOf(doc), [issue(doc, " ", { from: 1, suggestions: [""] })], any);
		expect(plan.changes).toEqual([{ from: 1, to: 2, insert: "" }]);
	});

	it("does not count a suggestion equal to the visible text as unsafe", () => {
		const doc = "**a**";
		const target = issue(doc, doc, { from: 0, visible: "  a  ", suggestions: ["  a  "] });
		const plan = planBulkFix(viewOf(doc), [target], any);
		expect(plan).toMatchObject({ fixed: 0, unsafe: 0 });
	});

	it("labels families without trusting inherited keys", () => {
		expect(categoryLabel("constructor")).toBe("constructor");
		expect(categoryLabel("__proto__")).toBe("__proto__");
		expect(categoryLabel("apos")).toBe("typographic apostrophe");
		expect(knownCategoryLabel("gn")).toBe("agreement (gender, number)");
		expect(knownCategoryLabel("inconnue")).toBeUndefined();
	});
});

describe("applyBulkFix", () => {
	it("applies every change in one dispatch, so one undo reverts them all", () => {
		const doc = "a  b  c";
		const view = viewOf(doc);
		const issues = [
			issue(doc, "  ", { from: 1, suggestions: [" "] }),
			issue(doc, "  ", { from: 4, suggestions: [" "] }),
		];
		const plan = planBulkFix(view, issues, any);
		expect(applyBulkFix(view, plan)).toBe(2);
		expect(view.dispatch).toHaveBeenCalledTimes(1);
	});

	it("does nothing when there is nothing to fix", () => {
		const view = viewOf("abc");
		expect(applyBulkFix(view, planBulkFix(view, [], any))).toBe(0);
		expect(view.dispatch).not.toHaveBeenCalled();
	});

	it("produces the expected document", () => {
		const doc = "a  b  c";
		const view = viewOf(doc);
		const plan = planBulkFix(
			view,
			[issue(doc, "  ", { from: 1, suggestions: [" "] }), issue(doc, "  ", { from: 4, suggestions: [" "] })],
			any,
		);
		const next = view.state.update({ changes: plan.changes }).state.doc.toString();
		expect(next).toBe("a b c");
	});
});

describe("describeBulkFix", () => {
	it("says when the end of a long note was not checked", () => {
		const plan = planBulkFix(viewOf("x"), [], any);
		expect(describeBulkFix(plan, true)).toContain("end was not checked");
		expect(describeBulkFix(plan, false)).not.toContain("checked");
	});

	it("reports what was fixed and what was left alone", () => {
		const plan = planBulkFix(viewOf("x"), [], any);
		expect(describeBulkFix(plan)).toBe("Nothing to fix.");
		expect(describeBulkFix({ ...plan, fixed: 12, ambiguous: 3 })).toBe("12 fixed, 3 left alone (3 with several suggestions).");
		expect(describeBulkFix({ ...plan, fixed: 0, stale: 2 })).toBe("Nothing fixed, 2 left alone (2 out of date).");
	});
});
