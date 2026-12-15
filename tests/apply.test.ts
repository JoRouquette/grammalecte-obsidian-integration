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

describe("applyIssueReplacement bounds", () => {
	it.each([
		["a line break", "mer\n![x](https://exemple.fr/p.png)"],
		["a control character", "me\u0007r"],
		["a bidirectional override", "me\u202Er"],
		["a very long text", "m".repeat(1_000_000)],
	])("refuses a replacement with %s", (_name, replacement) => {
		const view = fakeView("Une mare ici");
		expect(applyIssueReplacement(view, issue(4, 8, "mare"), replacement)).toBe("unsafe");
		expect(view.dispatch).not.toHaveBeenCalled();
	});

	it("accepts a longer suggestion when it stays proportionate", () => {
		const view = fakeView("Une mare ici");
		expect(applyIssueReplacement(view, issue(4, 8, "mare"), "pas de la mare")).toBe("applied");
	});
});

describe("applyIssueReplacement limits", () => {
	it.each([
		["the floor", 4, 200, "applied"],
		["one past the floor", 4, 201, "unsafe"],
		["four times a long range", 100, 400, "applied"],
		["one past four times a long range", 100, 401, "unsafe"],
	])("handles a replacement at %s", (_name, rangeLength, replacementLength, expected) => {
		const word = "m".repeat(rangeLength);
		const view = fakeView(`a ${word} b`);
		const target = issue(2, 2 + rangeLength, word);
		expect(applyIssueReplacement(view, target, "x".repeat(replacementLength))).toBe(expected);
	});

	it.each(["l\u2019arbre", "tr\u00e8s\u00a0bien", "bon\u202f!", "et/ou", "\u00ab bonjour \u00bb"])(
		"accepts the legitimate suggestion %s",
		(replacement) => {
			const view = fakeView("Une mare ici");
			expect(applyIssueReplacement(view, issue(4, 8, "mare"), replacement)).toBe("applied");
		},
	);

	it("refuses a tab", () => {
		const view = fakeView("Une mare ici");
		expect(applyIssueReplacement(view, issue(4, 8, "mare"), "me\tr")).toBe("unsafe");
		expect(view.dispatch).not.toHaveBeenCalled();
	});

	it.each(["chats mangent\n", "x".repeat(1000)])("refuses an unsafe replacement on a range that covers syntax", (replacement) => {
		const view = fakeView("Les [[Chat|chats]] mange.");
		const target: Issue = { ...issue(11, 24, "chats]] mange"), visible: "chats   mange" };
		expect(applyIssueReplacement(view, target, replacement)).toBe("unsafe");
		expect(view.dispatch).not.toHaveBeenCalled();
	});
});
