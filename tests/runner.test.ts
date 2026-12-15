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
});
