/**
 * Minimal, scriptable stand-in for the parts of the Obsidian API used in tests.
 * Nothing here touches the network: `requestUrl` answers from a handler the
 * test installs with `setRequestHandler`, and records every call.
 */
import { vi } from "vitest";

export interface RequestUrlParam {
	url: string;
	method?: string;
	contentType?: string;
	body?: string | ArrayBuffer;
	headers?: Record<string, string>;
	throw?: boolean;
}

/** What a handler may return; missing fields get sensible defaults. */
export interface StubResponse {
	status?: number;
	headers?: Record<string, string>;
	text?: string;
	/** Value returned by `.json`; defaults to parsing `text`. */
	json?: unknown;
	arrayBuffer?: ArrayBuffer;
}

export interface RequestUrlResponse {
	status: number;
	headers: Record<string, string>;
	text: string;
	json: unknown;
	arrayBuffer: ArrayBuffer;
}

export type RequestHandler = (
	param: RequestUrlParam,
) => StubResponse | Promise<StubResponse>;

const unconfigured: RequestHandler = (param) => {
	throw new Error(`No request handler configured for ${param.url}`);
};

let handler: RequestHandler = unconfigured;

/** Installs the function that answers every `requestUrl` call. */
export function setRequestHandler(next: RequestHandler): void {
	handler = next;
}

/** Answers every request with the same response. */
export function setResponse(response: StubResponse): void {
	handler = () => response;
}

/**
 * Handler that performs a real HTTP request. Only for the optional tests that
 * target a real Grammalecte server; everything else must stay offline.
 */
export const realFetchHandler: RequestHandler = async (param) => {
	const response = await fetch(param.url, {
		method: param.method ?? "GET",
		headers: param.contentType ? { "Content-Type": param.contentType } : undefined,
		body: param.body as string | undefined,
	});
	return { status: response.status, text: await response.text() };
};

function toResponse(raw: StubResponse): RequestUrlResponse {
	const text = raw.text ?? (raw.json !== undefined ? JSON.stringify(raw.json) : "");
	return {
		status: raw.status ?? 200,
		headers: raw.headers ?? {},
		text,
		get json(): unknown {
			return raw.json !== undefined ? raw.json : (JSON.parse(text) as unknown);
		},
		get arrayBuffer(): ArrayBuffer {
			return raw.arrayBuffer ?? new TextEncoder().encode(text).buffer;
		},
	};
}

/**
 * Like the real function, rejects on HTTP status >= 400 unless `throw: false`.
 * The result's `json` getter throws when the body is not JSON, as the real one.
 */
export const requestUrl = vi.fn(async (param: RequestUrlParam | string): Promise<RequestUrlResponse> => {
	const normalised: RequestUrlParam = typeof param === "string" ? { url: param } : param;
	const response = toResponse(await handler(normalised));
	if (response.status >= 400 && normalised.throw !== false) {
		throw new Error(`Request failed, status ${response.status}`);
	}
	return response;
});

/** Clears recorded calls and restores the "nothing configured" handler. */
export function resetRequestStub(): void {
	requestUrl.mockClear();
	handler = unconfigured;
}

/** Messages of every Notice created since the last reset. */
export const notices: string[] = [];

export function resetNotices(): void {
	notices.length = 0;
}

function plainText(message: string | DocumentFragment): string {
	return typeof message === "string" ? message : (message.textContent ?? "");
}

export class Notice {
	constructor(
		public message: string | DocumentFragment,
		public duration?: number,
	) {
		notices.push(plainText(message));
	}
	setMessage(message: string | DocumentFragment): this {
		this.message = message;
		notices.push(plainText(message));
		return this;
	}
	hide(): void {}
}

export class Menu {
	items: { title: string; onClick?: () => void; disabled?: boolean }[] = [];
	addItem(callback: (item: MenuItem) => void): this {
		const item = new MenuItem();
		callback(item);
		this.items.push(item.data);
		return this;
	}
	addSeparator(): this {
		return this;
	}
	showAtMouseEvent(): this {
		return this;
	}
	showAtPosition(): this {
		return this;
	}
}

export class MenuItem {
	data: { title: string; onClick?: () => void; disabled?: boolean } = { title: "" };
	setTitle(title: string): this {
		this.data.title = title;
		return this;
	}
	setIcon(): this {
		return this;
	}
	setDisabled(disabled: boolean): this {
		this.data.disabled = disabled;
		return this;
	}
	onClick(callback: () => void): this {
		this.data.onClick = callback;
		return this;
	}
}

/** Language reported by the stub; tests change it with setStubLanguage. */
let stubLanguage = "en";

export function setStubLanguage(code: string): void {
	stubLanguage = code;
}

export function getLanguage(): string {
	return stubLanguage;
}

export const Platform = { isMobile: false, isDesktop: true, isDesktopApp: true };

export class App {
	vault: unknown = {};
	workspace: unknown = {};
}

export class Plugin {
	manifest: { id: string; dir?: string } = { id: "grammalecte" };
	constructor(
		public app: App = new App(),
		manifest?: { id: string; dir?: string },
	) {
		if (manifest) this.manifest = manifest;
	}
	loadData(): Promise<unknown> {
		return Promise.resolve(null);
	}
	saveData(): Promise<void> {
		return Promise.resolve();
	}
	registerEditorExtension(): void {}
	addStatusBarItem(): unknown {
		return {};
	}
	addRibbonIcon(): unknown {
		return {};
	}
	addCommand(): unknown {
		return {};
	}
	addSettingTab(): void {}
	registerEvent(): void {}
	registerView(): void {}
}

export class PluginSettingTab {
	containerEl: unknown = {};
	constructor(
		public app: App,
		public plugin: Plugin,
	) {}
}

export class MarkdownView {}

export class ItemView {
	contentEl: unknown = {};
	constructor(public leaf: unknown = {}) {}
}

export function setIcon(): void {}

export class Modal {
	contentEl = { empty: vi.fn(), createEl: vi.fn() };
	constructor(public app: App) {}
	open(): void {}
	close(): void {}
}

/** Chainable no-op builder, enough to construct settings screens. */
export class Setting {
	constructor(public containerEl: unknown) {}
	setName(): this {
		return this;
	}
	setDesc(): this {
		return this;
	}
	setHeading(): this {
		return this;
	}
	addText(): this {
		return this;
	}
	addToggle(): this {
		return this;
	}
	addDropdown(): this {
		return this;
	}
	addButton(): this {
		return this;
	}
	addExtraButton(): this {
		return this;
	}
	addSlider(): this {
		return this;
	}
}
