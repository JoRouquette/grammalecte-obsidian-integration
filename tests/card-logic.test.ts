import { describe, expect, it } from "vitest";
import { digitOf, placeCard, resolveCardKey, type KeyLike } from "../src/editor/cardLogic";

const key = (value: string, modifiers: Partial<KeyLike> = {}): KeyLike => ({
	key: value,
	ctrlKey: false,
	metaKey: false,
	altKey: false,
	...modifiers,
});

const actions = [
	{ id: "fixRule", key: "r" },
	{ id: "dictionary", key: "d" },
	{ id: "learnMore", key: "l" },
];

describe("digits on an AZERTY keyboard", () => {
	it("reads the physical key, whatever character it types", () => {
		expect(digitOf({ key: "&", code: "Digit1" })).toBe(1);
		expect(digitOf({ key: "é", code: "Digit2" })).toBe(2);
		expect(digitOf({ key: "1", code: "Numpad1" })).toBe(1);
	});

	it("ignores the keypad when Num Lock is off", () => {
		expect(digitOf({ key: "End", code: "Numpad1" })).toBeNull();
		expect(digitOf({ key: "PageUp", code: "Numpad9" })).toBeNull();
	});

	it("falls back to the character when there is no code", () => {
		expect(digitOf({ key: "7" })).toBe(7);
		expect(digitOf({ key: "a", code: "KeyA" })).toBeNull();
		expect(digitOf({ key: "0", code: "Digit0" })).toBeNull();
	});

	it("applies a suggestion from the bare AZERTY key", () => {
		const event = { ...key("&"), code: "Digit1" };
		expect(resolveCardKey(event, 3, actions, true)).toEqual({ type: "suggestion", index: 0 });
	});
});

describe("resolveCardKey", () => {
	it("applies the suggestion matching a digit", () => {
		expect(resolveCardKey(key("1"), 3, actions, true)).toEqual({ type: "suggestion", index: 0 });
		expect(resolveCardKey(key("3"), 3, actions, true)).toEqual({ type: "suggestion", index: 2 });
	});

	it("ignores a digit with no suggestion behind it, and the digit 0", () => {
		expect(resolveCardKey(key("4"), 3, actions, true)).toBeNull();
		expect(resolveCardKey(key("0"), 3, actions, true)).toBeNull();
		expect(resolveCardKey(key("1"), 0, actions, true)).toBeNull();
	});

	it("only offers digits up to 9, even with ten suggestions", () => {
		expect(resolveCardKey(key("9"), 10, actions, true)).toEqual({ type: "suggestion", index: 8 });
	});

	it("runs the action bound to a letter, whatever its case", () => {
		expect(resolveCardKey(key("d"), 2, actions, true)).toEqual({ type: "action", id: "dictionary" });
		expect(resolveCardKey(key("D"), 2, actions, true)).toEqual({ type: "action", id: "dictionary" });
		expect(resolveCardKey(key("x"), 2, actions, true)).toBeNull();
	});

	it("never triggers on a key combined with Ctrl, Cmd or Alt", () => {
		expect(resolveCardKey(key("d", { ctrlKey: true }), 2, actions, true)).toBeNull();
		expect(resolveCardKey(key("1", { metaKey: true }), 2, actions, true)).toBeNull();
		expect(resolveCardKey(key("l", { altKey: true }), 2, actions, true)).toBeNull();
	});

	it("keeps Escape and the arrows when shortcuts are off, and drops digits and letters", () => {
		expect(resolveCardKey(key("Escape"), 2, actions, false)).toEqual({ type: "close" });
		expect(resolveCardKey(key("ArrowDown"), 2, actions, false)).toEqual({ type: "move", delta: 1 });
		expect(resolveCardKey(key("ArrowUp"), 2, actions, false)).toEqual({ type: "move", delta: -1 });
		expect(resolveCardKey(key("1"), 2, actions, false)).toBeNull();
		expect(resolveCardKey(key("d"), 2, actions, false)).toBeNull();
	});

	it("leaves other keys to the browser", () => {
		expect(resolveCardKey(key("Enter"), 2, actions, true)).toBeNull();
		expect(resolveCardKey(key("Tab"), 2, actions, true)).toBeNull();
		expect(resolveCardKey(key("F5"), 2, actions, true)).toBeNull();
	});
});

describe("placeCard", () => {
	const viewport = { width: 1000, height: 800 };
	const card = { width: 300, height: 200 };

	it("puts the card just under the clicked point", () => {
		expect(placeCard({ x: 100, y: 100 }, card, viewport)).toEqual({ left: 100, top: 114 });
	});

	it("flips the card above the point when there is no room below", () => {
		expect(placeCard({ x: 100, y: 700 }, card, viewport)).toEqual({ left: 100, top: 486 });
	});

	it("keeps the card inside the viewport on the right edge", () => {
		expect(placeCard({ x: 990, y: 100 }, card, viewport).left).toBe(692);
	});

	it("keeps the card inside the viewport on the left edge", () => {
		expect(placeCard({ x: -50, y: 100 }, card, viewport).left).toBe(8);
	});

	it("stays on screen when the card fits neither above nor below", () => {
		const tall = { width: 300, height: 700 };
		const { top } = placeCard({ x: 100, y: 400 }, tall, viewport);
		expect(top).toBeGreaterThanOrEqual(8);
		expect(top + tall.height).toBeLessThanOrEqual(viewport.height - 8);
	});

	it("never starts above the viewport", () => {
		expect(placeCard({ x: 100, y: 5 }, { width: 300, height: 900 }, viewport).top).toBe(8);
	});
});
