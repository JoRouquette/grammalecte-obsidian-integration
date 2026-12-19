import { Platform, setIcon } from "obsidian";
import type { EditorView } from "@codemirror/view";
import type GrammalectePlugin from "../main";
import { knownCategoryLabel } from "./bulk";
import { MAX_DIGIT_SHORTCUTS, MAX_SUGGESTIONS, placeCard, resolveCardKey } from "./cardLogic";
import { applySuggestion, bulkActions, issueActions, suggestionsFor, type IssueAction } from "./issueActions";
import { t } from "../i18n";
import type { Issue } from "../types";

/** The card currently on screen: only one is open at a time. */
let openCard: { close: (refocus: boolean) => void } | null = null;
/** Counts the openings, so that a slow one cannot replace the card of a later click. */
let openingSeq = 0;

/** Closes the card, if one is open: when the plugin unloads, for instance. */
export function closeIssueCard(): void {
	openingSeq++;
	openCard?.close(false);
}

function keyBadge(parent: HTMLElement, label: string): void {
	// The badge repeats what aria-keyshortcuts says: screen readers skip it.
	parent.createSpan({ cls: "grammalecte-card-key", text: label, attr: { "aria-hidden": "true" } });
}

/**
 * Opens the correction card for an issue: the explanation, the suggestions and the
 * actions in one panel. With shortcuts on, 1 to 9 apply a suggestion and a letter
 * runs an action; the arrows move, Enter activates, Escape closes.
 */
