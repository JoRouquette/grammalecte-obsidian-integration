import { describe, expect, it } from "vitest";
import { addEntries, parseEntries, removeEntry, sortedEntries } from "../src/ui/listEdit";

describe("parseEntries", () => {
	it("splits on lines, commas and semicolons and trims", () => {
		expect(parseEntries(" a, b ;c\n\n d \n")).toEqual(["a", "b", "c", "d"]);
	});

	it("returns nothing for blank input", () => {
		expect(parseEntries("  \n , ; ")).toEqual([]);
	});
});

describe("addEntries", () => {
	it("appends new entries and reports the ones already there", () => {
		const values = ["alpha"];
		expect(addEntries(values, "beta, alpha\nbeta")).toEqual({ added: ["beta"], duplicates: ["alpha", "beta"], rejected: [] });
		expect(values).toEqual(["alpha", "beta"]);
	});

	it("does nothing for blank input", () => {
		const values = ["alpha"];
		expect(addEntries(values, "   ")).toEqual({ added: [], duplicates: [], rejected: [] });
		expect(values).toEqual(["alpha"]);
	});

	it("is case sensitive: a rule id or a proper noun is not the same as its lower-case form", () => {
		const values = ["Paris"];
		expect(addEntries(values, "paris").added).toEqual(["paris"]);
	});
});

describe("line-only entries", () => {
	it("keeps commas and semicolons inside an entry", () => {
		expect(parseEntries("a{1,3}; b\nc", { lineOnly: true })).toEqual(["a{1,3}; b", "c"]);
	});

	it("refuses the entries that are not accepted, once each", () => {
		const values: string[] = [];
		const result = addEntries(values, "ok\nbad\nbad\nok2", { lineOnly: true, accept: (entry) => entry !== "bad" });
		expect(result).toEqual({ added: ["ok", "ok2"], duplicates: [], rejected: ["bad"] });
		expect(values).toEqual(["ok", "ok2"]);
	});
});

describe("removeEntry", () => {
	it("removes an entry in place", () => {
		const values = ["a", "b", "c"];
		expect(removeEntry(values, "b")).toBe(true);
		expect(values).toEqual(["a", "c"]);
	});

	it("tells when the entry was not there", () => {
		const values = ["a"];
		expect(removeEntry(values, "z")).toBe(false);
		expect(values).toEqual(["a"]);
	});
});

describe("sortedEntries", () => {
	it("sorts a copy", () => {
		const values = ["b", "a", "é", "c"];
		expect(sortedEntries(values)).toEqual(["a", "b", "c", "é"]);
		expect(values).toEqual(["b", "a", "é", "c"]);
	});
});
