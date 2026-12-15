import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EngineRunner } from "../src/engine/runner";

class FakeWorker {
	static instances: FakeWorker[] = [];
	onmessage: ((event: MessageEvent) => void) | null = null;
	onerror: ((event: ErrorEvent) => void) | null = null;
	terminated = false;
	messages: { id: number; action: string }[] = [];

	constructor(readonly url: string) {
		FakeWorker.instances.push(this);
	}

	postMessage(message: { id: number; action: string }): void {
		this.messages.push(message);
	}

	terminate(): void {
		this.terminated = true;
	}

	reply(id: number, result: unknown): void {
		this.onmessage?.({ data: { id, ok: true, result } } as MessageEvent);
	}
}

beforeEach(() => {
	FakeWorker.instances = [];
	vi.useFakeTimers();
	vi.stubGlobal("window", globalThis);
	vi.stubGlobal("Worker", FakeWorker);
	vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:fake", revokeObjectURL: () => {} }));
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

async function loadedRunner(): Promise<{ runner: EngineRunner; worker: FakeWorker }> {
	const runner = new EngineRunner();
	const loading = runner.load([], {});
	const worker = FakeWorker.instances[0]!;
	worker.reply(worker.messages[0]!.id, "1.0");
	await loading;
	return { runner, worker };
}

describe("EngineRunner", () => {
	it("rejects pending requests when the worker is disposed", async () => {
		const { runner, worker } = await loadedRunner();
		const check = runner.check("Bonjour", { grammar: true, spelling: true, gcOptions: {} });
		const outcome = check.then(
			() => "resolved",
			(error: Error) => error.message,
		);
		runner.unload();
		expect(await outcome).toMatch(/unloaded|stopped/i);
		expect(worker.terminated).toBe(true);
	});

	it("refuses to load after unload", async () => {
		const runner = new EngineRunner();
		runner.unload();
		await expect(runner.load([], {})).rejects.toThrow(/unloaded/i);
		expect(FakeWorker.instances).toHaveLength(0);
	});

	it("times out a check, terminates the worker and reports a readable error", async () => {
		const { runner, worker } = await loadedRunner();
		const check = runner.check("Bonjour", { grammar: true, spelling: true, gcOptions: {} });
		const outcome = check.then(
			() => "resolved",
			(error: Error) => error.message,
		);
		await vi.advanceTimersByTimeAsync(31_000);
		expect(await outcome).toMatch(/did not answer within 30 s/);
		expect(worker.terminated).toBe(true);
		expect(runner.isLoaded).toBe(false);
	});

	it("times out a load that never answers", async () => {
		const runner = new EngineRunner();
		const loading = runner.load([], {});
		const outcome = loading.then(
			() => "resolved",
			(error: Error) => error.message,
		);
		await vi.advanceTimersByTimeAsync(130_000);
		expect(await outcome).toMatch(/could not start.*did not answer/);
		expect(FakeWorker.instances[0]!.terminated).toBe(true);
	});

	it("does not time out a request that is answered in time", async () => {
		const { runner, worker } = await loadedRunner();
		const check = runner.suggest("mott");
		worker.reply(worker.messages[1]!.id, ["mot"]);
		await expect(check).resolves.toEqual(["mot"]);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(worker.terminated).toBe(false);
	});

	it("hands requests to the worker one at a time", async () => {
		const { runner, worker } = await loadedRunner();
		const first = runner.check("Un", { grammar: true, spelling: true, gcOptions: {} });
		const second = runner.suggest("mott");
		expect(worker.messages).toHaveLength(2);
		worker.reply(worker.messages[1]!.id, []);
		await first;
		expect(worker.messages).toHaveLength(3);
		worker.reply(worker.messages[2]!.id, ["mot"]);
		await expect(second).resolves.toEqual(["mot"]);
	});

	it("starts the timeout of a request when the worker receives it, not while it waits", async () => {
		const { runner, worker } = await loadedRunner();
		const first = runner.check("Un long texte", { grammar: true, spelling: true, gcOptions: {} });
		const second = runner.suggest("mott");
		const outcome = second.then(
			() => "resolved",
			(error: Error) => error.message,
		);
		// The check takes 20 s: longer than the 15 s allowed to a suggestion.
		await vi.advanceTimersByTimeAsync(20_000);
		expect(worker.terminated).toBe(false);
		worker.reply(worker.messages[1]!.id, []);
		await first;
		await vi.advanceTimersByTimeAsync(14_000);
		expect(worker.terminated).toBe(false);
		await vi.advanceTimersByTimeAsync(2_000);
		expect(await outcome).toMatch(/did not answer within 15 s/);
		expect(worker.terminated).toBe(true);
	});

	it("rejects the requests still in line when the worker is dropped", async () => {
		const { runner } = await loadedRunner();
		const first = runner.check("Un", { grammar: true, spelling: true, gcOptions: {} });
		const second = runner.suggest("mott");
		const outcomes = Promise.all([first, second].map((p) => p.then(() => "resolved", (error: Error) => error.message)));
		runner.unload();
		expect(await outcomes).toEqual([expect.stringMatching(/unloaded/i), expect.stringMatching(/unloaded/i)]);
	});
});
