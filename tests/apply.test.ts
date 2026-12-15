import { EditorState } from "@codemirror/state";
import { describe, expect, it, vi } from "vitest";
import { applyIssueReplacement } from "../src/editor/apply";
import type { Issue } from "../src/types";

function issue(from: number, to: number, word: string): Issue {
	return { from, to, kind: "spelling", message: "", suggestions: [], ruleId: "spelling", word };
}

function fakeView(doc: string) {
	const state = EditorState.create({ doc });
	return { state, dispatch: vi.fn(), focus: vi.fn() };
}

describe("applyIssueReplacement", () => {
	it("replaces the text when it still matches the issue", () => {
		const view = fakeView("Une mare ici");
		expect(applyIssueReplacement(view, issue(4, 8, "mare"), "mer")).toBe(true);
		expect(view.dispatch).toHaveBeenCalledWith({
			changes: { from: 4, to: 8, insert: "mer" },
			selection: { anchor: 7 },
		});
	});

	it("refuses to touch text that is not the one the issue was found on", () => {
		const view = fakeView("[ma note](https://exemple.fr)");
		expect(applyIssueReplacement(view, issue(1, 8, "mare"), "mer")).toBe(false);
		expect(view.dispatch).not.toHaveBeenCalled();
	});

	it("refuses a range that moved after an edit", () => {
		const view = fakeView("XX Une mare ici");
		expect(applyIssueReplacement(view, issue(4, 8, "mare"), "mer")).toBe(false);
		expect(view.dispatch).not.toHaveBeenCalled();
	});
});
