import { Notice } from "obsidian";
import { t } from "./i18n";
import type { EditorView } from "@codemirror/view";
import { clearIssuesEffect, setIssuesEffect } from "./editor/extension";
import { followsMaskedZone, isListItemCapital, isMaskArtifact } from "./issueFilters";
import { compilePatterns, maskText } from "./markdown";
import { truncateText } from "./offsets";
import { wordKey } from "./dictionary/format";
import { countBreakdown } from "./status";
import { createProvider } from "./providers";
import type GrammalectePlugin from "./main";
import type { Issue, Provider } from "./types";

const ERROR_NOTICE_INTERVAL = 30_000;

/** A check requested while another one runs on the same view. */
interface QueuedCheck {
	notifyErrors: boolean;
	promise: Promise<void>;
	resolve: (outcome: Promise<void>) => void;
}

/** How the last check of a view ended. */
export interface CheckOutcome {
	/** The result was painted: it matches the document as it is. */
	ok: boolean;
	/** The note was longer than the limit, so only its beginning was checked. */
	truncated: boolean;
}

/** Scheduling state of one editor view: one check in flight, at most one waiting. */
interface ViewState {
	running: Promise<void> | null;
	queued: QueuedCheck | null;
	/** Bumped for every started check and when the view is cleared; older runs are stale. */
	generation: number;
}

/**
 * True when [from, to) covers characters that masking blanked and that are not mere
 * emphasis or structure markers. Grammalecte saw blanks there, so its suggestion
 * would overwrite them in the real document.
 */
function coversMaskedText(text: string, masked: string, from: number, to: number): boolean {
	for (let i = from; i < to; i++) {
		const original = text.charAt(i);
		if (original !== masked.charAt(i) && !/[\s*_~=]/.test(original)) return true;
	}
	return false;
}

/** Owns the active provider and turns editor content into decorated issues. */
export class Checker {
	private provider: Provider | null = null;
	private lastErrorAt = 0;
	private states = new WeakMap<EditorView, ViewState>();
	private outcomes = new WeakMap<EditorView, CheckOutcome>();
	private disposed = false;

	constructor(private readonly plugin: GrammalectePlugin) {}

	/** Drops the current provider so the next check picks up new settings. */
	reload(): void {
		this.provider?.unload();
		this.provider = null;
		// Runs started before this point belong to the old provider: they are
		// stale, and new requests must not wait for them.
		this.states = new WeakMap();
	}

	unload(): void {
		this.disposed = true;
		this.reload();
	}

	getProvider(): Provider {
		if (this.disposed) throw new Error(t("errors.checkerUnloaded"));
		this.provider ??= createProvider(this.plugin, this.plugin.settings);
		return this.provider;
	}

	private get settings() {
		return this.plugin.settings;
	}

	async check(text: string): Promise<Issue[]> {
		const provider = this.getProvider();
		const source = maskText(text, {
			markdown: this.settings.ignoreMarkdownSyntax,
			templater: this.settings.ignoreTemplater,
			comments: this.settings.ignoreComments,
			inlineFields: this.settings.ignoreInlineFields,
			urls: this.settings.ignoreUrls,
			phonetics: this.settings.ignorePhonetics,
			patterns: compilePatterns(this.settings.ignoredPatterns),
			linkNames: this.settings.readLinkNames,
		});
		// The zones that show something (no Markdown, no comments: a comment renders nothing): a word right after one of them does not start a paragraph.
		let zonedText: string | undefined;
		const zoned = (): string =>
			(zonedText ??= maskText(text, {
				markdown: false,
				templater: this.settings.ignoreTemplater,
				inlineFields: this.settings.ignoreInlineFields,
				urls: this.settings.ignoreUrls,
				phonetics: false,
				patterns: [],
			}));
		const words = this.settings.provider === "js" ? await this.plugin.dictionary.engineWords() : [];
		const issues = await provider.check(source, {
			...(words.length > 0 ? { words } : {}),
			grammar: this.settings.checkGrammar,
			spelling: this.settings.checkSpelling,
			gcOptions: this.settings.gcOptions,
		});
		const ignoredWords = this.settings.checkSpelling ? await this.plugin.dictionary.keys() : new Set<string>();
		const ignoredRules = new Set(this.settings.ignoredRules);
		// The personal dictionary only concerns spelling; grammar issues are filtered by rule.
		return issues
			// Masking keeps every offset, so the real document text sits at the same range.
			.map((issue) => ({
				...issue,
				word: text.slice(issue.from, issue.to),
				visible: source.slice(issue.from, issue.to),
			}))
			// A range that covers masked text (a link target, code, maths, a transcription) is dropped: an accepted fix would rewrite it.
			.filter((issue) => !coversMaskedText(text, source, issue.from, issue.to))
			// Blanks that only stand for masked markers are not a double space.
			.filter((issue) => !isMaskArtifact(text, source, issue))
			.filter((issue) => !(this.settings.ignoreListItemCapital && isListItemCapital(text, issue)))
			.filter((issue) => !followsMaskedZone(text, zoned, issue))
			.filter(
				(issue) =>
					!ignoredRules.has(issue.ruleId) &&
					!(issue.kind === "spelling" && ignoredWords.has(wordKey(issue.word))),
			);
	}

