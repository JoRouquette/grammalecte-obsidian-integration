import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const installed = vi.hoisted(() => ({
	release: null as null | (() => void),
}));

vi.mock("../src/engine/installer", () => ({
	readVerifiedEngine: () =>
		new Promise<Record<string, Uint8Array>>((resolve) => {
			// Every engine file reads as an empty one.
			installed.release = () => resolve(new Proxy({}, { get: () => new Uint8Array() }));
		}),
}));

import { ENGINE_CHECK_TIMEOUT_MS } from "../src/engine/runner";
import { JsProvider } from "../src/providers/js";
import { ENGINE_SCRIPTS } from "../src/engine/files";

function releaseInstall(): void {
	installed.release?.();
}

let workers = 0;
/** When true, "check" requests are never answered. */
let hangChecks = false;
/** When true, "load" requests are never answered. */
let hangLoads = false;

class FakeWorker {
	onmessage: ((event: MessageEvent) => void) | null = null;
	onerror: unknown = null;
	constructor() {
		workers++;
	}
	postMessage(message: { id: number; action: string }): void {
		if (message.action === "check" && hangChecks) return;
		if (message.action === "load" && hangLoads) return;
		const result = message.action === "load" ? "1.0" : [];
		queueMicrotask(() => this.onmessage?.({ data: { id: message.id, ok: true, result } } as MessageEvent));
	}
	terminate(): void {}
}

beforeEach(() => {
	workers = 0;
	hangChecks = false;
	hangLoads = false;
	installed.release = null;
	vi.stubGlobal("window", globalThis);
	vi.stubGlobal("Worker", FakeWorker);
	vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:fake", revokeObjectURL: () => {} }));
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("JsProvider", () => {
	it("gives the worker the dictionary builder when the engine holds it", async () => {
		const posted = vi.spyOn(FakeWorker.prototype, "postMessage");
		const load = new JsProvider({} as never).load();
		await vi.waitFor(() => expect(installed.release).not.toBeNull());
		releaseInstall();
		await load;
		const message = posted.mock.calls[0]![0] as unknown as { sources: string[] };
		expect(message.sources).toHaveLength(ENGINE_SCRIPTS.length + 2); // the builder and the glue
		posted.mockRestore();
	});

	it("does not start a worker when unloaded while the engine files are being verified", async () => {
		const provider = new JsProvider({} as never);
		const check = provider.load().then(
			() => "resolved",
			(error: Error) => error.message,
		);
		await vi.waitFor(() => expect(installed.release).not.toBeNull());
		provider.unload();
		releaseInstall();
		expect(await check).toMatch(/unloaded/i);
		expect(workers).toBe(0);
	});

	it("leaves no worker behind when unloaded while the engine is loading", async () => {
		hangLoads = true;
		const provider = new JsProvider({} as never);
		const load = provider.load().then(
			() => "resolved",
			(error: Error) => error.message,
		);
		await vi.waitFor(() => expect(installed.release).not.toBeNull());
		releaseInstall();
		await vi.waitFor(() => expect(workers).toBe(1));
		provider.unload();
		expect(await load).toMatch(/unloaded/i);
		expect(provider.describe()).toContain("Bundled JavaScript engine");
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
