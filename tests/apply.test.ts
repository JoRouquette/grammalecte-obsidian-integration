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
		expect(applyIssueReplacement(view, issue(4, 8, "mare"), "mer")).toBe("applied");
		expect(view.dispatch).toHaveBeenCalledWith({
			changes: { from: 4, to: 8, insert: "mer" },
			selection: { anchor: 7 },
		});
	});

	it("refuses to touch text that is not the one the issue was found on", () => {
		const view = fakeView("[ma note](https://exemple.fr)");
		expect(applyIssueReplacement(view, issue(1, 8, "mare"), "mer")).toBe("stale");
		expect(view.dispatch).not.toHaveBeenCalled();
	});

	it("never rewrites syntax inside the range", () => {
		const doc = "Les [[Chat|chats]] mange.";
		const view = fakeView(doc);
		const word = "chats]] mange";
		const target: Issue = { ...issue(11, 24, word), visible: "chats   mange" };
		expect(applyIssueReplacement(view, target, "chats mangent")).toBe("applied");
		const spec = view.dispatch.mock.calls[0]?.[0] as { changes: { from: number; to: number; insert: string }[] };
		const changes = Array.isArray(spec?.changes) ? spec.changes : [spec?.changes ?? { from: 0, to: 0, insert: "" }];
		expect(view.state.update({ changes }).state.doc.toString()).toBe("Les [[Chat|chats]] mangent.");
	});

	it("refuses when the change would have to touch syntax", () => {
		const view = fakeView("Les [[Chat|chats]] mange.");
		const target: Issue = { ...issue(11, 24, "chats]] mange"), visible: "chats   mange" };
		expect(applyIssueReplacement(view, target, "chatons")).toBe("unsafe");
		expect(view.dispatch).not.toHaveBeenCalled();
	});

	it("refuses a range that moved after an edit", () => {
		const view = fakeView("XX Une mare ici");
		expect(applyIssueReplacement(view, issue(4, 8, "mare"), "mer")).toBe("stale");
		expect(view.dispatch).not.toHaveBeenCalled();
	});
});
