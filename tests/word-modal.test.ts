import { beforeEach, describe, expect, it, vi } from "vitest";

interface Field {
	value: string;
	change: (value: string) => void;
}
const ui = vi.hoisted(() => ({
	dropdown: null as null | Field,
	texts: [] as Field[],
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
		setName = () => this;
		setHeading = () => this;
		addDropdown(build: (dropdown: unknown) => void): this {
			ui.dropdown = field();
			ui.texts = [];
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
});
