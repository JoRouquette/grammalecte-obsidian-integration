import { beforeEach, describe, expect, it, vi } from "vitest";

const notice = vi.hoisted(() => vi.fn());
const createProvider = vi.hoisted(() => vi.fn());

vi.mock("obsidian", () => ({ Notice: notice }));
vi.mock("../src/editor/extension", () => ({
	setIssuesEffect: { of: (value: unknown) => ({ kind: "set", value }) },
	clearIssuesEffect: { of: () => ({ kind: "clear" }) },
}));
vi.mock("../src/providers", () => ({ createProvider }));

import { Checker } from "../src/checker";
import type { Issue, Provider } from "../src/types";
import { wordKey } from "../src/dictionary/format";

function issue(overrides: Partial<Issue>): Issue {
	return { from: 0, to: 1, kind: "grammar", message: "m", suggestions: [], ruleId: "r", word: "w", ...overrides };
}

interface Deferred<T> {
	promise: Promise<T>;
	resolve: (value: T) => void;
	reject: (error: Error) => void;
}

function deferred<T>(): Deferred<T> {
	let resolve!: (value: T) => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

/** A provider whose `check` calls are answered by the test, one at a time. */
function controlledProvider() {
	const calls: { text: string; result: Deferred<Issue[]> }[] = [];
	const provider = {
		id: "fake",
		describe: () => "fake",
		load: vi.fn(),
		unload: vi.fn(),
		suggest: vi.fn(),
		check: vi.fn((text: string) => {
			const result = deferred<Issue[]>();
			calls.push({ text, result });
			return result.promise;
		}),
	};
	return { provider: provider as unknown as Provider, calls };
}

function fakePlugin(overrides: Record<string, unknown> = {}) {
	return {
		dictionary: {
			keys: async () => new Set(((overrides.ignoredWords ?? []) as string[]).map(wordKey)),
		},
		settings: {
			ignoreMarkdownSyntax: false,
			ignorePhonetics: false,
			ignoredPatterns: [],
			checkGrammar: true,
			checkSpelling: true,
			checkAsYouType: false,
			gcOptions: {},
			ignoredRules: [] as string[],
			ignoredWords: [] as string[],
			maxTextLength: 1000,
			...overrides,
		},
		setStatus: vi.fn(),
		notifyIssuesChanged: vi.fn(),
	};
}

function fakeView(initial: string) {
	const view = {
		text: initial,
		dispatch: vi.fn(),
		state: { doc: { toString: () => view.text } },
	};
	return view;
}

/** Lets every chained promise settle. */
async function flush(): Promise<void> {
	for (let i = 0; i < 20; i++) await Promise.resolve();
}

beforeEach(() => {
	notice.mockReset();
	createProvider.mockReset();
});

describe("Checker.check filtering", () => {
	it("applies ignored words to spelling errors only", async () => {
		const provider = {
			check: vi.fn(() =>
				Promise.resolve([
					issue({ kind: "grammar", from: 0, to: 7, ruleId: "g1" }),
					issue({ kind: "spelling", from: 8, to: 15, ruleId: "spelling" }),
					issue({ kind: "spelling", from: 16, to: 21, ruleId: "spelling" }),
				]),
			),
			unload: vi.fn(),
		};
		createProvider.mockReturnValue(provider);
		const checker = new Checker(fakePlugin({ ignoredWords: ["Bonjour"] }) as never);
		// The word of each issue is read from the document text, at the issue range.
		const result = await checker.check("Bonjour bonjour autre");
		expect(result.map((i) => `${i.kind}:${i.word}`)).toEqual(["grammar:Bonjour", "spelling:autre"]);
	});

	it("filters grammar errors by rule", async () => {
		createProvider.mockReturnValue({
			check: () => Promise.resolve([issue({ ruleId: "skip" }), issue({ ruleId: "keep" })]),
			unload: vi.fn(),
		});
		const checker = new Checker(fakePlugin({ ignoredRules: ["skip"] }) as never);
		expect((await checker.check("texte")).map((i) => i.ruleId)).toEqual(["keep"]);
	});
});

describe("Checker and the typed words", () => {
	const words = [["flurme", "flurme", ":N:f:s/*"]];

	it.each([
		["js", words],
		["server", undefined],
	])("with the %s provider", async (provider, sent) => {
		const check = vi.fn((_text: string, _options: { words?: unknown }) => Promise.resolve([]));
		createProvider.mockReturnValue({ check, unload: vi.fn() });
		const plugin = fakePlugin({ provider });
		Object.assign(plugin.dictionary, { engineWords: async () => words });
		await new Checker(plugin as never).check("texte");
		expect(check.mock.calls[0]![1].words).toEqual(sent);
	});
});

describe("Checker masking guard", () => {
	it("drops a suggestion whose range reaches into masked text", async () => {
		createProvider.mockReturnValue({
			check: () =>
				Promise.resolve([
					issue({ from: 0, to: 19, ruleId: "spans-link" }),
					issue({ from: 16, to: 19, ruleId: "after-link" }),
				]),
			unload: vi.fn(),
		});
		const checker = new Checker(fakePlugin({ ignoreMarkdownSyntax: true }) as never);
		const result = await checker.check("Les [[maisons]] est");
		expect(result.map((i) => i.ruleId)).toEqual(["after-link"]);
	});

	it("keeps a suggestion that only crosses emphasis markers", async () => {
		createProvider.mockReturnValue({
			check: () => Promise.resolve([issue({ from: 3, to: 14, ruleId: "bold" })]),
			unload: vi.fn(),
		});
		const checker = new Checker(fakePlugin({ ignoreMarkdownSyntax: true }) as never);
		expect((await checker.check("un **grand** chat")).map((i) => i.ruleId)).toEqual(["bold"]);
	});

	it.each([
		["a heading marker", "# Titre fautif", 5],
		["a quote marker", "> citation fautive", 5],
		["a table pipe", "a | b fautif", 5],
		["a list marker", "- item fautif", 5],
	])("drops an issue whose range reaches %s", async (_name, text, to) => {
		createProvider.mockReturnValue({
			check: () => Promise.resolve([issue({ from: 0, to, ruleId: "reaches-syntax" })]),
			unload: vi.fn(),
		});
		const checker = new Checker(fakePlugin({ ignoreMarkdownSyntax: true }) as never);
		expect(await checker.check(text)).toEqual([]);
	});

	it("stays silent when the provider is replaced while a suggestion is pending", async () => {
		const pending = deferred<string[]>();
		createProvider.mockReturnValue({ suggest: vi.fn(() => pending.promise), unload: vi.fn() });
		const checker = new Checker(fakePlugin() as never);
		const result = checker.suggest("mot");
		checker.reload();
		notice.mockClear();
		pending.reject(new Error("The Grammalecte engine was unloaded."));
		expect(await result).toEqual([]);
		expect(notice).not.toHaveBeenCalled();
	});
	it("does not recreate a provider once unloaded", async () => {
		createProvider.mockReturnValue({ suggest: vi.fn(() => Promise.resolve(["x"])), unload: vi.fn() });
		const checker = new Checker(fakePlugin() as never);
		checker.unload();
		createProvider.mockClear();
		expect(await checker.suggest("mot")).toEqual([]);
		expect(createProvider).not.toHaveBeenCalled();
	});
});

describe("Checker.clearView", () => {
	it("cancels a check that was waiting behind the running one", async () => {
		const { provider, calls } = controlledProvider();
		createProvider.mockReturnValue(provider);
		const plugin = fakePlugin({ checkAsYouType: true });
		const checker = new Checker(plugin as never);
		const view = fakeView("a");

		const first = checker.checkView(view as never);
		await flush();
		const second = checker.checkView(view as never);
		checker.clearView(view as never);
		calls[0]!.result.resolve([issue({})]);
		await Promise.all([first, second]);
		await flush();

		expect(calls).toHaveLength(1);
		expect(view.dispatch).toHaveBeenCalledTimes(1);
		expect(view.dispatch).toHaveBeenCalledWith({ effects: { kind: "clear" } });
	});
});

describe("Checker.checkView scheduling", () => {
	it("runs one check in flight plus one pending, and the last request wins", async () => {
		const { provider, calls } = controlledProvider();
		createProvider.mockReturnValue(provider);
		const plugin = fakePlugin();
		const checker = new Checker(plugin as never);
		const view = fakeView("a");

		const first = checker.checkView(view as never);
		view.text = "b";
		const second = checker.checkView(view as never);
		view.text = "c";
		const third = checker.checkView(view as never);
		await flush();
		expect(calls).toHaveLength(1);

		calls[0]!.result.resolve([]);
		await flush();
		expect(calls).toHaveLength(2);
		expect(calls[1]!.text).toBe("c");
		calls[1]!.result.resolve([issue({ from: 0, to: 1 })]);
		await Promise.all([first, second, third]);

		expect(calls).toHaveLength(2);
		expect(view.dispatch).toHaveBeenCalledTimes(1);
		expect(plugin.setStatus).toHaveBeenLastCalledWith(1, false, undefined, false, expect.any(Object));
	});

	it("does not wait behind a check that failed", async () => {
		const { provider, calls } = controlledProvider();
		createProvider.mockReturnValue(provider);
		const checker = new Checker(fakePlugin() as never);
		const view = fakeView("a");

		const first = checker.checkView(view as never);
		const second = checker.checkView(view as never);
		await flush();
		calls[0]!.result.reject(new Error("did not answer within 15 s."));
		await flush();
		expect(calls).toHaveLength(2);
		calls[1]!.result.resolve([]);
		await Promise.all([first, second]);
		expect(view.dispatch).toHaveBeenCalledTimes(1);
	});

	it("drops an in-flight check on reload and starts the next one at once", async () => {
		const { provider: oldProvider, calls: oldCalls } = controlledProvider();
		const { provider: newProvider, calls: newCalls } = controlledProvider();
		createProvider.mockReturnValueOnce(oldProvider).mockReturnValueOnce(newProvider);
		const plugin = fakePlugin();
		const checker = new Checker(plugin as never);
		const view = fakeView("a");

		const stale = checker.checkView(view as never);
		await flush();
		checker.reload();
		const fresh = checker.checkView(view as never);
		await flush();
		expect(newCalls).toHaveLength(1);

		newCalls[0]!.result.resolve([issue({})]);
		await fresh;
		expect(view.dispatch).toHaveBeenCalledTimes(1);

		// The old provider finally fails: nothing is reported for the stale run.
		oldCalls[0]!.result.reject(new Error("The Grammalecte engine was unloaded."));
		await stale;
		expect(notice).not.toHaveBeenCalled();
		expect(plugin.setStatus).not.toHaveBeenCalledWith(null, false, expect.any(String));
		expect(view.dispatch).toHaveBeenCalledTimes(1);
	});
});

describe("Checker.checkView stale results", () => {
	it("leaves the status bar idle when a result is dropped while typing as you go", async () => {
		const { provider, calls } = controlledProvider();
		createProvider.mockReturnValue(provider);
		const plugin = fakePlugin({ checkAsYouType: true });
		const checker = new Checker(plugin as never);
		const view = fakeView("a");

		const run = checker.checkView(view as never);
		await flush();
		view.text = "ab";
		calls[0]!.result.resolve([issue({})]);
		await run;

		expect(view.dispatch).not.toHaveBeenCalled();
		expect(plugin.setStatus).toHaveBeenLastCalledWith(null);
		// A dropped result is not a failure: there is simply no outcome for the new text.
		expect(checker.lastOutcome(view as never)).toBeUndefined();
		// The debounced check scheduled by the editor handles the new text.
		expect(calls).toHaveLength(1);
	});

	it("re-checks the new text when a manual check result is dropped", async () => {
		const { provider, calls } = controlledProvider();
		createProvider.mockReturnValue(provider);
		const plugin = fakePlugin({ checkAsYouType: false });
		const checker = new Checker(plugin as never);
		const view = fakeView("a");

		const run = checker.checkView(view as never, true);
		await flush();
		view.text = "ab";
		calls[0]!.result.resolve([issue({})]);
		await flush();

		expect(view.dispatch).not.toHaveBeenCalled();
		expect(plugin.setStatus).toHaveBeenLastCalledWith(null, false, undefined, true);
		expect(calls).toHaveLength(2);
		expect(calls[1]!.text).toBe("ab");

		calls[1]!.result.resolve([]);
		await run;
		expect(view.dispatch).toHaveBeenCalledTimes(1);
		expect(plugin.setStatus).toHaveBeenLastCalledWith(0, false, undefined, false, { grammar: 0, spelling: 0 });
	});
});

describe("Checker.lastOutcome", () => {
	it("is up to date when the plugin is told the issues changed", async () => {
		const { provider, calls } = controlledProvider();
		createProvider.mockReturnValue(provider);
		const plugin = fakePlugin();
		const checker = new Checker(plugin as never);
		const view = fakeView("a");
		const seen: unknown[] = [];
		plugin.notifyIssuesChanged.mockImplementation(() => seen.push(checker.lastOutcome(view as never)));
		const done = checker.checkView(view as never);
		await flush();
		calls[0]!.result.resolve([]);
		await done;
		expect(seen).toEqual([{ ok: true, truncated: false }]);
	});

	it("forgets the outcome when the highlights are cleared", async () => {
		const { provider, calls } = controlledProvider();
		createProvider.mockReturnValue(provider);
		const checker = new Checker(fakePlugin() as never);
		const view = fakeView("a");
		const done = checker.checkView(view as never);
		await flush();
		calls[0]!.result.resolve([]);
		await done;
		checker.clearView(view as never);
		expect(checker.lastOutcome(view as never)).toBeUndefined();
	});

	it("is ok after a check that painted its result", async () => {
		const { provider, calls } = controlledProvider();
		createProvider.mockReturnValue(provider);
		const checker = new Checker(fakePlugin() as never);
		const view = fakeView("a");
		const done = checker.checkView(view as never);
		await flush();
		calls[0]!.result.resolve([]);
		await done;
		expect(checker.lastOutcome(view as never)).toEqual({ ok: true, truncated: false });
	});

	it("reports a truncated note", async () => {
		const { provider, calls } = controlledProvider();
		createProvider.mockReturnValue(provider);
		const checker = new Checker(fakePlugin({ maxTextLength: 3 }) as never);
		const view = fakeView("abcdefgh");
		const done = checker.checkView(view as never);
		await flush();
		calls[0]!.result.resolve([]);
		await done;
		expect(checker.lastOutcome(view as never)?.truncated).toBe(true);
	});

	it("is not ok after a failed check, and forgetOutcome clears it", async () => {
		const { provider, calls } = controlledProvider();
		createProvider.mockReturnValue(provider);
		const checker = new Checker(fakePlugin() as never);
		const view = fakeView("a");
		const done = checker.checkView(view as never);
		await flush();
		calls[0]!.result.reject(new Error("down"));
		await done;
		expect(checker.lastOutcome(view as never)?.ok).toBe(false);
		checker.forgetOutcome(view as never);
		expect(checker.lastOutcome(view as never)).toBeUndefined();
	});

	it("has no outcome when the document changed during the check", async () => {
		const { provider, calls } = controlledProvider();
		createProvider.mockReturnValue(provider);
		const checker = new Checker(fakePlugin({ checkAsYouType: true }) as never);
		const view = fakeView("a");
		const done = checker.checkView(view as never);
		await flush();
		view.text = "ab";
		calls[0]!.result.resolve([issue({})]);
		await done;
		expect(checker.lastOutcome(view as never)).toBeUndefined();
		expect(view.dispatch).not.toHaveBeenCalled();
	});

	it("is not overwritten by the late failure of a check dropped by a reload", async () => {
		const { provider: oldProvider, calls: oldCalls } = controlledProvider();
		const { provider: newProvider, calls: newCalls } = controlledProvider();
		createProvider.mockReturnValueOnce(oldProvider).mockReturnValueOnce(newProvider);
		const checker = new Checker(fakePlugin() as never);
		const view = fakeView("a");
		void checker.checkView(view as never);
		await flush();
		checker.reload();
		const fresh = checker.checkView(view as never);
		await flush();
		newCalls[0]!.result.resolve([]);
		await fresh;
		oldCalls[0]!.result.reject(new Error("unloaded"));
		await flush();
		expect(checker.lastOutcome(view as never)?.ok).toBe(true);
	});
});

describe("Checker phonetic and pattern masking", () => {
	const text = "La prononciation /likɔtʃe/ est faute ici";
	const transcription = text.indexOf("/likɔtʃe/");
	const word = text.indexOf("ici");

	function provide() {
		createProvider.mockReturnValue({
			check: () =>
				Promise.resolve([
					issue({ from: transcription + 1, to: transcription + 8, ruleId: "in-transcription" }),
					issue({ from: word, to: word + 3, ruleId: "outside" }),
				]),
			unload: vi.fn(),
		});
	}

	it("drops an issue inside a phonetic transcription when the setting is on", async () => {
		provide();
		const checker = new Checker(fakePlugin({ ignorePhonetics: true }) as never);
		expect((await checker.check(text)).map((i) => i.ruleId)).toEqual(["outside"]);
	});

	it("keeps it when the setting is off", async () => {
		provide();
		const checker = new Checker(fakePlugin({ ignorePhonetics: false }) as never);
		expect((await checker.check(text)).map((i) => i.ruleId)).toEqual(["in-transcription", "outside"]);
	});

	it("drops an issue covered by a user pattern", async () => {
		provide();
		const checker = new Checker(fakePlugin({ ignoredPatterns: ["ici"] }) as never);
		expect((await checker.check(text)).map((i) => i.ruleId)).toEqual(["in-transcription"]);
	});
});

describe("Checker Templater masking", () => {
	const text = "Avant <%* const a = 1 > 0; %> ici faute.";
	const tag = text.indexOf("<%*");
	const word = text.indexOf("faute");

	function provide() {
		createProvider.mockReturnValue({
			check: () =>
				Promise.resolve([
					issue({ from: tag + 4, to: tag + 9, ruleId: "in-tag" }),
					issue({ from: word, to: word + 5, ruleId: "outside" }),
				]),
			unload: vi.fn(),
		});
	}

	it("drops an issue inside a Templater tag when the setting is on", async () => {
		provide();
		const checker = new Checker(fakePlugin({ ignoreTemplater: true }) as never);
		expect((await checker.check(text)).map((i) => i.ruleId)).toEqual(["outside"]);
	});

	it("keeps it when the setting is off", async () => {
		provide();
		const checker = new Checker(fakePlugin({ ignoreTemplater: false }) as never);
		expect((await checker.check(text)).map((i) => i.ruleId)).toEqual(["in-tag", "outside"]);
	});
});

describe("Checker comment, field and URL masking", () => {
	const text = "Avant %%note%% puis\nstatut:: fini voir https://x.fr/a_b ici faute.";
	const comment = text.indexOf("%%");
	const field = text.indexOf("statut");
	const url = text.indexOf("https");
	const word = text.indexOf("faute");

	function provide() {
		createProvider.mockReturnValue({
			check: () =>
				Promise.resolve([
					issue({ from: comment + 2, to: comment + 6, ruleId: "in-comment" }),
					issue({ from: field, to: field + 6, ruleId: "in-field" }),
					issue({ from: url + 8, to: url + 12, ruleId: "in-url" }),
					issue({ from: word, to: word + 5, ruleId: "outside" }),
				]),
			unload: vi.fn(),
		});
	}

	it("drops the issues inside each family when its setting is on", async () => {
		provide();
		const checker = new Checker(fakePlugin({ ignoreComments: true, ignoreInlineFields: true, ignoreUrls: true }) as never);
		expect((await checker.check(text)).map((i) => i.ruleId)).toEqual(["outside"]);
	});

	it.each([
		["ignoreComments", "in-comment"],
		["ignoreInlineFields", "in-field"],
		["ignoreUrls", "in-url"],
	])("keeps the issue of a family when %s is off", async (key, ruleId) => {
		provide();
		const on = { ignoreComments: true, ignoreInlineFields: true, ignoreUrls: true };
		const checker = new Checker(fakePlugin({ ...on, [key]: false }) as never);
		expect((await checker.check(text)).map((i) => i.ruleId)).toContain(ruleId);
	});
});

describe("Checker.check on Markdown notes", () => {
	function providerSeeing(issues: Issue[]) {
		const seen: string[] = [];
		const provider = {
			check: vi.fn((text: string) => {
				seen.push(text);
				return Promise.resolve(issues);
			}),
			unload: vi.fn(),
		};
		createProvider.mockReturnValue(provider);
		return seen;
	}

	it("lets Grammalecte read the name of a link, so an apostrophe stays against it", async () => {
		const seen = providerSeeing([]);
		const checker = new Checker(fakePlugin({ ignoreMarkdownSyntax: true, readLinkNames: true }) as never);
		await checker.check("Voici l'[[Arali]] est");
		expect(seen[0]).toBe(`Voici l'Arali${" ".repeat("[[Arali]]".length - "Arali".length)} est`);
	});

	it("blanks the whole link when the option is off", async () => {
		const seen = providerSeeing([]);
		const checker = new Checker(fakePlugin({ ignoreMarkdownSyntax: true, readLinkNames: false }) as never);
		await checker.check("Voici l'[[Arali]] est");
		expect(seen[0]).toBe(`Voici l'${" ".repeat(9)} est`);
	});

	it("drops an issue that overlaps the name of a link", async () => {
		const text = "Voici l'[[Arali]] est";
		const start = text.indexOf("Arali");
		providerSeeing([issue({ kind: "spelling", from: start - 2, to: start - 2 + 5, ruleId: "spelling" })]);
		const checker = new Checker(fakePlugin({ ignoreMarkdownSyntax: true, readLinkNames: true }) as never);
		expect(await checker.check(text)).toEqual([]);
	});

	it("does not ask for a capital letter on the first word of a list item, unless told to", async () => {
		const text = "Liste :\n- arcanique, provient";
		const from = text.indexOf("arcanique");
		const capital = issue({ from, to: from + 9, ruleId: "majuscule_début_paragraphe" });
		providerSeeing([capital]);
		const quiet = new Checker(fakePlugin({ ignoreMarkdownSyntax: true, ignoreListItemCapital: true }) as never);
		expect(await quiet.check(text)).toEqual([]);
		providerSeeing([capital]);
		const strict = new Checker(fakePlugin({ ignoreMarkdownSyntax: true, ignoreListItemCapital: false }) as never);
		expect((await strict.check(text)).map((i) => i.word)).toEqual(["arcanique"]);
	});

	it("does not ask for a capital letter on the word that follows a masked zone at the start of a line", async () => {
		const text = "Liste :\n- statut:: en cours\n<% tp.file.title %> le texte";
		const first = text.indexOf("en cours");
		const second = text.indexOf("le texte");
		const issues = [
			issue({ from: first, to: first + 2, ruleId: "majuscule_début_paragraphe" }),
			issue({ from: second, to: second + 2, ruleId: "majuscule_début_paragraphe" }),
		];
		providerSeeing(issues);
		const on = { ignoreMarkdownSyntax: true, ignoreListItemCapital: false, ignoreTemplater: true, ignoreInlineFields: true };
		expect(await new Checker(fakePlugin(on) as never).check(text)).toEqual([]);
		providerSeeing(issues);
		const off = { ignoreMarkdownSyntax: true, ignoreListItemCapital: false, ignoreTemplater: false, ignoreInlineFields: false };
		expect((await new Checker(fakePlugin(off) as never).check(text)).map((i) => i.word)).toEqual(["en", "le"]);
	});

	it("keeps the capital letter rule for a paragraph", async () => {
		const text = "arcanique est un mot";
		providerSeeing([issue({ from: 0, to: 9, ruleId: "majuscule_début_paragraphe" })]);
		const checker = new Checker(fakePlugin({ ignoreMarkdownSyntax: true, ignoreListItemCapital: true }) as never);
		expect(await checker.check(text)).toHaveLength(1);
	});

	it("drops a double space that is only a masked emphasis marker followed by a space", async () => {
		const text = "- *chaînes* : trajectoires";
		const from = text.indexOf("* ");
		providerSeeing([issue({ from, to: from + 2, ruleId: "esp_milieu_ligne" })]);
		const checker = new Checker(fakePlugin({ ignoreMarkdownSyntax: true }) as never);
		expect(await checker.check(text)).toEqual([]);
	});
});
