import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { debounce } from "../src/debounce";

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal("window", globalThis);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("debounce", () => {
	it("runs once after a burst of calls", () => {
		const fn = vi.fn();
		const debounced = debounce(fn, 300);
		debounced.call();
		vi.advanceTimersByTime(200);
		debounced.call();
		vi.advanceTimersByTime(200);
		expect(fn).not.toHaveBeenCalled();
		vi.advanceTimersByTime(100);
		expect(fn).toHaveBeenCalledTimes(1);
	});

	it("can be cancelled", () => {
		const fn = vi.fn();
		const debounced = debounce(fn, 300);
		debounced.call();
		debounced.cancel();
		vi.advanceTimersByTime(1000);
		expect(fn).not.toHaveBeenCalled();
	});
});
