/** A change to apply, with offsets relative to the start of the issue range. */
export interface RangeEdit {
	from: number;
	to: number;
	insert: string;
}

/** An edit plus the span that must be plain visible text for it to be safe. */
interface CheckedEdit extends RangeEdit {
	check: [number, number];
}

interface Token {
	text: string;
	start: number;
	end: number;
}

function tokenize(text: string): Token[] {
	return Array.from(text.matchAll(/\S+/g), (m) => ({ text: m[0], start: m.index, end: m.index + m[0].length }));
}

/** Pairs up equal tokens of `a` and `b` (longest common subsequence). */
function align(a: Token[], b: Token[]): [number, number][] {
	const width = b.length + 1;
	const table = new Array<number>((a.length + 1) * width).fill(0);
	const at = (i: number, j: number): number => table[i * width + j] ?? 0;
	for (let i = a.length - 1; i >= 0; i--) {
		for (let j = b.length - 1; j >= 0; j--) {
			table[i * width + j] =
				a[i]?.text === b[j]?.text ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
		}
	}
	const pairs: [number, number][] = [];
	let i = 0;
	let j = 0;
	while (i < a.length && j < b.length) {
		if (a[i]?.text === b[j]?.text) {
			pairs.push([i++, j++]);
		} else if (at(i + 1, j) >= at(i, j + 1)) {
			i++;
		} else {
			j++;
		}
	}
	return pairs;
}

/**
 * Turns "replace the whole range" into the smallest edits that give the same
 * visible words, so Markdown syntax inside the range is never rewritten.
 *
 * `original` is the real document text of the range, `visible` the same range
 * as the checker saw it (syntax blanked, same length) and `replacement` the
 * suggestion. Returns null when an edit would have to touch syntax.
 */
export function planRangeEdits(original: string, visible: string, replacement: string): RangeEdit[] | null {
	if (original.length !== visible.length) return null;
	const oldTokens = tokenize(visible);
	const newTokens = tokenize(replacement);
	if (oldTokens.length === 0 || newTokens.length === 0) return null;

	const edits: CheckedEdit[] = [];
	const pairs: [number, number][] = [...align(oldTokens, newTokens), [oldTokens.length, newTokens.length]];
	let i = 0;
	let j = 0;
	for (const [pi, pj] of pairs) {
		if (i < pi || j < pj) {
			const run = planRun(oldTokens, newTokens, replacement, i, pi, j, pj);
			if (!run) return null;
			edits.push(...run);
		}
		i = pi + 1;
		j = pj + 1;
	}
	// Syntax lives only where the original differs from the visible text: never edit there.
	for (const edit of edits) {
		const [from, to] = edit.check;
		if (original.slice(from, to) !== visible.slice(from, to)) return null;
	}
	return edits.map(({ from, to, insert }) => ({ from, to, insert }));
}

function tokenAt(tokens: Token[], n: number): Token {
	const token = tokens[n];
	if (!token) throw new Error("token index out of range");
	return token;
}

/** One run of changed tokens: old tokens [i, pi) become new tokens [j, pj). */
function planRun(
	oldTokens: Token[],
	newTokens: Token[],
	replacement: string,
	i: number,
	pi: number,
	j: number,
	pj: number,
): CheckedEdit[] | null {
	// Same number of words on both sides: change them one by one, keeping the gaps between them.
	if (pi - i === pj - j && i < pi) {
		return oldTokens.slice(i, pi).map((old, n) => ({
			from: old.start,
			to: old.end,
			insert: tokenAt(newTokens, j + n).text,
			check: [old.start, old.end] as [number, number],
		}));
	}
	const insert = j < pj ? replacement.slice(tokenAt(newTokens, j).start, tokenAt(newTokens, pj - 1).end) : "";
	if (i < pi) {
		const from = tokenAt(oldTokens, i).start;
		const to = tokenAt(oldTokens, pi - 1).end;
		if (j < pj) return [{ from, to, insert, check: [from, to] }];
		// Pure deletion: also drop one neighbouring gap so no double space is left.
		if (pi < oldTokens.length) {
			const next = tokenAt(oldTokens, pi).start;
			return [{ from, to: next, insert: "", check: [from, next] }];
		}
		if (i > 0) {
			const before = tokenAt(oldTokens, i - 1).end;
			return [{ from: before, to, insert: "", check: [before, to] }];
		}
		return null;
	}
	// Pure insertion between two kept tokens, or at one end of the range.
	if (i > 0) {
		const at = tokenAt(oldTokens, i - 1).end;
		const next = i < oldTokens.length ? tokenAt(oldTokens, i).start : at;
		return [{ from: at, to: at, insert: ` ${insert}`, check: [at, next] }];
	}
	const at = tokenAt(oldTokens, 0).start;
	return [{ from: at, to: at, insert: `${insert} `, check: [0, at] }];
}
