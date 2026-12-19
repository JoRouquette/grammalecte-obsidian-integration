import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { clearIssuesEffect, issueAt, issuesField, setIssuesEffect } from "../src/editor/extension";
import type { Issue } from "../src/types";

const DOC = "Bonjour mare de luii.";

function issue(text: string, word: string, extra: Partial<Issue> = {}): Issue {
	const from = text.indexOf(word);
	return {
		from,
		to: from + word.length,
		kind: "grammar",
		message: `About ${word}`,
		suggestions: [],
		ruleId: "rule",
		word,
		...extra,
	};
}

function stateWith(doc: string, issues: Issue[]): EditorState {
	const state = EditorState.create({ doc, extensions: [issuesField] });
	return state.update({ effects: setIssuesEffect.of(issues) }).state;
}

/** The decorated ranges, as [from, to] pairs in document order. */
function ranges(state: EditorState): [number, number][] {
	const out: [number, number][] = [];
	state.field(issuesField).between(0, state.doc.length, (from, to) => {
		out.push([from, to]);
	});
	return out;
}

/** `issueAt` only reads `view.state`, so a bare object is enough under Node. */
function at(state: EditorState, pos: number): Issue | null {
	return issueAt({ state } as unknown as EditorView, pos);
}

describe("issues state field", () => {
	it("starts empty", () => {
		const state = EditorState.create({ doc: DOC, extensions: [issuesField] });
		expect(ranges(state)).toEqual([]);
	});

	it("decorates the reported ranges", () => {
		const state = stateWith(DOC, [issue(DOC, "mare"), issue(DOC, "luii", { kind: "spelling" })]);
		expect(ranges(state)).toEqual([
			[8, 12],
			[16, 20],
		]);
	});

	it("moves the ranges after an insertion before them", () => {
		const state = stateWith(DOC, [issue(DOC, "mare")]);
		const next = state.update({ changes: { from: 0, insert: "XX" } }).state;
		expect(next.doc.toString()).toBe(`XX${DOC}`);
		expect(ranges(next)).toEqual([[10, 14]]);
		expect(next.sliceDoc(10, 14)).toBe("mare");
	});

	it("leaves the ranges alone for an insertion after them", () => {
		const state = stateWith(DOC, [issue(DOC, "mare")]);
		const next = state.update({ changes: { from: DOC.length, insert: " fin" } }).state;
		expect(ranges(next)).toEqual([[8, 12]]);
	});

	it("drops an issue when text inside it is edited, and keeps the others in place", () => {
		const state = stateWith(DOC, [issue(DOC, "mare"), issue(DOC, "luii")]);
		const next = state.update({ changes: { from: 9, to: 11 } }).state;
		expect(next.doc.toString()).toBe("Bonjour me de luii.");
		expect(ranges(next)).toEqual([[14, 18]]);
		expect(next.sliceDoc(14, 18)).toBe("luii");
	});

	it("drops an issue once its text is corrected, so the next fix never meets it", () => {
		const state = stateWith(DOC, [issue(DOC, "mare"), issue(DOC, "luii")]);
		const next = state.update({ changes: { from: 8, to: 12, insert: "mère" } }).state;
		expect(ranges(next)).toEqual([[16, 20]]);
		expect(next.sliceDoc(16, 20)).toBe("luii");
	});

	it("drops the issues that overlap a corrected one", () => {
		const doc = "l'homme est grand";
		const state = stateWith(doc, [issue(doc, "l'"), issue(doc, "'"), issue(doc, "homme")]);
		const next = state.update({ changes: { from: 1, to: 2, insert: "’" } }).state;
		expect(ranges(next)).toEqual([[2, 7]]);
	});

	it("drops a range whose whole text is deleted", () => {
		const state = stateWith(DOC, [issue(DOC, "mare"), issue(DOC, "luii")]);
		const next = state.update({ changes: { from: 8, to: 12 } }).state;
		expect(ranges(next)).toEqual([[12, 16]]);
		expect(next.sliceDoc(12, 16)).toBe("luii");
	});

	it("ignores ranges outside the document and empty ranges", () => {
		const state = stateWith(DOC, [
			issue(DOC, "mare"),
			{ ...issue(DOC, "luii"), from: DOC.length - 2, to: DOC.length + 5 },
			{ ...issue(DOC, "luii"), from: DOC.length + 1, to: DOC.length + 3 },
			{ ...issue(DOC, "mare"), from: 3, to: 3 },
			{ ...issue(DOC, "mare"), from: 5, to: 4 },
		]);
		expect(ranges(state)).toEqual([[8, 12]]);
	});

	it("accepts a range that ends exactly at the end of the document", () => {
		const state = stateWith(DOC, [{ ...issue(DOC, "luii"), from: 16, to: DOC.length }]);
		expect(ranges(state)).toEqual([[16, DOC.length]]);
	});

	it("replaces the previous issues when new ones are set", () => {
		const state = stateWith(DOC, [issue(DOC, "mare")]);
		const next = state.update({ effects: setIssuesEffect.of([issue(DOC, "luii")]) }).state;
		expect(ranges(next)).toEqual([[16, 20]]);
	});

	it("clears every decoration with clearIssuesEffect", () => {
		const state = stateWith(DOC, [issue(DOC, "mare"), issue(DOC, "luii")]);
		const next = state.update({ effects: clearIssuesEffect.of(null) }).state;
		expect(ranges(next)).toEqual([]);
	});

	it("applies the effects of a transaction after its document changes", () => {
		const state = EditorState.create({ doc: DOC, extensions: [issuesField] });
		const next = state.update({
			changes: { from: 0, insert: "XX" },
			effects: setIssuesEffect.of([issue(`XX${DOC}`, "mare")]),
		}).state;
		expect(ranges(next)).toEqual([[10, 14]]);
	});
});

