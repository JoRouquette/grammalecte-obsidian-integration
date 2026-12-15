import { describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";

vi.mock("obsidian", () => ({ Menu: class {}, Notice: class {}, Platform: {} }));

import { issuesField, setIssuesEffect } from "../src/editor/extension";
import type { Issue } from "../src/types";

function issue(from: number, to: number): Issue {
	return { from, to, kind: "grammar", message: "m", suggestions: [], ruleId: "r", word: "w" };
}

function decoratedRanges(issues: Issue[], doc = "0123456789"): [number, number][] {
	let state = EditorState.create({ doc, extensions: [issuesField] });
	state = state.update({ effects: setIssuesEffect.of(issues) }).state;
	const ranges: [number, number][] = [];
	state.field(issuesField).between(0, state.doc.length, (from, to) => {
		ranges.push([from, to]);
	});
	return ranges;
}

describe("issuesField", () => {
	it("keeps valid integer ranges inside the document", () => {
		expect(decoratedRanges([issue(1, 3), issue(5, 10)])).toEqual([
			[1, 3],
			[5, 10],
		]);
	});

	it("drops negative, fractional, empty, inverted and out-of-document ranges", () => {
		const bad = [issue(-2, 3), issue(0.5, 3), issue(1, 2.5), issue(4, 4), issue(6, 3), issue(8, 11), issue(NaN, 3)];
		expect(decoratedRanges(bad)).toEqual([]);
	});
});
