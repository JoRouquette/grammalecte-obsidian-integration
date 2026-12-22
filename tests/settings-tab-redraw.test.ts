import { describe, expect, it } from "vitest";
import { createDefaultSettings } from "../src/settings";
import { GrammalecteSettingTab } from "../src/ui/settingsTab";

interface Info {
	cls?: string;
	text?: string;
}

/** Just enough of an element to count what a row adds to it. */
class FakeElement {
	children: FakeElement[] = [];
	private parent: FakeElement | null = null;
	private readonly classes: Set<string>;

	constructor(info: Info = {}) {
		this.classes = new Set(info.cls ? info.cls.split(" ") : []);
	}

	classList = { contains: (name: string): boolean => this.classes.has(name) };

	createDiv(info?: Info): FakeElement {
		const child = new FakeElement(info);
		child.parent = this;
		this.children.push(child);
		return child;
	}
	createSpan(info?: Info): FakeElement {
		return this.createDiv(info);
	}
	createEl(_tag: string, info?: Info): FakeElement {
		return this.createDiv(info);
	}
	remove(): void {
		this.parent?.children.splice(this.parent.children.indexOf(this), 1);
	}
	empty(): void {
		this.children = [];
	}
	addClass(name: string): void {
		this.classes.add(name);
	}
	toggleClass(): void {}
	addEventListener(): void {}
	setText(): void {}
	count(cls: string): number {
		return this.children.filter((child) => child.classList.contains(cls)).length;
	}
}

/** A Setting that Obsidian reuses when it renders a row again: its elements stay. */
function fakeSetting() {
	const setting = {
		settingEl: new FakeElement(),
		infoEl: new FakeElement(),
		setName: () => setting,
		setDesc: () => setting,
		addText: () => setting,
		addButton: () => setting,
	};
	return setting;
}

interface Rows {
	listRow(name: string, desc: string, placeholder: string, values: string[]): { render(setting: unknown): unknown };
	serverRow(key: string, base: string, visible: () => boolean, placeholder: string): { render(setting: unknown): unknown };
}

function tab(): Rows {
	const plugin = { settings: createDefaultSettings() };
	return new GrammalecteSettingTab({} as never, plugin as never) as unknown as Rows;
}

describe("a settings row rendered again", () => {
	it("shows its list and its announcer once", () => {
		const setting = fakeSetting();
		const row = tab().listRow("Words", "", "A word", ["Velune"]);
		row.render(setting);
		row.render(setting);
		expect(setting.settingEl.count("grammalecte-list")).toBe(1);
		expect(setting.settingEl.count("grammalecte-announce")).toBe(1);
	});

	it("shows the state of the server test once", () => {
		const setting = fakeSetting();
		const row = tab().serverRow("remoteServerUrl", "", () => true, "");
		row.render(setting);
		row.render(setting);
		expect(setting.infoEl.count("grammalecte-server-status")).toBe(1);
	});
});
