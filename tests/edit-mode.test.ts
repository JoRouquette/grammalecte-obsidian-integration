import { describe, expect, it } from "vitest";
import { switchToEditing, type ModeLeaf } from "../src/editMode";

function leafIn(mode: string): { leaf: ModeLeaf; sent: unknown[] } {
	const sent: unknown[] = [];
	const leaf: ModeLeaf = {
		view: { getMode: () => mode },
		getViewState: () => ({ type: "markdown", state: { file: "a.md", mode, source: false } }),
		setViewState: (viewState) => {
			sent.push(viewState);
			return Promise.resolve();
		},
	};
	return { leaf, sent };
}

describe("switchToEditing", () => {
	it("switches a pane in reading view to editing and keeps the rest of its state", async () => {
		const { leaf, sent } = leafIn("preview");
		expect(await switchToEditing(leaf)).toBe(true);
		expect(sent).toEqual([{ type: "markdown", state: { file: "a.md", mode: "source", source: false } }]);
	});

	it("leaves a pane that is already editing alone", async () => {
		const { leaf, sent } = leafIn("source");
		expect(await switchToEditing(leaf)).toBe(false);
		expect(sent).toEqual([]);
	});
});
