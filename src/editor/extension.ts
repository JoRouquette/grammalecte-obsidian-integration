import { Decoration, EditorView, ViewPlugin, type DecorationSet, type PluginValue, type ViewUpdate } from "@codemirror/view";
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import type GrammalectePlugin from "../main";
import type { Issue } from "../types";
import { openIssueUi } from "./issueUi";

export const setIssuesEffect = StateEffect.define<Issue[]>();
export const clearIssuesEffect = StateEffect.define<null>();

interface IssueSpec {
	class: string;
	issue: Issue;
}

function decorationFor(issue: Issue): Decoration {
	return Decoration.mark({
		class: `grammalecte-issue grammalecte-issue-${issue.kind}`,
		attributes: { "aria-label": issue.message },
		issue,
	});
}

export const issuesField = StateField.define<DecorationSet>({
	create() {
		return Decoration.none;
	},
	update(decorations, transaction) {
		let next = decorations.map(transaction.changes);
		if (transaction.docChanged) {
			// An issue whose text was corrected, or edited, no longer describes the note: drop it now, so the
			// panel and the next fix never land on a stale entry. The next check brings back what is still wrong.
			const doc = transaction.state.doc;
			next = next.update({
				filter: (from, to, value) => {
					const issue = (value.spec as Partial<IssueSpec>).issue;
					return !issue || doc.sliceString(from, to) === issue.word;
				},
			});
		}
		for (const effect of transaction.effects) {
			if (effect.is(clearIssuesEffect)) {
				next = Decoration.none;
			} else if (effect.is(setIssuesEffect)) {
				const docLength = transaction.state.doc.length;
				const ranges = effect.value
					.filter(
						(issue) =>
							Number.isInteger(issue.from) &&
							Number.isInteger(issue.to) &&
							issue.from >= 0 &&
							issue.from < issue.to &&
							issue.to <= docLength,
					)
					.map((issue) => decorationFor(issue).range(issue.from, issue.to));
				next = Decoration.set(ranges, true);
			}
		}
		return next;
	},
	provide: (field) => EditorView.decorations.from(field),
});

/** Returns the issue decorating `pos`, with its up-to-date offsets. */
export function issueAt(view: EditorView, pos: number): Issue | null {
	let found: Issue | null = null;
	view.state.field(issuesField).between(pos, pos, (from, to, decoration) => {
		const spec = decoration.spec as IssueSpec;
		if (!spec.issue) return;
		found = { ...spec.issue, from, to };
		return false;
	});
	return found;
}

/** Every issue currently shown in the editor, with its up-to-date offsets. */
export function allIssues(view: EditorView): Issue[] {
	const found: Issue[] = [];
	view.state.field(issuesField).between(0, view.state.doc.length, (from, to, decoration) => {
		const spec = decoration.spec as IssueSpec;
		if (spec.issue) found.push({ ...spec.issue, from, to });
	});
	return found;
}

function checkerViewPlugin(plugin: GrammalectePlugin) {
	return ViewPlugin.fromClass(
		class implements PluginValue {
			private timer: number | null = null;

			constructor(private readonly view: EditorView) {
				this.schedule(50);
			}

			update(update: ViewUpdate): void {
				if (!update.docChanged) return;
				// The panel redraws itself later (debounced): it only schedules here.
				plugin.notifyIssuesChanged(this.view);
				if (!plugin.settings.checkAsYouType) return;
				this.schedule(plugin.settings.debounceMs);
			}

			private schedule(delay: number): void {
				if (!plugin.settings.checkAsYouType) return;
				this.cancel();
				this.timer = window.setTimeout(() => {
					this.timer = null;
					void plugin.checker.checkView(this.view);
				}, delay);
			}

			private cancel(): void {
				if (this.timer !== null) {
					window.clearTimeout(this.timer);
					this.timer = null;
				}
			}

			destroy(): void {
				this.cancel();
			}
		},
	);
}

function clickHandler(plugin: GrammalectePlugin): Extension {
	return EditorView.domEventHandlers({
		click: (event, view) => {
			const target = event.target as HTMLElement | null;
			if (!target?.closest(".grammalecte-issue")) return false;
			const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.posAtDOM(target);
			const issue = issueAt(view, pos) ?? issueAt(view, pos + 1);
			if (!issue) return false;
			event.preventDefault();
			void openIssueUi(plugin, view, issue, event);
			return true;
		},
	});
}

export function createCheckerExtension(plugin: GrammalectePlugin): Extension[] {
	return [issuesField, checkerViewPlugin(plugin), clickHandler(plugin)];
}
