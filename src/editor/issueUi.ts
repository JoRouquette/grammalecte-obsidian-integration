import type { EditorView } from "@codemirror/view";
import type GrammalectePlugin from "../main";
import type { Issue } from "../types";
import { showIssueCard } from "./card";
import { showIssueMenu } from "./menu";

/** Opens the correction card or the native menu, as the settings say. */
export function openIssueUi(plugin: GrammalectePlugin, view: EditorView, issue: Issue, event: MouseEvent): Promise<void> {
	return plugin.settings.issueUi === "menu"
		? showIssueMenu(plugin, view, issue, event)
		: showIssueCard(plugin, view, issue, event);
}
