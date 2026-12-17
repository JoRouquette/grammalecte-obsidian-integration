/** Pure helpers of the correction card: key handling and placement. No DOM, so they are easy to test. */

/** Most suggestions the card shows; the first nine can be applied with a digit. */
export const MAX_SUGGESTIONS = 10;
export const MAX_DIGIT_SHORTCUTS = 9;

/** What a key press means for the card. */
export type CardKeyResult =
	| { type: "suggestion"; index: number }
	| { type: "action"; id: string }
	| { type: "close" }
	| { type: "move"; delta: 1 | -1 };

export interface KeyLike {
	key: string;
	/** Physical key, e.g. "Digit1". Present on real keyboard events. */
	code?: string;
	ctrlKey: boolean;
	metaKey: boolean;
	altKey: boolean;
}

export interface ActionKey {
	id: string;
	key: string;
}

/**
 * The digit 1 to 9 a key press stands for, or null. The physical key wins over the
 * character: on an AZERTY keyboard the top row types "&", "é"... unless Shift is held,
 * yet the key under the 1 is still the "1" the badge announces.
 */
export function digitOf(event: Pick<KeyLike, "key" | "code">): number | null {
	const fromCode = /^(Digit|Numpad)([1-9])$/.exec(event.code ?? "");
	// The numeric keypad with Num Lock off types End, PageDown...: only trust it when it types a digit.
	if (fromCode?.[2] && (fromCode[1] === "Digit" || /^[1-9]$/.test(event.key))) return Number(fromCode[2]);
	return /^[1-9]$/.test(event.key) ? Number(event.key) : null;
}

/**
 * Decides what a key does. Escape and the arrows always work; digits and letters
 * only when `shortcuts` is on, and never together with Ctrl, Cmd or Alt.
 */
export function resolveCardKey(
	event: KeyLike,
	suggestionCount: number,
	actions: readonly ActionKey[],
	shortcuts: boolean,
): CardKeyResult | null {
	if (event.key === "Escape") return { type: "close" };
	if (event.key === "ArrowDown") return { type: "move", delta: 1 };
	if (event.key === "ArrowUp") return { type: "move", delta: -1 };
	if (!shortcuts || event.ctrlKey || event.metaKey || event.altKey) return null;

	const digit = digitOf(event);
	if (digit !== null) {
		const index = digit - 1;
		return index < Math.min(suggestionCount, MAX_DIGIT_SHORTCUTS) ? { type: "suggestion", index } : null;
	}
	if (event.key.length === 1) {
		const pressed = event.key.toLowerCase();
		const action = actions.find((candidate) => candidate.key === pressed);
		if (action) return { type: "action", id: action.id };
	}
	return null;
}

export interface Size {
	width: number;
	height: number;
}

/**
 * Where to put the card, in viewport coordinates: just under the clicked point, flipped
 * above it when there is no room below, and always fully inside the viewport.
 */
export function placeCard(
	anchor: { x: number; y: number },
	card: Size,
	viewport: Size,
	margin = 8,
	gap = 14,
): { left: number; top: number } {
	const maxLeft = Math.max(margin, viewport.width - card.width - margin);
	const left = Math.min(Math.max(anchor.x, margin), maxLeft);
	const below = anchor.y + gap;
	const fitsBelow = below + card.height + margin <= viewport.height;
	const above = anchor.y - gap - card.height;
	let top = fitsBelow ? below : above >= margin ? above : Math.max(margin, viewport.height - card.height - margin);
	top = Math.max(margin, top);
	return { left, top };
}
