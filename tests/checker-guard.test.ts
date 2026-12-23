import { EditorState } from "@codemirror/state";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ Notice: class {}, Menu: class {}, Platform: {} }));

let handler: (text: string) => Promise<unknown[]> = () => Promise.resolve([]);
vi.mock("../src/providers", () => ({
	createProvider: () => ({ check: (text: string) => handler(text), unload: vi.fn(), suggest: vi.fn() }),
}));

import { applyIssueReplacement } from "../src/editor/apply";
import { Checker } from "../src/checker";
import { toIssue } from "../src/types";
import { wordKey } from "../src/dictionary/format";

function plugin(overrides: Record<string, unknown> = {}) {
	return {
		dictionary: {
			keys: async () => new Set(((overrides.ignoredWords ?? []) as string[]).map(wordKey)),
		},
		settings: {
			ignoreMarkdownSyntax: true,
			ignorePhonetics: false,
			ignoredPatterns: [],
			checkGrammar: true,
			checkSpelling: true,
			gcOptions: {},
			ignoredWords: [],
			ignoredRules: [],
			...overrides,
		},
	} as never;
}

describe("Checker with the apply guard", () => {
	beforeEach(() => {
		handler = () => Promise.resolve([]);
	});

	it("applies a suggestion across masked syntax without rewriting it", async () => {
		const doc = "Les **chats** mange.";
		handler = (masked: string) => {
			const nStart = masked.indexOf("chats");
			const nEnd = masked.indexOf("mange") + 5;
			return Promise.resolve([
				toIssue(
					{
						nStart,
						nEnd,
						sLineId: "#1",
						sRuleId: "accord",
						sType: "gn",
						sMessage: "Accord.",
						aSuggestions: ["chats mangent"],
					},
					0,
					"grammar",
					masked,
				),
			]);
		};
		const [issue] = await new Checker(plugin()).check(doc);
		expect(issue).toBeDefined();
		expect(issue!.word).toBe(doc.slice(issue!.from, issue!.to));
		expect(issue!.word).toContain("**");

		const view = { state: EditorState.create({ doc }), dispatch: vi.fn(), focus: vi.fn() };
		expect(applyIssueReplacement(view, issue!, "chats mangent")).toBe("applied");
		expect(view.dispatch).toHaveBeenCalledTimes(1);
		const spec = view.dispatch.mock.calls[0]?.[0] as { changes: { from: number; to: number; insert: string }[] };
		const changes = Array.isArray(spec?.changes) ? spec.changes : [spec?.changes ?? { from: 0, to: 0, insert: "" }];
		expect(view.state.update({ changes }).state.doc.toString()).toBe("Les **chats** mangent.");
	});

	it("matches the personal dictionary whatever the normalization form", async () => {
		// Decomposed in the document, composed in the dictionary.
		const doc = "Un e\u0301te\u0301 chaud";
		expect(doc).not.toBe(doc.normalize("NFC"));
		handler = () =>
			Promise.resolve([toIssue({ nStart: 3, nEnd: 8, sValue: "\u00e9t\u00e9", sType: "WORD" }, 0, "spelling", doc)]);
		const ignored = await new Checker(plugin({ ignoredWords: ["\u00e9t\u00e9"] })).check(doc);
		expect(ignored).toEqual([]);
	});
});
