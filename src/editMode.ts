/** The part of an Obsidian pane that decides between reading and editing; kept narrow so it can be tested without Obsidian. */
export interface ModeLeaf {
	view: { getMode(): string };
	getViewState(): { type: string; state?: Record<string, unknown> };
	setViewState(viewState: { type: string; state?: Record<string, unknown> }): Promise<void>;
}

/**
 * Puts a pane that shows a note in reading view back in editing mode: a fix cannot be seen there,
 * and the cursor cannot be placed. Returns true when the pane had to be switched.
 */
export async function switchToEditing(leaf: ModeLeaf): Promise<boolean> {
	if (leaf.view.getMode() !== "preview") return false;
	const current = leaf.getViewState();
	await leaf.setViewState({ ...current, state: { ...current.state, mode: "source" } });
	return true;
}
