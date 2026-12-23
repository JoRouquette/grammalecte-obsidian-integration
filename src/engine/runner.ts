import { ENGINE_GLUE, ENGINE_WORKER } from "./glue";

export interface EngineCheckOptions {
	grammar: boolean;
	spelling: boolean;
	gcOptions: Record<string, boolean>;
	words?: [string, string, string][];
}

export interface EngineParagraphResult {
	offset: number;
	grammar: unknown[];
	spelling: unknown[];
}

/** Loading parses the whole dictionary, which can be slow on mobile. */
export const ENGINE_LOAD_TIMEOUT_MS = 120_000;
export const ENGINE_CHECK_TIMEOUT_MS = 30_000;
export const ENGINE_SUGGEST_TIMEOUT_MS = 15_000;

const UNLOADED_MESSAGE = "The Grammalecte engine was unloaded.";

interface Pending {
	resolve: (value: unknown) => void;
	reject: (error: Error) => void;
	/** Set when the request is handed to the worker, not while it waits in line. */
	timer: number | null;
}

interface Queued {
	id: number;
	message: Record<string, unknown>;
	timeoutMs: number;
}

/**
 * Runs the Grammalecte JavaScript engine inside a Web Worker built from a blob,
 * so checking never blocks the interface.
 *
 * The worker handles one request at a time. Requests wait in a queue on this
 * side and are handed over one by one, so a timeout measures the time the worker
 * spent on a request, never the time the request spent waiting behind another.
 */
export class EngineRunner {
	private worker: Worker | null = null;
	private workerUrl: string | null = null;
	private pending = new Map<number, Pending>();
	private queue: Queued[] = [];
	private inFlight: number | null = null;
	private nextId = 1;
	private disposed = false;
	version = "unknown";

	/** True when the engine is loaded and ready. */
	get isLoaded(): boolean {
		return this.worker !== null;
	}

	async load(sources: string[], data: Record<string, string>): Promise<void> {
		if (this.disposed) throw new Error(UNLOADED_MESSAGE);
		const body = [...sources, ENGINE_GLUE];
		try {
			await this.loadInWorker(body, data);
		} catch (error) {
			this.disposeWorker();
			const reason = error instanceof Error ? error.message : String(error);
			throw new Error(
				`The Grammalecte engine could not start (${reason}). Try a Grammalecte server instead.`,
			);
		}
	}

	private loadInWorker(body: string[], data: Record<string, string>): Promise<void> {
		const blob = new Blob([ENGINE_WORKER], { type: "text/javascript" });
		this.workerUrl = URL.createObjectURL(blob);
		const worker = new Worker(this.workerUrl);
		this.worker = worker;
		worker.onmessage = (event: MessageEvent) => this.onWorkerMessage(event);
		worker.onerror = (event) => {
			if (this.worker !== worker) return;
			this.disposeWorker(event.message || "Grammalecte worker failed.");
		};
		return this.post<string>("load", { sources: body, data }, ENGINE_LOAD_TIMEOUT_MS).then((version) => {
			this.version = version;
		});
	}

	private onWorkerMessage(event: MessageEvent): void {
		const { id, ok, result, error } = event.data as {
			id: number;
			ok: boolean;
			result: unknown;
			error?: string;
		};
		const pending = this.take(id);
		if (!pending) return;
		if (ok) pending.resolve(result);
		else pending.reject(new Error(error ?? "Grammalecte engine error."));
	}

	/** Removes a pending request and stops its timer; the next queued request goes to the worker. */
	private take(id: number): Pending | undefined {
		const pending = this.pending.get(id);
		if (!pending) return undefined;
		this.pending.delete(id);
		if (pending.timer !== null) window.clearTimeout(pending.timer);
		if (this.inFlight === id) {
			this.inFlight = null;
			this.pump();
		}
		return pending;
	}

	private post<T>(action: string, payload: Record<string, unknown>, timeoutMs: number): Promise<T> {
		if (!this.worker) return Promise.reject(new Error("Grammalecte worker is not running."));
		const id = this.nextId++;
		return new Promise<T>((resolve, reject) => {
			this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer: null });
			this.queue.push({ id, message: { id, action, ...payload }, timeoutMs });
			this.pump();
		});
	}

	/** Hands the next queued request to the worker, when it is idle. */
	private pump(): void {
		const worker = this.worker;
		if (!worker || this.inFlight !== null) return;
		const next = this.queue.shift();
		if (!next) return;
		const pending = this.pending.get(next.id);
		if (!pending) {
			this.pump();
			return;
		}
		this.inFlight = next.id;
		pending.timer = window.setTimeout(() => {
			// A worker that stopped answering is not trusted again: drop it, and
			// the provider starts a fresh one on the next call.
			if (this.pending.has(next.id)) {
				this.disposeWorker(`The Grammalecte engine did not answer within ${next.timeoutMs / 1000} s.`);
			}
		}, next.timeoutMs);
		try {
			worker.postMessage(next.message);
		} catch (error) {
			const failed = this.take(next.id);
			failed?.reject(error instanceof Error ? error : new Error(String(error)));
		}
	}

	check(text: string, options: EngineCheckOptions): Promise<EngineParagraphResult[]> {
		return this.post<EngineParagraphResult[]>("check", { text, options }, ENGINE_CHECK_TIMEOUT_MS);
	}

	suggest(word: string): Promise<string[]> {
		return this.post<string[]>("suggest", { word }, ENGINE_SUGGEST_TIMEOUT_MS);
	}

	/** Stops the engine for good: a runner cannot be loaded again afterwards. */
	unload(): void {
		this.disposed = true;
		this.disposeWorker(UNLOADED_MESSAGE);
	}

	private disposeWorker(reason = "The Grammalecte engine was stopped."): void {
		this.worker?.terminate();
		this.worker = null;
		if (this.workerUrl) {
			URL.revokeObjectURL(this.workerUrl);
			this.workerUrl = null;
		}
		const pending = [...this.pending.values()];
		this.pending.clear();
		this.queue = [];
		this.inFlight = null;
		const error = new Error(reason);
		for (const request of pending) {
			if (request.timer !== null) window.clearTimeout(request.timer);
			request.reject(error);
		}
	}
}
