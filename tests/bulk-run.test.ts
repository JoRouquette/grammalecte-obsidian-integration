import { beforeEach, describe, expect, it, vi } from "vitest";

const notice = vi.hoisted(() => vi.fn());
const allIssues = vi.hoisted(() => vi.fn());

vi.mock("obsidian", () => ({ Notice: notice }));
vi.mock("../src/editor/extension", () => ({ allIssues }));

import { EditorState } from "@codemirror/state";
import { runBulkFix } from "../src/editor/bulkRun";
import type { Issue } from "../src/types";

const DOC = "l'a";

function setup(outcome: unknown) {
	const view = { state: EditorState.create({ doc: DOC }), dispatch: vi.fn() };
	const checkView = vi.fn(async () => undefined);
	const plugin = {
		settings: { bulkFixAmbiguity: "skip" },
		checker: { lastOutcome: vi.fn(() => outcome), checkView },
	};
	const issue: Issue = { kind: "grammar", from: 1, to: 2, message: "m", suggestions: ["\u2019"], ruleId: "apos", category: "apos", word: "'" };
	allIssues.mockReturnValue([issue]);
	return { view, plugin, checkView };
}

beforeEach(() => {
	notice.mockReset();
	allIssues.mockReset();
});

describe("runBulkFix", () => {
	const run = (outcome: unknown) => {
		const { view, plugin, checkView } = setup(outcome);
		runBulkFix(plugin as never, view as never, { match: () => true });
		return { view, checkView, message: String(notice.mock.calls[0]?.[0]) };
	};

	it("applies the fix, tells how many, and checks again to repaint", () => {
		const { view, checkView, message } = run({ ok: true, truncated: false });
		expect(view.dispatch).toHaveBeenCalledTimes(1);
		expect(message).toContain("1 fixed");
		expect(checkView).toHaveBeenCalledTimes(1);
	});

	it("mentions a truncated note only when the last check completed", () => {
		expect(run({ ok: true, truncated: true }).message).toContain("longer than the checking limit");
		notice.mockReset();
		expect(run({ ok: false, truncated: true }).message).not.toContain("longer than the checking limit");
		notice.mockReset();
		expect(run(undefined).message).not.toContain("longer than the checking limit");
	});
});
