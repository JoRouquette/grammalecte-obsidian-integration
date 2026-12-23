import { beforeEach, describe, expect, it, vi } from "vitest";

interface Field {
	value: string;
	change: (value: string) => void;
}
const ui = vi.hoisted(() => ({
	dropdown: null as null | Field,
	texts: [] as Field[],
	toggles: new Map<string, { value: boolean; change: (value: boolean) => void }>(),
	buttons: new Map<string, () => void>(),
}));

vi.mock("obsidian", async (original) => {
	const stub = await original<Record<string, unknown>>();
	const field = (): Field & Record<string, unknown> => {
		const made = {
			value: "",
			change: (_value: string): void => {},
			addOption: () => made,
			setValue: (value: string) => ((made.value = value), made),
			onChange: (callback: (value: string) => void) => ((made.change = callback), made),
		};
		return made;
	};
	class Setting {
		private name = "";
		setName = (name: string) => ((this.name = name), this);
		addToggle(build: (toggle: unknown) => void): this {
			const made = {
				value: false,
				change: (_value: boolean): void => {},
				setValue: (value: boolean) => ((made.value = value), made),
				onChange: (callback: (value: boolean) => void) => ((made.change = callback), made),
			};
			ui.toggles.set(this.name, made);
			build(made);
			return this;
		}
		setHeading = () => this;
		addDropdown(build: (dropdown: unknown) => void): this {
			ui.dropdown = field();
			ui.texts = [];
			ui.toggles.clear();
			build(ui.dropdown);
			return this;
		}
		addText(build: (text: unknown) => void): this {
			const text = field();
			ui.texts.push(text);
			build(text);
			return this;
		}
		addButton(build: (button: unknown) => void): this {
			let label = "";
			const button = {
				setButtonText: (text: string) => ((label = text), button),
				setCta: () => button,
				onClick: (callback: () => void) => (ui.buttons.set(label, callback), button),
			};
			build(button);
			return this;
		}
	}
	return { ...stub, Setting };
});

const builds = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../src/engine/installer", () => ({ engineBuildsWords: builds }));

import { WordTypeModal } from "../src/ui/wordModal";

async function flush(): Promise<void> {
	for (let i = 0; i < 30; i++) await Promise.resolve();
}

function open(entries: Record<string, unknown>[]) {
	const qualify = vi.fn(async () => true);
	const plugin = {
		settings: { provider: "js" },
		dictionary: { entries: async () => entries, qualify },
		dictionaryChanged: vi.fn(),
	};
	const modal = new WordTypeModal(
		{} as never,
		plugin as never,
		entries.map((entry) => entry.word as string),
	);
	modal.onOpen();
	return { qualify };
}

beforeEach(() => {
	ui.buttons.clear();
	builds.mockClear();
});

