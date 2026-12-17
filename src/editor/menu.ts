import { Menu, Platform } from "obsidian";
import type { EditorView } from "@codemirror/view";
import type GrammalectePlugin from "../main";
import { applySuggestion, bulkActions, issueActions, suggestionsFor, type IssueAction } from "./issueActions";
import { t } from "../i18n";
import type { Issue } from "../types";

function addAction(menu: Menu, action: IssueAction): void {
	menu.addItem((item) =>
		item
			.setTitle(action.label)
			.setIcon(action.icon)
			.onClick(() => {
				void action.run();
			}),
	);
}

/** Opens the native correction menu for an issue, fetching spelling suggestions if needed. */
export async function showIssueMenu(
	plugin: GrammalectePlugin,
	view: EditorView,
	issue: Issue,
	event: MouseEvent,
): Promise<void> {
	const suggestions = await suggestionsFor(plugin, issue);

	const menu = new Menu();
	menu.addItem((item) => item.setTitle(issue.message).setIcon("spell-check").setDisabled(true));
	if (suggestions.length > 0) {
		menu.addSeparator();
		for (const suggestion of suggestions.slice(0, 10)) {
			menu.addItem((item) =>
				item.setTitle(suggestion).onClick(() => applySuggestion(view, issue, suggestion)),
			);
		}
	} else {
		menu.addItem((item) => item.setTitle(t("menu.noSuggestion")).setDisabled(true));
	}

	const bulk = bulkActions(plugin, view, issue);
	if (bulk.length > 0) {
		menu.addSeparator();
		for (const action of bulk) addAction(menu, action);
	}

	menu.addSeparator();
	for (const action of issueActions(plugin, issue)) addAction(menu, action);

	if (Platform.isMobile) {
		menu.showAtPosition({ x: event.clientX, y: event.clientY });
	} else {
		menu.showAtMouseEvent(event);
	}
}
