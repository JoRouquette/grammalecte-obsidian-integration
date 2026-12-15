import { describe, expect, it } from "vitest";
import {
	Notice,
	notices,
	requestUrl,
	setRequestHandler,
	setResponse,
} from "./stubs/obsidian";

describe("obsidian stub", () => {
	it("throws on HTTP errors unless throw is false", async () => {
		setResponse({ status: 500, text: "boom" });
		await expect(requestUrl({ url: "http://x.test/" })).rejects.toThrow(/500/);
		const response = await requestUrl({ url: "http://x.test/", throw: false });
		expect(response.status).toBe(500);
		expect(response.text).toBe("boom");
	});

	it("serves json, text and arrayBuffer", async () => {
		setResponse({ json: { a: 1 } });
		const response = await requestUrl({ url: "http://x.test/" });
		expect(response.json).toEqual({ a: 1 });
		expect(response.text).toBe('{"a":1}');
		expect(new TextDecoder().decode(response.arrayBuffer)).toBe('{"a":1}');
	});

	it("throws from json when the body is not JSON", async () => {
		setResponse({ text: "plain" });
		const response = await requestUrl({ url: "http://x.test/" });
		expect(() => response.json).toThrow();
	});

	it("lets the handler see the request", async () => {
		setRequestHandler((param) => ({ text: `${param.method}:${param.url}` }));
		const response = await requestUrl({ url: "http://x.test/a", method: "POST" });
		expect(response.text).toBe("POST:http://x.test/a");
	});

	it("fails loudly when no handler is configured", async () => {
		await expect(requestUrl({ url: "http://x.test/" })).rejects.toThrow(/No request handler/);
	});

	it("records notices", () => {
		const message = "grammar check failed";
		new Notice(message);
		expect(notices).toEqual([message]);
	});

	it("is reset between tests", () => {
		expect(notices).toEqual([]);
		expect(requestUrl).not.toHaveBeenCalled();
	});

	it("lets the plugin modules be imported", async () => {
		const main = await import("../src/main");
		const checker = await import("../src/checker");
		const settingsTab = await import("../src/ui/settingsTab");
		expect(typeof main.default).toBe("function");
		expect(typeof checker.Checker).toBe("function");
		expect(typeof settingsTab.GrammalecteSettingTab).toBe("function");
	});
});
