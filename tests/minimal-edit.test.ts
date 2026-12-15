import { describe, expect, it } from "vitest";
import { planRangeEdits, type RangeEdit } from "../src/editor/minimal-edit";

function run(original: string, visible: string, replacement: string): string | null {
	const edits = planRangeEdits(original, visible, replacement);
	if (!edits) return null;
	return [...edits].reverse().reduce((text: string, e: RangeEdit) => text.slice(0, e.from) + e.insert + text.slice(e.to), original);
}

describe("planRangeEdits", () => {
	it("changes only the words that differ", () => {
		expect(run("chats]] mange", "chats   mange", "chats mangent")).toBe("chats]] mangent");
		expect(run("**chats** mange", "  chats   mange", "chats mangent")).toBe("**chats** mangent");
	});

	it("leaves the target of a Markdown link alone", () => {
		const original = "[le chat](http://x.fr) mangent";
		const visible = " le chat" + " ".repeat(original.length - 8 - 7) + "mangent";
		expect(original.length).toBe(visible.length);
		expect(run(original, visible, "le mangent")).toBeNull();
		expect(run(original, visible, "le chat mange")).toBe("[le chat](http://x.fr) mange");
		expect(run(original, visible, "le chats mangent")).toBe("[le chats](http://x.fr) mangent");
	});

	it("handles several separate changes", () => {
		expect(run("Les **chat** mange pas.", "Les   chat   mange pas.", "Les chats mangent pas.")).toBe("Les **chats** mangent pas.");
	});

	it("deletes a word without leaving a double space", () => {
		expect(run("un **tres** chat chat", "un   tres   chat chat", "un tres chat")).toBe("un **tres** chat");
	});

	it("inserts a word between two plain words", () => {
		expect(run("**un** chat", "  un   chat", "un grand chat")).toBeNull();
		expect(run("un chat", "un chat", "un grand chat")).toBe("un grand chat");
	});

	it("refuses an edit that would land on syntax", () => {
		expect(run("chats]] mange", "chats   mange", "chat mange")).toBe("chat]] mange");
		expect(run("a [[b]] c", "a   b   c", "a x c")).toBe("a [[x]] c");
		expect(run("a [[b]] c", "a   b   c", "a b d c")).toBeNull();
	});

	it("refuses inputs it cannot place", () => {
		expect(planRangeEdits("ab", "abc", "x")).toBeNull();
		expect(planRangeEdits("  ", "  ", "x")).toBeNull();
		expect(planRangeEdits("x", "x", "  ")).toBeNull();
	});
});
