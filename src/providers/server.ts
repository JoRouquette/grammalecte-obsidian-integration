import { requestUrl } from "obsidian";
import type { CheckOptions, Issue, Provider, RawGrammarError, RawSpellingError } from "../types";
import { codePointToUtf16, wellFormed } from "../offsets";
import { paragraphOffsets, toIssue } from "../types";
import { checkServerUrl, resolveServerUrl } from "../url";
import { t } from "../i18n";

/** How long a request may take before it is abandoned. */
export const SERVER_TIMEOUT_MS = 15_000;

/** Raw JSON as sent by the server; every field is checked before use. */
type ServerResponse = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function formEncode(params: Record<string, string>): string {
	return Object.entries(params)
		.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(wellFormed(v))}`)
		.join("&");
}

/**
 * Talks to a Grammalecte HTTP server (`grammalecte-server.py`), either on
 * localhost or on a remote instance. Uses `requestUrl` so it also works on
 * mobile and is not subject to CORS.
 */
export class ServerProvider implements Provider {
	readonly id: string;

	constructor(
		private readonly baseUrl: string,
		id: "local" | "remote",
		private readonly allowInsecureHttp = false,
	) {
		this.id = id;
	}

	describe(): string {
		const check = checkServerUrl(this.baseUrl);
		return `Grammalecte server at ${check.status === "invalid" ? "(no valid URL configured)" : check.url}`;
	}

	async load(): Promise<void> {
		await this.version();
	}

	unload(): void {
		// Nothing to release: every request is stateless.
	}

	/** Returns the server version, and throws a readable error when unreachable. */
	async version(): Promise<string> {
		const response = await this.post("/gc_text/fr", { text: "Test." });
		this.throwServerError(response);
		if (typeof response.version !== "string" || !Array.isArray(response.data)) {
			throw this.unexpected("missing version or data");
		}
		return response.version;
	}

	private unexpected(detail: string): Error {
		return new Error(t("errors.unexpectedResponse", { url: this.baseUrl, detail }));
	}

	private throwServerError(response: ServerResponse): void {
		if (!response.error) return;
		throw new Error(typeof response.error === "string" ? response.error : t("errors.serverError", { url: this.baseUrl }));
	}

	/** Reads one list of raw errors, checking offsets against the paragraph it belongs to. */
	private readErrors<T extends RawGrammarError | RawSpellingError>(
		list: unknown,
		name: string,
		paragraphLength: number,
		kind: "grammar" | "spelling",
	): T[] {
		if (list === undefined) return [];
		if (!Array.isArray(list)) throw this.unexpected(`${name} must be a list`);
		for (const err of list as unknown[]) {
			if (!isRecord(err)) throw this.unexpected(`${name} holds a non-object entry`);
			const { nStart, nEnd } = err;
			if (
				!Number.isInteger(nStart) ||
				!Number.isInteger(nEnd) ||
				(nStart as number) < 0 ||
				(nStart as number) > (nEnd as number) ||
				(nEnd as number) > paragraphLength
			) {
				throw this.unexpected(`offsets ${String(nStart)}..${String(nEnd)} outside the paragraph`);
			}
			if (kind === "grammar") {
				if (typeof err.sMessage !== "string" || typeof err.sRuleId !== "string") {
					throw this.unexpected("grammar error without message or rule");
				}
				if (err.aSuggestions !== undefined && !isStringArray(err.aSuggestions)) {
					throw this.unexpected("suggestions must be a list of strings");
				}
			} else if (typeof err.sValue !== "string") {
				throw this.unexpected("spelling error without word");
			}
		}
		return list as T[];
	}

	async check(text: string, options: CheckOptions): Promise<Issue[]> {
		const body: Record<string, string> = { text };
		if (Object.keys(options.gcOptions).length > 0) {
			body.options = JSON.stringify(options.gcOptions);
		}
		const response = await this.post("/gc_text/fr", body);
		this.throwServerError(response);
		if (!Array.isArray(response.data)) throw this.unexpected("data must be a list");
		const paragraphs = paragraphOffsets(text);
		const issues: Issue[] = [];
		for (const entry of response.data as unknown[]) {
			if (!isRecord(entry)) throw this.unexpected("data holds a non-object entry");
			// `iParagraph` is 1-based and counts paragraphs split on "\n".
			const index = entry.iParagraph;
			const paragraph =
				typeof index === "number" && Number.isInteger(index) ? paragraphs[index - 1] : undefined;
			if (!paragraph) throw this.unexpected(`paragraph index ${String(index)} out of range`);
			// The server counts Unicode code points; the editor counts UTF-16 units.
			const toUnits = <T extends { nStart: number; nEnd: number }>(err: T): T => ({
				...err,
				nStart: codePointToUtf16(paragraph.text, err.nStart),
				nEnd: codePointToUtf16(paragraph.text, err.nEnd),
			});
			if (options.grammar) {
				const errors = this.readErrors<RawGrammarError>(
					entry.lGrammarErrors,
					"lGrammarErrors",
					paragraph.text.length,
					"grammar",
				);
				for (const err of errors) issues.push(toIssue(toUnits(err), paragraph.start, "grammar", text));
			}
			if (options.spelling) {
				const errors = this.readErrors<RawSpellingError>(
					entry.lSpellingErrors,
					"lSpellingErrors",
					paragraph.text.length,
					"spelling",
				);
				for (const err of errors) issues.push(toIssue(toUnits(err), paragraph.start, "spelling", text));
			}
		}
		return issues;
	}

	async suggest(word: string): Promise<string[]> {
		const response = await this.post("/suggest/fr", { token: word });
		this.throwServerError(response);
		const { suggestions } = response;
		if (suggestions === undefined) return [];
		if (!isStringArray(suggestions)) throw this.unexpected("suggestions must be a list of strings");
		return suggestions;
	}

	private async post(path: string, params: Record<string, string>): Promise<ServerResponse> {
		// Validated on every request, so no path (check, suggest, test) can skip it.
		const baseUrl = resolveServerUrl(this.baseUrl, this.allowInsecureHttp);
		let timer: number | undefined;
		let timedOut = false;
		const timeout = new Promise<never>((_, reject) => {
			timer = window.setTimeout(() => {
				timedOut = true;
				reject(new Error(t("errors.timeout", { url: baseUrl, seconds: SERVER_TIMEOUT_MS / 1000 })));
			}, SERVER_TIMEOUT_MS);
		});
		let response;
		try {
			const request = requestUrl({
				url: `${baseUrl}${path}`,
				method: "POST",
				contentType: "application/x-www-form-urlencoded; charset=UTF-8",
				body: formEncode(params),
				throw: false,
			});
			// If the timeout wins, the late outcome of the request is ignored.
			request.catch(() => {});
			response = await Promise.race([request, timeout]);
		} catch (error) {
			if (timedOut) throw error;
			throw new Error(t("errors.unreachable", { url: baseUrl, detail: error instanceof Error ? error.message : String(error) }));
		} finally {
			window.clearTimeout(timer);
		}
		if (response.status >= 400) {
			throw new Error(t("errors.httpStatus", { url: baseUrl, status: response.status }));
		}
		let json: unknown;
		try {
			json = response.json;
		} catch {
			throw new Error(t("errors.notJson", { url: baseUrl }));
		}
		if (!isRecord(json)) throw this.unexpected("not a JSON object");
		return json;
	}
}