describe("issueAt", () => {
	const state = stateWith(DOC, [issue(DOC, "mare", { message: "Typo" })]);

	it("finds the issue inside its range", () => {
		const found = at(state, 10);
		expect(found).toMatchObject({ from: 8, to: 12, message: "Typo", word: "mare" });
	});

	it("finds nothing away from any range", () => {
		expect(at(state, 0)).toBeNull();
		expect(at(state, 3)).toBeNull();
		expect(at(state, 14)).toBeNull();
		expect(at(state, DOC.length)).toBeNull();
	});

	it("is inclusive at both borders of a range", () => {
		expect(at(state, 8)?.from).toBe(8);
		expect(at(state, 12)?.to).toBe(12);
	});

	it("is exclusive just outside the borders", () => {
		expect(at(state, 7)).toBeNull();
		expect(at(state, 13)).toBeNull();
	});

	it("reports offsets that follow the document edits", () => {
		const edited = state.update({ changes: { from: 0, insert: "XX" } }).state;
		const found = at(edited, 11);
		expect(found).toMatchObject({ from: 10, to: 14 });
		// The stored copy keeps the original text of the issue; only offsets move.
		expect(edited.sliceDoc(found!.from, found!.to)).toBe("mare");
	});

	it("returns null once the issues are cleared", () => {
		const cleared = state.update({ effects: clearIssuesEffect.of(null) }).state;
		expect(at(cleared, 10)).toBeNull();
	});
});

function decoratedRanges(issues: Issue[], doc = "0123456789"): [number, number][] {
	return ranges(stateWith(doc, issues));
}

function rangeIssue(from: number, to: number): Issue {
	return { from, to, kind: "grammar", message: "m", suggestions: [], ruleId: "r", word: "w" };
}

describe("issuesField range validation", () => {
	it("keeps valid integer ranges inside the document", () => {
		expect(decoratedRanges([rangeIssue(1, 3), rangeIssue(5, 10)])).toEqual([
			[1, 3],
			[5, 10],
		]);
	});

	it("drops negative, fractional, empty, inverted and out-of-document ranges", () => {
		const bad = [
			rangeIssue(-2, 3),
			rangeIssue(0.5, 3),
			rangeIssue(1, 2.5),
			rangeIssue(4, 4),
			rangeIssue(6, 3),
			rangeIssue(8, 11),
			rangeIssue(NaN, 3),
		];
		expect(decoratedRanges(bad)).toEqual([]);
	});
});
