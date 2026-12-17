import { Notice } from "obsidian";
import type { EditorView } from "@codemirror/view";
import { t } from "../i18n";
import type GrammalectePlugin from "../main";
import { ConfirmBulkFixModal } from "../ui/confirmModal";
import { anyIssue, byCategories, describeBulkFix } from "./bulk";
import { planForView, runBulkFix, type MatchOptions } from "./bulkRun";

/** What a palette command fixes: the families ticked in the settings, or every issue with a suggestion. */
export type BulkScope = "families" | "everything";

/** Views with a bulk fix under way, so that a second launch does not run in parallel with the first. */
const running = new WeakSet<EditorView>();

/**
 * Checks the note again, so that the offsets are current, then fixes it. The
 * "everything" scope asks for confirmation first, with the count of each rule.
 * Nothing is changed if the note is edited while the check or the confirmation
 * is pending: the selection and the offsets would no longer match.
 */
export async function checkAndFix(
	plugin: GrammalectePlugin,
	view: EditorView,
	scope: BulkScope,
	selectionOnly: boolean,
): Promise<void> {
	if (running.has(view)) {
		new Notice(`Grammalecte: ${t("notices.bulkAlreadyRunning")}`);
		return;
	}
	const { from, to } = view.state.selection.main;
	if (selectionOnly && from === to) {
		new Notice(`Grammalecte: ${t("notices.selectTextFirst")}`);
		return;
	}
	running.add(view);
	try {
		const documentBefore = view.state.doc;
		plugin.checker.forgetOutcome(view);
		await plugin.checker.checkView(view, true);
		if (view.state.doc !== documentBefore) {
			new Notice(`Grammalecte: ${t("notices.changedDuringCheck")}`);
			return;
		}
		const outcome = plugin.checker.lastOutcome(view);
		// A failed check was already reported by the checker; nothing is changed.
		if (!outcome) {
			new Notice(`Grammalecte: ${t("notices.checkInterrupted")}`);
			return;
		}
		if (!outcome.ok) return;
		const match = scope === "families" ? byCategories(plugin.settings.bulkFixCategories) : anyIssue();
		const options: MatchOptions = { match, range: selectionOnly ? { from, to } : undefined };
		const plan = planForView(plugin, view, options);
		if (plan.fixed === 0 || scope === "families") {
			if (plan.fixed === 0) new Notice(`Grammalecte: ${describeBulkFix(plan, outcome.truncated)}`);
			else runBulkFix(plugin, view, options);
			return;
		}
		const lines = [...plan.rules].sort((a, b) => b[1] - a[1]).map(([rule, count]) => `${rule}: ${count}`);
		if (outcome.truncated) lines.push(t("modal.truncated"));
		new ConfirmBulkFixModal(plugin.app, t("modal.title", { count: plan.fixed }), lines, () => {
			if (!view.dom.isConnected || view.state.doc !== documentBefore) {
				new Notice(`Grammalecte: ${t("notices.changedMeanwhile")}`);
				return;
			}
			runBulkFix(plugin, view, options);
		}).open();
	} finally {
		running.delete(view);
	}
}
