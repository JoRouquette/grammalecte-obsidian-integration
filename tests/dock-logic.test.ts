import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { bulkGroups } from "../src/panel/dockLogic";
import type { Issue } from "../src/types";

function viewOf(doc: string) {
	return { state: EditorState.create({ doc }) };
}

function issues(doc: string, word: string, count: number, overrides: Partial<Issue>): Issue[] {
	const found: Issue[] = [];
	let from = doc.indexOf(word);
	while (found.length < count && from !== -1) {
		found.push({
			kind: "grammar",
			from,
			to: from + word.length,
			message: "message",
			suggestions: [" "],
			ruleId: "r",
			category: "esp",
			word,
			...overrides,
		});
		from = doc.indexOf(word, from + word.length);
	}
	return found;
}

const settings = { bulkFixCategories: ["esp"], bulkFixAmbiguity: "skip" as const };

describe("bulkGroups", () => {
	it("offers the families ticked in the settings and the rules that went wrong at least twice", () => {
		const doc = "a  b  c  d et x  y";
		const all = [
			...issues(doc, "  ", 3, { ruleId: "esp_milieu_ligne", message: "Espaces en trop" }),
			...issues(doc, "x  y", 1, { ruleId: "rare", category: "typo", word: "x  y" }),
		];
		const groups = bulkGroups(viewOf(doc), all, settings);
		expect(groups.families).toBe(3);
		expect(groups.rules).toEqual([{ ruleId: "esp_milieu_ligne", message: "Espaces en trop", category: "esp", count: 3 }]);
		expect(groups.hidden).toBe(0);
	});

	it("counts what a bulk fix would really correct", () => {
		const doc = "a  b  c  d";
		const two = issues(doc, "  ", 3, { ruleId: "ambigu", suggestions: [" ", "-"] });
		expect(bulkGroups(viewOf(doc), two, settings).rules).toEqual([]);
		expect(bulkGroups(viewOf(doc), two, { ...settings, bulkFixAmbiguity: "first" }).rules[0]?.count).toBe(3);
	});

	it("drops the message of a rule that does not say the same thing every time", () => {
		const doc = "a  b  c";
		const all = [
			...issues(doc, "  ", 1, { ruleId: "esp_milieu_ligne", message: "premier" }),
			...issues("a  b  c", "  ", 2, { ruleId: "esp_milieu_ligne", message: "autre" }).slice(1),
		];
		expect(bulkGroups(viewOf(doc), all, settings).rules[0]?.message).toBe("");
	});

	it("offers nothing for spelling, nor for no family at all", () => {
		const doc = "mot mot mot";
		const spelling = issues(doc, "mot", 3, { kind: "spelling", ruleId: "spelling", category: "spelling", suggestions: [] });
		expect(bulkGroups(viewOf(doc), spelling, { ...settings, bulkFixCategories: [] })).toEqual({ families: 0, rules: [], hidden: 0 });
	});

	it("lists the most frequent rules first and says how many are left out", () => {
		const doc = "aa bb cc dd ee";
		const all = [
			...issues(doc, "aa", 1, { ruleId: "a" }),
			...[0, 3, 6, 9].map((from, n) => ({ kind: "grammar" as const, from, to: from + 2, message: `m${n}`, suggestions: ["x"], ruleId: "b", category: "typo", word: doc.slice(from, from + 2) })),
			...[0, 3, 6].map((from) => ({ kind: "grammar" as const, from, to: from + 2, message: "c", suggestions: ["x"], ruleId: "c", category: "typo", word: doc.slice(from, from + 2) })),
			...[3, 6].map((from) => ({ kind: "grammar" as const, from, to: from + 2, message: "d", suggestions: ["x"], ruleId: "d", category: "typo", word: doc.slice(from, from + 2) })),
		];
		const groups = bulkGroups(viewOf(doc), all, { ...settings, bulkFixCategories: [] }, 2);
		expect(groups.rules.map((rule) => [rule.ruleId, rule.count])).toEqual([["b", 4], ["c", 3]]);
		expect(groups.hidden).toBe(1);
	});
});