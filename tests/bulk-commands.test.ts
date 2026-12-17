import { beforeEach, describe, expect, it, vi } from "vitest";

const notice = vi.hoisted(() => vi.fn());
const opened = vi.hoisted(() => ({ confirm: null as null | (() => void), lines: [] as string[] }));
const planForView = vi.hoisted(() => vi.fn());
const runBulkFix = vi.hoisted(() => vi.fn());

vi.mock("obsidian", () => ({ Notice: notice }));
vi.mock("../src/ui/confirmModal", () => ({
	ConfirmBulkFixModal: class {
		constructor(_app: unknown, _title: string, lines: string[], onConfirm: () => void) {
			opened.confirm = onConfirm;
			opened.lines = lines;
		}
		open(): void {}
	},
}));
vi.mock("../src/editor/bulkRun", () => ({ planForView, runBulkFix }));

import { checkAndFix } from "../src/editor/bulkCommands";

function fakeView(selection = { from: 0, to: 0 }) {
	return { state: { doc: { id: 1 }, selection: { main: selection } }, dom: { isConnected: true } };
}

function fakePlugin(outcome: unknown, during?: () => void) {
	return {
		app: {},
		settings: { bulkFixCategories: ["apos"], bulkFixAmbiguity: "skip" },
		checker: {
			forgetOutcome: vi.fn(),
			checkView: vi.fn(async () => {
				during?.();
			}),
			lastOutcome: vi.fn(() => outcome),
		},
	};
}

const OK = { ok: true, truncated: false };
const plan = (fixed: number) => ({ fixed, rules: new Map([["r1", fixed]]), ambiguous: 0, unsafe: 0, stale: 0, overlapping: 0, changes: [] });

beforeEach(() => {
	notice.mockReset();
	planForView.mockReset();
	runBulkFix.mockReset();
	opened.confirm = null;
	opened.lines = [];
});

describe("checkAndFix", () => {
	it("applies the ticked families right away", async () => {
		const view = fakeView();
		planForView.mockReturnValue(plan(3));
		await checkAndFix(fakePlugin(OK) as never, view as never, "families", false);
		expect(runBulkFix).toHaveBeenCalledTimes(1);
		expect(opened.confirm).toBeNull();
	});

	it("asks first for everything, and applies only on confirmation", async () => {
		const view = fakeView();
		planForView.mockReturnValue(plan(3));
		await checkAndFix(fakePlugin(OK) as never, view as never, "everything", false);
		expect(runBulkFix).not.toHaveBeenCalled();
		expect(opened.lines).toContain("r1: 3");
		opened.confirm?.();
		expect(runBulkFix).toHaveBeenCalledTimes(1);
	});

	it("changes nothing when the note changed while the confirmation was open", async () => {
		const view = fakeView();
		planForView.mockReturnValue(plan(3));
		await checkAndFix(fakePlugin(OK) as never, view as never, "everything", false);
		view.state = { ...view.state, doc: { id: 2 } };
		opened.confirm?.();
		expect(runBulkFix).not.toHaveBeenCalled();
		expect(notice).toHaveBeenCalledWith(expect.stringContaining("changed meanwhile"));
	});

	it("changes nothing when the view was closed while the confirmation was open", async () => {
		const view = fakeView();
		planForView.mockReturnValue(plan(3));
		await checkAndFix(fakePlugin(OK) as never, view as never, "everything", false);
		view.dom.isConnected = false;
		opened.confirm?.();
		expect(runBulkFix).not.toHaveBeenCalled();
	});

	it("changes nothing when the note changed during the check", async () => {
		const view = fakeView();
		const plugin = fakePlugin(OK, () => {
			view.state = { ...view.state, doc: { id: 2 } };
		});
		await checkAndFix(plugin as never, view as never, "families", false);
		expect(planForView).not.toHaveBeenCalled();
		expect(runBulkFix).not.toHaveBeenCalled();
		expect(notice).toHaveBeenCalledWith(expect.stringContaining("changed during the check"));
	});

	it("stays silent after a failed check (already reported) and warns when the check was interrupted", async () => {
		const view = fakeView();
		await checkAndFix(fakePlugin({ ok: false, truncated: false }) as never, view as never, "families", false);
		expect(notice).not.toHaveBeenCalled();
		await checkAndFix(fakePlugin(undefined) as never, view as never, "families", false);
		expect(notice).toHaveBeenCalledWith(expect.stringContaining("interrupted"));
		expect(runBulkFix).not.toHaveBeenCalled();
	});

	it("asks for a selection when asked to work on the selection and there is none", async () => {
		const view = fakeView();
		const plugin = fakePlugin(OK);
		await checkAndFix(plugin as never, view as never, "families", true);
		expect(plugin.checker.checkView).not.toHaveBeenCalled();
		expect(notice).toHaveBeenCalledWith(expect.stringContaining("select some text"));
	});

	it("ignores a second launch while the first one runs, and releases the lock afterwards", async () => {
		const view = fakeView();
		let release!: () => void;
		const plugin = fakePlugin(OK);
		plugin.checker.checkView = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
		planForView.mockReturnValue(plan(1));
		const first = checkAndFix(plugin as never, view as never, "families", false);
		await checkAndFix(plugin as never, view as never, "families", false);
		expect(plugin.checker.checkView).toHaveBeenCalledTimes(1);
		expect(notice).toHaveBeenCalledWith(expect.stringContaining("already running"));
		release();
		await first;
		expect(runBulkFix).toHaveBeenCalledTimes(1);
		plugin.checker.checkView = vi.fn(async () => undefined);
		await checkAndFix(plugin as never, view as never, "families", false);
		expect(runBulkFix).toHaveBeenCalledTimes(2);
	});

	it("releases the lock when the check throws", async () => {
		const view = fakeView();
		const plugin = fakePlugin(OK);
		plugin.checker.checkView = vi.fn(async () => {
			throw new Error("boom");
		});
		await expect(checkAndFix(plugin as never, view as never, "families", false)).rejects.toThrow("boom");
		plugin.checker.checkView = vi.fn(async () => undefined);
		planForView.mockReturnValue(plan(1));
		await checkAndFix(plugin as never, view as never, "families", false);
		expect(runBulkFix).toHaveBeenCalledTimes(1);
	});
});