	/**
	 * Checks the document shown in `view` and paints the result. While a check
	 * runs on the same view, further requests collapse into a single pending
	 * one that starts afterwards and reads the latest text.
	 */
	checkView(view: EditorView, notifyErrors = false): Promise<void> {
		if (this.disposed) return Promise.resolve();
		let state = this.states.get(view);
		if (!state) {
			state = { running: null, queued: null, generation: 0 };
			this.states.set(view, state);
		}
		if (!state.running) return this.start(view, state, notifyErrors);
		if (state.queued) {
			state.queued.notifyErrors ||= notifyErrors;
			return state.queued.promise;
		}
		let resolve!: QueuedCheck["resolve"];
		const promise = new Promise<void>((res) => {
			resolve = res;
		});
		state.queued = { notifyErrors, promise, resolve };
		return promise;
	}

	private start(view: EditorView, state: ViewState, notifyErrors: boolean): Promise<void> {
		const token = ++state.generation;
		const run = (async () => {
			let documentChanged = false;
			let current = false;
			let handedOver = false;
			try {
				documentChanged = await this.doCheckView(view, state, token, notifyErrors);
			} finally {
				state.running = null;
				const next = state.queued;
				state.queued = null;
				current = this.states.get(view) === state;
				if (next) {
					handedOver = true;
					// After a reload the old state is gone: route through the current one.
					next.resolve(
						current ? this.start(view, state, next.notifyErrors) : this.checkView(view, next.notifyErrors),
					);
				}
			}
			if (documentChanged && current && !handedOver) await this.afterDroppedResult(view, state, notifyErrors);
		})();
		state.running = run;
		return run;
	}

	/** Puts the status bar back in a coherent state once a stale result was dropped. */
	private afterDroppedResult(view: EditorView, state: ViewState, notifyErrors: boolean): Promise<void> {
		if (this.settings.checkAsYouType) {
			// The editor already scheduled a check for the new text.
			this.plugin.setStatus(null);
			return Promise.resolve();
		}
		this.plugin.setStatus(null, false, undefined, true);
		return this.start(view, state, notifyErrors);
	}

	/** Returns true when the result was dropped because the document changed meanwhile. */
	private async doCheckView(
		view: EditorView,
		state: ViewState,
		token: number,
		notifyErrors: boolean,
	): Promise<boolean> {
		const isStale = () => this.states.get(view) !== state || state.generation !== token;
		const text = view.state.doc.toString();
		if (text.length === 0) {
			view.dispatch({ effects: clearIssuesEffect.of(null) });
			this.plugin.setStatus(0);
			this.outcomes.set(view, { ok: true, truncated: false });
			this.plugin.notifyIssuesChanged(view);
			return false;
		}
		const truncated = text.length > this.settings.maxTextLength;
		const source = truncated ? truncateText(text, this.settings.maxTextLength) : text;
		try {
			const issues = await this.check(source);
			// A reload or a clear replaced this run: its owner reports the status.
			if (isStale()) return false;
			// The document may have changed while we were waiting; offsets would be stale.
			if (view.state.doc.toString() !== text) {
				// Not a failure: the text moved on, so the panel must read "not checked", not "failed".
				this.outcomes.delete(view);
				this.plugin.notifyIssuesChanged(view);
				return true;
			}
			view.dispatch({ effects: setIssuesEffect.of(issues) });
			this.plugin.setStatus(issues.length, truncated, undefined, false, countBreakdown(issues));
			this.outcomes.set(view, { ok: true, truncated });
			this.plugin.notifyIssuesChanged(view);
		} catch (error) {
			if (!isStale()) {
				this.outcomes.set(view, { ok: false, truncated });
				this.reportError(error, notifyErrors);
				this.plugin.notifyIssuesChanged(view);
			}
		}
		return false;
	}

	/** The outcome of the last check of `view`, or undefined when none ended since `forgetOutcome`. */
	lastOutcome(view: EditorView): CheckOutcome | undefined {
		return this.outcomes.get(view);
	}

	forgetOutcome(view: EditorView): void {
		this.outcomes.delete(view);
	}

	clearView(view: EditorView): void {
		const state = this.states.get(view);
		if (state) {
			state.generation++;
			// A request waiting behind the running check must not repaint what is cleared here.
			const queued = state.queued;
			state.queued = null;
			queued?.resolve(Promise.resolve());
		}
		view.dispatch({ effects: clearIssuesEffect.of(null) });
		// Cleared highlights are not a check that found nothing: the panel must say "not checked".
		this.outcomes.delete(view);
		this.plugin.setStatus(null);
		this.plugin.notifyIssuesChanged(view);
	}

	async suggest(word: string): Promise<string[]> {
		let provider: Provider | null = null;
		try {
			provider = this.getProvider();
			return await provider.suggest(word);
		} catch (error) {
			// An unloaded plugin or a provider replaced meanwhile is not worth a notice.
			if (this.disposed || (provider !== null && provider !== this.provider)) return [];
			this.reportError(error, false);
			return [];
		}
	}

	private reportError(error: unknown, force: boolean): void {
		const message = error instanceof Error ? error.message : String(error);
		console.error("Grammalecte:", error);
		this.plugin.setStatus(null, false, message);
		const now = Date.now();
		if (!force && now - this.lastErrorAt < ERROR_NOTICE_INTERVAL) return;
		this.lastErrorAt = now;
		new Notice(`Grammalecte: ${message}`, 8000);
	}
}