describe("WordTypeModal", () => {
	it("ignores a second click while the next word is coming", async () => {
		const { qualify } = open([{ word: "flurme" }, { word: "zorglu" }, { word: "blavu" }]);
		await flush();
		ui.dropdown!.change("adverbe");
		const save = ui.buttons.get("Save")!;
		save();
		save();
		await flush();
		expect(qualify).toHaveBeenCalledExactlyOnceWith("flurme", { type: "adverbe", forms: {} });
		ui.dropdown!.change("lieu");
		ui.buttons.get("Save")!();
		await flush();
		expect(qualify).toHaveBeenLastCalledWith("zorglu", { type: "lieu", forms: {} });
		expect(builds).toHaveBeenCalledOnce();
	});

	it("keeps the typed forms through a change of type", async () => {
		open([{ word: "flurme", type: "nom-m", forms: { s: "flurme", p: "flurmaux" } }]);
		await flush();
		ui.dropdown!.change("nom-f");
		expect(ui.texts.map((text) => text.value)).toEqual(["flurme", "flurmaux"]);
		ui.texts[1]!.change("flurmz");
		ui.dropdown!.change("verbe");
		ui.dropdown!.change("nom-m");
		expect(ui.texts.map((text) => text.value)).toEqual(["flurme", "flurmz"]);
	});

	it("carries a corrected plural to a type with both genders", async () => {
		open([{ word: "zorgal", type: "nom-m", forms: { s: "zorgal", p: "zorgals" } }]);
		await flush();
		ui.dropdown!.change("nom-adj");
		expect(ui.texts.map((text) => text.value)).toEqual(["zorgal", "zorgale", "zorgals", "zorgales"]);
	});

	it("leaves a type it does not know when none is chosen", async () => {
		const { qualify } = open([{ word: "flurme", type: "pronom" }]);
		await flush();
		ui.buttons.get("Save")!();
		await flush();
		expect(qualify).not.toHaveBeenCalled();
	});

	const values = () => ui.texts.map((text) => text.value);
	const number = () => ui.toggles.get("Same form in the plural")!;
	const gender = () => ui.toggles.get("Same form in the feminine")!;

	it("hides the plural of a word invariable in number and saves it equal to the singular", async () => {
		const { qualify } = open([{ word: "flurme" }]);
		await flush();
		ui.dropdown!.change("nom-m");
		expect(number().value).toBe(false);
		number().change(true);
		expect(values()).toEqual(["flurme"]);
		ui.texts[0]!.change("flurmo");
		ui.buttons.get("Save")!();
		await flush();
		expect(qualify).toHaveBeenCalledWith("flurme", { type: "nom-m", forms: { s: "flurmo", p: "flurmo" } });
	});

	it("checks the box of identical forms, and proposes the regular ones when unchecked", async () => {
		open([{ word: "blavu", type: "adjectif", forms: { ms: "blavu", fs: "blavu", mp: "blavus", fp: "blavus" } }]);
		await flush();
		expect([number().value, gender().value]).toEqual([false, true]);
		expect(values()).toEqual(["blavu", "blavus"]);
		gender().change(false);
		expect(values()).toEqual(["blavu", "blavue", "blavus", "blavues"]);
	});

	it("keeps a box checked through a change of type", async () => {
		const { qualify } = open([{ word: "flurme" }]);
		await flush();
		ui.dropdown!.change("nom-m");
		number().change(true);
		ui.dropdown!.change("adjectif");
		expect(number().value).toBe(true);
		number().change(true);
		gender().change(true);
		expect(values()).toEqual(["flurme"]);
		ui.buttons.get("Save")!();
		await flush();
		expect(qualify).toHaveBeenCalledWith("flurme", { type: "adjectif", forms: { ms: "flurme", fs: "flurme", mp: "flurme", fp: "flurme" } });
	});

	it("offers no box where nothing varies", async () => {
		open([{ word: "flurme", type: "adverbe" }]);
		await flush();
		expect(ui.toggles.size).toBe(0);
	});

	it("proposes each plural from its own gender when the number box is unchecked", async () => {
		open([{ word: "zorgeau", type: "adjectif", forms: { ms: "zorgeau", fs: "zorgelle", mp: "zorgeau", fp: "zorgelle" } }]);
		await flush();
		number().change(false);
		expect(values()).toEqual(["zorgeau", "zorgelle", "zorgeaux", "zorgelles"]);
	});

	it("does not keep a proposal the user never saved or typed", async () => {
		open([{ word: "flurme" }]);
		await flush();
		ui.dropdown!.change("nom-m-pl");
		ui.dropdown!.change("nom-m");
		expect(number().value).toBe(false);
		expect(values()).toEqual(["flurme", "flurmes"]);
	});

	it("keeps a saved feminine hidden by a box through a change of type", async () => {
		open([{ word: "zorgeau", type: "adjectif", forms: { ms: "zorgeau", fs: "zorgelle", mp: "zorgeaux", fp: "zorgelles" } }]);
		await flush();
		gender().change(true);
		ui.dropdown!.change("nom-mf");
		gender().change(false);
		expect(values()).toEqual(["zorgeau", "zorgelle", "zorgeaux", "zorgelles"]);
	});

	it("leaves a typed form alone, and follows a corrected singular otherwise", async () => {
		open([{ word: "flurme" }]);
		await flush();
		ui.dropdown!.change("nom-m");
		number().change(true);
		ui.texts[0]!.change("flurmo");
		number().change(false);
		expect(values()).toEqual(["flurmo", "flurmos"]);
		ui.texts[1]!.change("flurmo");
		number().change(true);
		number().change(false);
		expect(values()).toEqual(["flurmo", "flurmo"]);
	});

	it("saves the word itself when the field a box copies is emptied", async () => {
		const { qualify } = open([{ word: "frouix" }]);
		await flush();
		ui.dropdown!.change("nom-m");
		ui.texts[0]!.change("  ");
		ui.buttons.get("Save")!();
		await flush();
		expect(qualify).toHaveBeenCalledWith("frouix", { type: "nom-m", forms: { s: "frouix", p: "frouix" } });
	});
});
