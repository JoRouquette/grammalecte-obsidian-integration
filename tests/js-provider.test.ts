import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const installed = vi.hoisted(() => ({
	release: null as null | ((value: boolean) => void),
}));

vi.mock("../src/engine/installer", () => ({
	isEngineInstalled: () =>
		new Promise<boolean>((resolve) => {
			installed.release = resolve;
		}),
	enginePath: (_plugin: unknown, file: string) => file,
}));

import { ENGINE_CHECK_TIMEOUT_MS } from "../src/engine/runner";
import { JsProvider } from "../src/providers/js";

function releaseInstall(): void {
	installed.release?.(true);
}

let workers = 0;
/** When true, "check" requests are never answered. */
let hangChecks = false;

class FakeWorker {
	onmessage: ((event: MessageEvent) => void) | null = null;
	onerror: unknown = null;
	constructor() {
		workers++;
	}
	postMessage(message: { id: number; action: string }): void {
		if (message.action === "check" && hangChecks) return;
		const result = message.action === "load" ? "1.0" : [];
		queueMicrotask(() => this.onmessage?.({ data: { id: message.id, ok: true, result } } as MessageEvent));
	}
	terminate(): void {}
}

beforeEach(() => {
	workers = 0;
	hangChecks = false;
	installed.release = null;
	vi.stubGlobal("window", globalThis);
	vi.stubGlobal("Worker", FakeWorker);
	vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:fake", revokeObjectURL: () => {} }));
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("JsProvider", () => {
	it("does not leave an orphan worker when unloaded while loading", async () => {
		let releaseRead: () => void = () => {};
		const read = vi.fn(
			() =>
				new Promise<string>((resolve) => {
					releaseRead = () => resolve("");
				}),
		);
		const plugin = { app: { vault: { adapter: { read } } } };
		const provider = new JsProvider(plugin as never);
		const check = provider.load().then(
			() => "resolved",
			(error: Error) => error.message,
		);
		await vi.waitFor(() => expect(installed.release).not.toBeNull());
		releaseInstall();
		await vi.waitFor(() => expect(read).toHaveBeenCalled());
		provider.unload();
		releaseRead();
		expect(await check).toMatch(/unloaded/i);
		expect(read).toHaveBeenCalledTimes(1);
		expect(workers).toBe(0);
	});

	it("stops before reading files when unloaded during the install check", async () => {
		const read = vi.fn(() => Promise.resolve(""));
		const provider = new JsProvider({ app: { vault: { adapter: { read } } } } as never);
		const check = provider.load().then(
			() => "resolved",
			(error: Error) => error.message,
		);
		await vi.waitFor(() => expect(installed.release).not.toBeNull());
		provider.unload();
		releaseInstall();
		expect(await check).toMatch(/unloaded/i);
		expect(read).not.toHaveBeenCalled();
		expect(workers).toBe(0);
	});

	it("refuses to load again after unload", async () => {
		const provider = new JsProvider({ app: { vault: { adapter: { read: vi.fn() } } } } as never);
		provider.unload();
		await expect(provider.load()).rejects.toThrow(/unloaded/i);
	});

	it("starts a new worker on the call that follows a timeout", async () => {
		vi.useFakeTimers();
		try {
			const read = vi.fn(() => Promise.resolve(""));
			const provider = new JsProvider({ app: { vault: { adapter: { read } } } } as never);
			const options = { grammar: true, spelling: true, gcOptions: {} };

			hangChecks = true;
			const first = provider.check("Bonjour", options).then(
				() => "resolved",
				(error: Error) => error.message,
			);
			await vi.waitFor(() => expect(installed.release).not.toBeNull());
			releaseInstall();
			await vi.advanceTimersByTimeAsync(ENGINE_CHECK_TIMEOUT_MS + 1_000);
			expect(await first).toMatch(/did not answer/);
			expect(workers).toBe(1);

			hangChecks = false;
			installed.release = null;
			const second = provider.check("Bonjour", options);
			await vi.waitFor(() => expect(installed.release).not.toBeNull());
			releaseInstall();
			await expect(second).resolves.toEqual([]);
			expect(workers).toBe(2);
		} finally {
			vi.useRealTimers();
		}
	});
});
