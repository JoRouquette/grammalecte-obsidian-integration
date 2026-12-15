import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ServerProvider } from "../src/providers/server";
import type { RawGrammarError, RawSpellingError } from "../src/types";
import {
	realFetchHandler,
	requestUrl,
	resetRequestStub,
	setRequestHandler,
	setResponse,
	type RequestUrlParam,
} from "./stubs/obsidian";

// The provider schedules its timeout with `window` timers; in Node `window` is the global object.
vi.stubGlobal("window", globalThis);

const BASE_URL = "https://grammalecte.test:8080";
const options = { grammar: true, spelling: true, gcOptions: {} };

function grammarError(text: string, word: string, extra: Partial<RawGrammarError> = {}): RawGrammarError {
	const nStart = text.indexOf(word);
	return {
		nStart,
		nEnd: nStart + word.length,
		sLineId: "1",
		sRuleId: "test_rule",
		sType: "conj",
		sMessage: "Test message.",
		aSuggestions: ["fix"],
		...extra,
	};
}

function spellingError(text: string, word: string): RawSpellingError {
	const nStart = text.indexOf(word);
	return { nStart, nEnd: nStart + word.length, sValue: word, sType: "WORD" };
}

/** Body of a captured request, decoded as a form. */
function formOf(param: RequestUrlParam): URLSearchParams {
	expect(typeof param.body).toBe("string");
	return new URLSearchParams(param.body as string);
}

function lastCall(): RequestUrlParam {
	const call = requestUrl.mock.calls.at(-1);
	expect(call).toBeDefined();
	return call![0] as RequestUrlParam;
}

describe("ServerProvider with a scripted server", () => {
	const provider = new ServerProvider(BASE_URL, "local");

	it("maps paragraph offsets onto the whole text, empty lines included", async () => {
		const text = "Bonjour.\n\nJ'en aie mare de luii.\n\nFin.";
		setResponse({
			json: {
				data: [
					{
						// Paragraphs split on "\n": "Bonjour.", "", the sentence, "", "Fin."
						iParagraph: 3,
						lGrammarErrors: [grammarError("J'en aie mare de luii.", "mare")],
						lSpellingErrors: [spellingError("J'en aie mare de luii.", "luii")],
					},
					{
						iParagraph: 5,
						lSpellingErrors: [spellingError("Fin.", "Fin")],
					},
				],
			},
		});
		const issues = await provider.check(text, options);
		expect(issues).toHaveLength(3);
		const [grammar, spelling, last] = issues;
		expect(grammar?.kind).toBe("grammar");
		expect(text.slice(grammar!.from, grammar!.to)).toBe("mare");
		expect(grammar?.word).toBe("mare");
		expect(spelling?.kind).toBe("spelling");
		expect(text.slice(spelling!.from, spelling!.to)).toBe("luii");
		expect(text.slice(last!.from, last!.to)).toBe("Fin");
	});

	it("rejects a paragraph index that does not exist in the text", async () => {
		setResponse({
			json: { data: [{ iParagraph: 99, lSpellingErrors: [{ nStart: 0, nEnd: 3, sValue: "abc", sType: "WORD" }] }] },
		});
		await expect(provider.check("abc", options)).rejects.toThrow(/out of range/);
	});

	it("honours the grammar and spelling switches", async () => {
		const text = "J'en aie mare de luii.";
		setResponse({
			json: {
				data: [
					{
						iParagraph: 1,
						lGrammarErrors: [grammarError(text, "mare")],
						lSpellingErrors: [spellingError(text, "luii")],
					},
				],
			},
		});
		const grammarOnly = await provider.check(text, { ...options, spelling: false });
		expect(grammarOnly).toHaveLength(1);
		expect(grammarOnly.every((issue) => issue.kind === "grammar")).toBe(true);

		const spellingOnly = await provider.check(text, { ...options, grammar: false });
		expect(spellingOnly).toHaveLength(1);
		expect(spellingOnly.every((issue) => issue.kind === "spelling")).toBe(true);

		const neither = await provider.check(text, { ...options, grammar: false, spelling: false });
		expect(neither).toEqual([]);
	});

	it("sends the rule options only when some are set", async () => {
		setResponse({ json: { data: [] } });
		await provider.check("Bonjour.", options);
		expect(formOf(lastCall()).has("options")).toBe(false);

		await provider.check("Bonjour.", { ...options, gcOptions: { apos: false, typo: true } });
		const sent = formOf(lastCall()).get("options");
		expect(sent).not.toBeNull();
		expect(JSON.parse(sent!)).toEqual({ apos: false, typo: true });
	});

	it("posts a form to /gc_text/fr with throw disabled", async () => {
		setResponse({ json: { data: [] } });
		await provider.check("Bonjour.", options);
		const call = lastCall();
		expect(call.url).toBe(`${BASE_URL}/gc_text/fr`);
		expect(call.method).toBe("POST");
		expect(call.contentType).toContain("application/x-www-form-urlencoded");
		expect(call.throw).toBe(false);
	});

	it("encodes reserved characters, line breaks and accents in the form body", async () => {
		const text = "Tom & Jerry = 100% été\nÀ la ligne ; + « fin »";
		setResponse({ json: { data: [] } });
		await provider.check(text, options);
		const call = lastCall();
		const raw = call.body as string;
		// The value must not leak any character that would split or corrupt the form.
		expect(raw).toBe(`text=${encodeURIComponent(text)}`);
		expect(raw).not.toMatch(/[\n&]/);
		expect(raw.match(/=/g)).toHaveLength(1);
		expect(formOf(call).get("text")).toBe(text);
	});

	it("rethrows the error reported by the server", async () => {
		setResponse({ json: { error: "Grammalecte exploded" } });
		await expect(provider.check("Bonjour.", options)).rejects.toThrow("Grammalecte exploded");
	});

	it.each([404, 500])("reports an HTTP %i answer", async (status) => {
		setResponse({ status, text: "nope" });
		await expect(provider.check("Bonjour.", options)).rejects.toThrow(
			`${BASE_URL} answered HTTP ${status}.`,
		);
	});

	it("reports a body that is not JSON", async () => {
		setResponse({ status: 200, text: "<html>Not a Grammalecte server</html>" });
		await expect(provider.check("Bonjour.", options)).rejects.toThrow(/did not return JSON/);
	});

	it("reports an unreachable server with a readable message", async () => {
		const unreachable = new ServerProvider("http://127.0.0.1:1", "local");
		setRequestHandler(() => {
			throw new Error("connect ECONNREFUSED 127.0.0.1:1");
		});
		await expect(unreachable.load()).rejects.toThrow(
			"Cannot reach http://127.0.0.1:1: connect ECONNREFUSED 127.0.0.1:1",
		);
	});

	it("refuses to load without a URL", async () => {
		await expect(new ServerProvider("", "remote").load()).rejects.toThrow("No server URL configured.");
		expect(requestUrl).not.toHaveBeenCalled();
	});

	it("reads the server version", async () => {
		setResponse({ json: { program: "grammalecte-fr", version: "2.3.0", data: [] } });
		expect(await provider.version()).toBe("2.3.0");
		setResponse({ json: { data: [] } });
		await expect(provider.version()).rejects.toThrow(/unexpected response/);
	});

	it("asks /suggest/fr for suggestions", async () => {
		setResponse({ json: { suggestions: ["mot", "mots"] } });
		expect(await provider.suggest("mott")).toEqual(["mot", "mots"]);
		const call = lastCall();
		expect(call.url).toBe(`${BASE_URL}/suggest/fr`);
		expect(formOf(call).get("token")).toBe("mott");
	});

	it("returns no suggestions when the server has none", async () => {
		setResponse({ json: {} });
		expect(await provider.suggest("zzz")).toEqual([]);
	});
});

