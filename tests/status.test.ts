import { describe, expect, it } from "vitest";
import { countBreakdown, statusLabel, statusText, statusTooltip, type StatusLabels, type StatusState } from "../src/status";

const labels: StatusLabels = {
	checking: "checking",
	error: "error",
	noIssue: "no issue",
	partial: "partial",
	grammar: "grammar",
	spelling: "spelling",
	open: "open the panel",
	prefix: "Grammalecte:",
};

function state(overrides: Partial<StatusState>): StatusState {
	return { count: null, truncated: false, checking: false, ...overrides };
}

describe("countBreakdown", () => {
	it("counts each kind", () => {
		expect(countBreakdown([{ kind: "grammar" }, { kind: "spelling" }, { kind: "grammar" }])).toEqual({
			grammar: 2,
			spelling: 1,
		});
		expect(countBreakdown([])).toEqual({ grammar: 0, spelling: 0 });
	});
});

describe("statusText", () => {
	it("shows the idle, checking and error states whatever the mode", () => {
		expect(statusText(state({}), "breakdown", labels)).toBe("Grammalecte");
		expect(statusText(state({ checking: true }), "total", labels)).toBe("Grammalecte: checking");
		expect(statusText(state({ error: "down" }), "breakdown", labels)).toBe("Grammalecte: error");
	});

	it("says no issue, and marks a partial check", () => {
		expect(statusText(state({ count: 0 }), "breakdown", labels)).toBe("Grammalecte: no issue");
		expect(statusText(state({ count: 0, truncated: true }), "total", labels)).toBe("Grammalecte: no issue (partial)");
	});

	it("splits the count by kind, leaving out an empty kind", () => {
		const both = state({ count: 5, breakdown: { grammar: 3, spelling: 2 } });
		expect(statusText(both, "breakdown", labels)).toBe("Grammalecte: 3 grammar, 2 spelling");
		const one = state({ count: 2, breakdown: { grammar: 0, spelling: 2 }, truncated: true });
		expect(statusText(one, "breakdown", labels)).toBe("Grammalecte: 2 spelling (partial)");
	});

	it("shows only the total in the total mode, or when the split does not add up", () => {
		expect(statusText(state({ count: 5, breakdown: { grammar: 3, spelling: 2 } }), "total", labels)).toBe("Grammalecte: 5");
		expect(statusText(state({ count: 5, breakdown: { grammar: 1, spelling: 1 } }), "breakdown", labels)).toBe("Grammalecte: 5");
		expect(statusText(state({ count: 4 }), "breakdown", labels)).toBe("Grammalecte: 4");
	});
});

describe("statusTooltip", () => {
	it("gives the error, else what a click does", () => {
		expect(statusTooltip(state({ error: "server down" }), labels)).toBe("server down");
		expect(statusTooltip(state({ count: 1 }), labels)).toBe("open the panel");
		expect(statusTooltip(state({ error: "old", checking: true }), labels)).toBe("open the panel");
	});
});

describe("statusLabel", () => {
	it("keeps the visible text in the accessible name", () => {
		expect(statusLabel(state({ count: 2, breakdown: { grammar: 1, spelling: 1 } }), "breakdown", labels)).toBe(
			"Grammalecte: 1 grammar, 1 spelling. open the panel",
		);
		expect(statusLabel(state({ error: "server down" }), "total", labels)).toBe("Grammalecte: error. server down");
	});

	it("uses the prefix of the language", () => {
		expect(statusText(state({ count: 0 }), "total", { ...labels, prefix: "Grammalecte :" })).toBe(
			"Grammalecte : no issue",
		);
	});
});
