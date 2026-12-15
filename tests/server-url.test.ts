import { beforeEach, describe, expect, it, vi } from "vitest";

const requestUrl = vi.hoisted(() => vi.fn<(param: { url: string }) => Promise<unknown>>());
vi.mock("obsidian", () => ({ requestUrl }));

// The provider schedules its timeout with `window` timers; in Node `window` is the global object.
vi.stubGlobal("window", globalThis);

import { ServerProvider } from "../src/providers/server";

const okResponse = { status: 200, json: { version: "9.9", data: [] } };

beforeEach(() => {
	requestUrl.mockReset();
	requestUrl.mockResolvedValue(okResponse);
});

describe("ServerProvider URL validation", () => {
	it("reports a missing URL without sending a request", async () => {
		await expect(new ServerProvider("", "remote").check("Bonjour", { grammar: true, spelling: true, gcOptions: {} })).rejects.toThrow(
			"No server URL configured.",
		);
		await expect(new ServerProvider("", "local").load()).rejects.toThrow("No server URL configured.");
		expect(requestUrl).not.toHaveBeenCalled();
	});

	it("never sends to a relative path or a credentialed URL", async () => {
		await expect(new ServerProvider("/gc_text", "remote").version()).rejects.toThrow(/not a valid address/);
		const error = await new ServerProvider("https://me:hunter2@example.org", "remote").version().catch((e: Error) => e);
		expect((error as Error).message).not.toContain("hunter2");
		expect(requestUrl).not.toHaveBeenCalled();
	});

	it("refuses plain http to another host until the user confirms", async () => {
		await expect(new ServerProvider("http://example.org", "remote").version()).rejects.toThrow(/plain HTTP/);
		expect(requestUrl).not.toHaveBeenCalled();
		await expect(new ServerProvider("http://example.org", "remote", true).version()).resolves.toBe("9.9");
		expect(requestUrl).toHaveBeenCalledOnce();
		expect(requestUrl.mock.calls[0]![0].url).toBe("http://example.org/gc_text/fr");
	});

	it("sends to https and loopback http without confirmation", async () => {
		await new ServerProvider("https://example.org/", "remote").version();
		await new ServerProvider("http://localhost:47480", "local").version();
		expect(requestUrl.mock.calls.map((call) => call[0].url)).toEqual([
			"https://example.org/gc_text/fr",
			"http://localhost:47480/gc_text/fr",
		]);
	});

	it("validates on the suggestion path too", async () => {
		await expect(new ServerProvider("http://example.org", "remote").suggest("mott")).rejects.toThrow(/plain HTTP/);
		expect(requestUrl).not.toHaveBeenCalled();
	});
});