// The tests below need a real Grammalecte server; start one with
// `python3 grammalecte-server.py -p 8080`, or point GRAMMALECTE_SERVER at another
// instance. They complement the scripted tests above and never replace them.
const LIVE_URL = process.env.GRAMMALECTE_SERVER ?? "http://localhost:8080";

async function isReachable(): Promise<boolean> {
	setRequestHandler(realFetchHandler);
	try {
		await new ServerProvider(LIVE_URL, "local").version();
		return true;
	} catch {
		return false;
	} finally {
		resetRequestStub();
	}
}

const reachable = await isReachable();

describe.skipIf(!reachable)("ServerProvider against a real server", () => {
	const provider = new ServerProvider(LIVE_URL, "local");

	beforeAll(() => setRequestHandler(realFetchHandler));
	beforeEach(() => setRequestHandler(realFetchHandler));

	it("maps paragraph offsets onto the whole text", async () => {
		const text = "Bonjour.\nJ'en aie mare de luii.";
		const issues = await provider.check(text, options);
		const marre = issues.find((issue) => issue.suggestions.includes("marre"));
		expect(marre).toBeDefined();
		expect(text.slice(marre!.from, marre!.to)).toBe("mare");
		const unknown = issues.find((issue) => issue.kind === "spelling");
		expect(unknown?.word).toBe("luii");
		expect(text.slice(unknown!.from, unknown!.to)).toBe("luii");
	});

	it("honours the grammar and spelling switches", async () => {
		const text = "J'en aie mare de luii.";
		const grammarOnly = await provider.check(text, { ...options, spelling: false });
		expect(grammarOnly.length).toBeGreaterThan(0);
		expect(grammarOnly.every((issue) => issue.kind === "grammar")).toBe(true);
	});

	it("suggests corrections for an unknown word", async () => {
		expect(await provider.suggest("mott")).toContain("mot");
	});
});
