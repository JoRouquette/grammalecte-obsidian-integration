import { describe, expect, it, vi } from "vitest";
import { ENGINE_WORKER } from "../src/engine/glue";

type Handler = (event: { data: unknown }) => void;

function bootWorker() {
	const blockedNames = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts"];
	const original = vi.fn();
	const fakeSelf: Record<string, unknown> = {
		postMessage: vi.fn(),
		navigator: { sendBeacon: original },
	};
	for (const name of blockedNames) fakeSelf[name] = original;
	new Function("self", ENGINE_WORKER)(fakeSelf);
	return { fakeSelf, original, blockedNames };
}

describe("engine worker bootstrap", () => {
	it("replaces network entry points before any engine code runs", () => {
		const { fakeSelf, original, blockedNames } = bootWorker();
		for (const name of blockedNames) {
			expect(() => (fakeSelf[name] as () => void)()).toThrow(/Network access is disabled/);
		}
		const navigator = fakeSelf.navigator as { sendBeacon: () => void };
		expect(() => navigator.sendBeacon()).toThrow(/Network access is disabled/);
		expect(original).not.toHaveBeenCalled();
	});

	it("cannot be restored by assignment", () => {
		const { fakeSelf } = bootWorker();
		expect(() => {
			fakeSelf.fetch = () => "restored";
		}).toThrow(TypeError);
		expect(() => (fakeSelf.fetch as () => void)()).toThrow(/Network access is disabled/);
	});

	it("hands engine code a scope where the network is already blocked", () => {
		const { fakeSelf } = bootWorker();
		const source =
			'return { init: function () { try { self.fetch("https://example.org"); return "leaked"; } catch (e) { return "blocked"; } } };';
		(fakeSelf.onmessage as Handler)({ data: { id: 1, action: "load", sources: [source], data: {} } });
		expect(fakeSelf.postMessage).toHaveBeenCalledWith({ id: 1, ok: true, result: "blocked" });
	});
});