export async function showIssueCard(
	plugin: GrammalectePlugin,
	view: EditorView,
	issue: Issue,
	event: MouseEvent,
): Promise<void> {
	const seq = ++openingSeq;
	const suggestions = (await suggestionsFor(plugin, issue)).slice(0, MAX_SUGGESTIONS);
	if (seq !== openingSeq) return;
	openCard?.close(false);

	const doc = view.dom.ownerDocument;
	const win = doc.defaultView ?? window;
	const shortcuts = plugin.settings.cardShortcuts;
	const showBadges = shortcuts && !Platform.isMobile;
	const actions: IssueAction[] = [...bulkActions(plugin, view, issue), ...issueActions(plugin, issue)];

	const card = doc.body.createDiv({ cls: "grammalecte-card" });
	card.setAttribute("role", "dialog");
	card.tabIndex = -1;
	if (Platform.isMobile) card.addClass("is-mobile");

	const header = card.createDiv({ cls: "grammalecte-card-header" });
	header.createSpan({
		cls: `grammalecte-card-badge is-${issue.kind}`,
		text: issue.kind === "spelling" ? t("card.spelling") : t("card.grammar"),
	});
	const family = issue.kind === "grammar" && issue.category ? knownCategoryLabel(issue.category) : undefined;
	if (family) header.createSpan({ cls: "grammalecte-card-category", text: family });
	const message = card.createDiv({
		cls: "grammalecte-card-message",
		text: issue.kind === "spelling" ? t("card.unknownWord", { word: issue.word }) : issue.message,
	});
	message.id = "grammalecte-card-message";
	card.setAttribute("aria-labelledby", message.id);

	const buttons: HTMLButtonElement[] = [];
	const addButton = (parent: HTMLElement, cls: string, label: string, badge: string | null, icon?: string) => {
		const button = parent.createEl("button", { cls: `grammalecte-card-button ${cls}`, attr: { type: "button" } });
		if (icon) setIcon(button.createSpan({ cls: "grammalecte-card-icon", attr: { "aria-hidden": "true" } }), icon);
		const withBadge = badge !== null && showBadges;
		// Suggestions show the badge first, actions last; the DOM follows the visual order.
		if (withBadge && !icon) keyBadge(button, badge);
		button.createSpan({ cls: "grammalecte-card-label", text: label });
		if (withBadge && icon) keyBadge(button, badge);
		if (badge !== null && shortcuts) button.setAttribute("aria-keyshortcuts", badge);
		buttons.push(button);
		return button;
	};

	const suggestionButtons: HTMLButtonElement[] = [];
	const list = card.createDiv({ cls: "grammalecte-card-suggestions" });
	list.setAttribute("role", "group");
	list.setAttribute("aria-label", t("card.suggestions"));
	if (suggestions.length === 0) {
		list.createDiv({ cls: "grammalecte-card-empty", text: t("menu.noSuggestion") });
	}
	suggestions.forEach((suggestion, index) => {
		const badge = index < MAX_DIGIT_SHORTCUTS ? String(index + 1) : null;
		const button = addButton(list, "is-suggestion", suggestion, badge);
		suggestionButtons.push(button);
		button.addEventListener("click", () => {
			close(false);
			applySuggestion(view, issue, suggestion);
		});
	});

	const actionButtons = new Map<string, HTMLButtonElement>();
	if (actions.length > 0) {
		const footer = card.createDiv({ cls: "grammalecte-card-actions" });
		for (const action of actions) {
			const button = addButton(footer, "is-action", action.label, action.key.toUpperCase(), action.icon);
			actionButtons.set(action.id, button);
			button.addEventListener("click", () => runAction(action));
		}
	}

	function runAction(action: IssueAction): void {
		close(false);
		void Promise.resolve(action.run()).finally(() => view.focus());
	}

	function moveFocus(delta: 1 | -1): void {
		if (buttons.length === 0) return;
		const active = buttons.indexOf(doc.activeElement as HTMLButtonElement);
		// Focus on the card itself (-1): going down reaches the first button, up the last.
		const next = active < 0 ? (delta === 1 ? 0 : buttons.length - 1) : (active + delta + buttons.length) % buttons.length;
		buttons[next]?.focus();
	}

	function onKeyDown(keyEvent: KeyboardEvent): void {
		if (keyEvent.key === "Tab" && !keyEvent.ctrlKey && !keyEvent.metaKey && !keyEvent.altKey) {
			// Keep the focus in the card: leaving it would strand the shortcuts and Escape.
			keyEvent.preventDefault();
			moveFocus(keyEvent.shiftKey ? -1 : 1);
			return;
		}
		const result = resolveCardKey(
			keyEvent,
			suggestionButtons.length,
			actions.map((action) => ({ id: action.id, key: action.key })),
			shortcuts,
		);
		if (!result) return;
		keyEvent.preventDefault();
		keyEvent.stopPropagation();
		if (result.type === "close") {
			close(true);
		} else if (result.type === "move") {
			moveFocus(result.delta);
		} else if (result.type === "suggestion") {
			suggestionButtons[result.index]?.click();
		} else {
			actionButtons.get(result.id)?.click();
		}
	}

	function onPointerDown(pointerEvent: Event): void {
		if (!card.contains(pointerEvent.target as Node)) close(false);
	}

	function onScroll(scrollEvent: Event): void {
		// On a phone, the keyboard folding away scrolls the page: that must not dismiss the card.
		if (Platform.isMobile) return;
		if (!card.contains(scrollEvent.target as Node)) close(false);
	}

	function onFocusOut(focusEvent: FocusEvent): void {
		const next = focusEvent.relatedTarget as Node | null;
		if (next && !card.contains(next)) close(false);
	}

	function close(refocus: boolean): void {
		if (openCard?.close !== close) return;
		openCard = null;
		card.removeEventListener("keydown", onKeyDown);
		card.removeEventListener("focusout", onFocusOut);
		doc.removeEventListener("pointerdown", onPointerDown, true);
		doc.removeEventListener("scroll", onScroll, true);
		win.removeEventListener("resize", onResize);
		card.remove();
		if (refocus) view.focus();
	}

	function onResize(): void {
		// Same on a phone: the keyboard resizes the window, and rotating keeps the sheet usable.
		if (!Platform.isMobile) close(false);
	}

	openCard = { close };
	card.addEventListener("keydown", onKeyDown);
	card.addEventListener("focusout", onFocusOut);
	doc.addEventListener("pointerdown", onPointerDown, true);
	doc.addEventListener("scroll", onScroll, true);
	win.addEventListener("resize", onResize);

	if (!Platform.isMobile) {
		const rect = card.getBoundingClientRect();
		const { left, top } = placeCard(
			{ x: event.clientX, y: event.clientY },
			{ width: rect.width, height: rect.height },
			{ width: win.innerWidth, height: win.innerHeight },
		);
		card.setCssProps({ left: `${left}px`, top: `${top}px` });
	}
	// With nothing to apply, do not park the focus on an action that changes the settings.
	(suggestionButtons[0] ?? card).focus();
}
