import { createHash } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import type { Plugin } from "obsidian";
import { beforeEach, describe, expect, it } from "vitest";
import { ADDON_API_URL, ENGINE_DIR, ENGINE_FILES } from "../src/engine/files";
import { MANIFEST_FILE, installEngine, isEngineInstalled, removeEngine } from "../src/engine/installer";
import { requestUrl, setRequestHandler, setResponse } from "./stubs/obsidian";

const PLUGIN_DIR = "config/plugins/grammalecte";
const ARCHIVE_URL = "https://addons.mozilla.org/firefox/downloads/file/1/grammalecte.xpi";

/** In-memory stand-in for the vault adapter that records every mutation. */
class MemoryAdapter {
	files = new Map<string, Uint8Array>();
	folders = new Set<string>();
	mutations: string[] = [];

	exists(path: string): Promise<boolean> {
		const prefix = `${path}/`;
		const found =
			this.files.has(path) ||
			this.folders.has(path) ||
			[...this.files.keys()].some((key) => key.startsWith(prefix));
		return Promise.resolve(found);
	}

	mkdir(path: string): Promise<void> {
		this.mutations.push(`mkdir ${path}`);
		this.folders.add(path);
		return Promise.resolve();
	}

	readBinary(path: string): Promise<ArrayBuffer> {
		const bytes = this.files.get(path);
		if (!bytes) return Promise.reject(new Error(`ENOENT ${path}`));
		return Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
	}

	read(path: string): Promise<string> {
		const bytes = this.files.get(path);
		if (!bytes) return Promise.reject(new Error(`ENOENT ${path}`));
		return Promise.resolve(new TextDecoder().decode(bytes));
	}

	writeBinary(path: string, data: ArrayBuffer): Promise<void> {
		this.mutations.push(`write ${path}`);
		this.files.set(path, new Uint8Array(data.slice(0)));
		return Promise.resolve();
	}

	write(path: string, data: string): Promise<void> {
		this.mutations.push(`write ${path}`);
		this.files.set(path, new TextEncoder().encode(data));
		return Promise.resolve();
	}

	rename(from: string, to: string): Promise<void> {
		this.mutations.push(`rename ${from} ${to}`);
		for (const [key, value] of [...this.files]) {
			if (key.startsWith(`${from}/`)) {
				this.files.delete(key);
				this.files.set(`${to}${key.slice(from.length)}`, value);
			}
		}
		for (const folder of [...this.folders]) {
			if (folder === from || folder.startsWith(`${from}/`)) {
				this.folders.delete(folder);
				this.folders.add(`${to}${folder.slice(from.length)}`);
			}
		}
		return Promise.resolve();
	}

	rmdir(path: string, recursive: boolean): Promise<void> {
		this.mutations.push(`rmdir ${path}`);
		expect(recursive).toBe(true);
		const prefix = `${path}/`;
		for (const key of [...this.files.keys()]) {
			if (key.startsWith(prefix)) this.files.delete(key);
		}
		for (const folder of [...this.folders]) {
			if (folder === path || folder.startsWith(prefix)) this.folders.delete(folder);
		}
		return Promise.resolve();
	}
}

function makePlugin(adapter: MemoryAdapter, dir?: string | null): Plugin {
	return {
		manifest: { id: "grammalecte", dir: dir === null ? undefined : (dir ?? PLUGIN_DIR) },
		app: { vault: { adapter } },
	} as unknown as Plugin;
}

/** Data files must hold valid JSON, the rest can be any non-empty text. */
function contentOf(file: string): string {
	return file.endsWith(".json") ? "{}" : `content of ${file}`;
}

function engineArchive(
	overrides: Record<string, string | null> = {},
	extra: Record<string, string> = {},
): ArrayBuffer {
	const entries: Record<string, Uint8Array> = {};
	for (const file of ENGINE_FILES) {
		const content = overrides[file];
		if (content === null) continue;
		entries[file] = strToU8(content ?? contentOf(file));
	}
	for (const [name, content] of Object.entries(extra)) entries[name] = strToU8(content);
	const zipped = zipSync(entries);
	return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength);
}

function serveArchive(archive: ArrayBuffer): void {
	setRequestHandler((param) => {
		if (param.url === ADDON_API_URL) {
			const hash = `sha256:${createHash("sha256").update(new Uint8Array(archive)).digest("hex")}`;
			return { json: { current_version: { file: { url: ARCHIVE_URL, hash } } } };
		}
		if (param.url === ARCHIVE_URL) return { arrayBuffer: archive };
		return { status: 404, text: "unexpected URL" };
	});
}

const installedPaths = ENGINE_FILES.map((file) => `${PLUGIN_DIR}/${ENGINE_DIR}/${file}`);
const manifestPath = `${PLUGIN_DIR}/${ENGINE_DIR}/${MANIFEST_FILE}`;

describe("engine installer", () => {
	let adapter: MemoryAdapter;
	let plugin: Plugin;

	beforeEach(() => {
		adapter = new MemoryAdapter();
		plugin = makePlugin(adapter);
	});

	it("lists the 21 files of the engine", () => {
		expect(ENGINE_FILES).toHaveLength(21);
		expect(new Set(ENGINE_FILES).size).toBe(21);
	});

	it("writes every engine file under <dir>/engine/", async () => {
		serveArchive(engineArchive());
		const messages: string[] = [];
		await installEngine(plugin, (message) => messages.push(message));

		expect([...adapter.files.keys()].sort()).toEqual([...installedPaths, manifestPath].sort());
		for (const file of ENGINE_FILES) {
			const stored = adapter.files.get(`${PLUGIN_DIR}/${ENGINE_DIR}/${file}`);
			expect(new TextDecoder().decode(stored)).toBe(contentOf(file));
		}
		expect(requestUrl).toHaveBeenCalledTimes(2);
		expect(messages.at(-1)).toBe("Engine installed.");
		expect(await isEngineInstalled(plugin)).toBe(true);
	});

	it("writes only whitelisted entries and ignores stray or traversing ones", async () => {
		serveArchive(
			engineArchive(
				{},
				{
					"../manifest.json": "{}",
					"grammalecte/../../evil.js": "evil()",
					"grammalecte/extra.js": "extra()",
					"main.js": "overwritten",
				},
			),
		);
		await installEngine(plugin);

		expect([...adapter.files.keys()].sort()).toEqual([...installedPaths, manifestPath].sort());
		const everything = [...adapter.files.keys(), ...adapter.folders, ...adapter.mutations].join("\n");
		expect(everything).not.toContain("evil");
		expect(everything).not.toContain("/manifest.json");
		expect(everything).not.toContain("extra.js");
		expect(everything).not.toContain("..");
	});

	it("fails without writing anything when a required file is missing", async () => {
		const missing = ENGINE_FILES[ENGINE_FILES.length - 1]!;
		serveArchive(engineArchive({ [missing]: null }));
		await expect(installEngine(plugin)).rejects.toThrow("missing 1 engine file(s)");
		expect(adapter.mutations).toEqual([]);
		expect(adapter.files.size).toBe(0);
	});

	it("fails readably when the add-on answer has no download URL", async () => {
		for (const json of [{}, { current_version: {} }, { current_version: { file: {} } }]) {
			setResponse({ json });
			await expect(installEngine(plugin)).rejects.toThrow(
				"Could not find the Grammalecte add-on download URL.",
			);
		}
		expect(adapter.mutations).toEqual([]);
	});

	it("is idempotent and refreshes the files on reinstall", async () => {
		serveArchive(engineArchive());
		await installEngine(plugin);
		const first = new Map(adapter.files);

		await installEngine(plugin);
		expect(adapter.files).toEqual(first);
		expect(adapter.files.size).toBe(ENGINE_FILES.length + 1);

		const changed = ENGINE_FILES[0]!;
		serveArchive(engineArchive({ [changed]: "new content" }));
		await installEngine(plugin);
		expect(adapter.files.size).toBe(ENGINE_FILES.length + 1);
		expect(new TextDecoder().decode(adapter.files.get(`${PLUGIN_DIR}/${ENGINE_DIR}/${changed}`))).toBe(
			"new content",
		);
	});

	it("refuses to install when the plugin folder is unknown", async () => {
		serveArchive(engineArchive());
		await expect(installEngine(makePlugin(adapter, null))).rejects.toThrow(
			"Cannot locate the plugin folder.",
		);
		expect(adapter.mutations).toEqual([]);
	});

	describe("isEngineInstalled", () => {
		it("is false on an empty plugin folder", async () => {
			expect(await isEngineInstalled(plugin)).toBe(false);
		});

		it("is false as soon as one file is missing", async () => {
			serveArchive(engineArchive());
			await installEngine(plugin);
			expect(await isEngineInstalled(plugin)).toBe(true);
			for (const path of installedPaths) {
				const saved = adapter.files.get(path)!;
				adapter.files.delete(path);
				expect(await isEngineInstalled(plugin), path).toBe(false);
				adapter.files.set(path, saved);
			}
			expect(await isEngineInstalled(plugin)).toBe(true);
		});
	});

	describe("removeEngine", () => {
		it("deletes the engine folder and nothing else", async () => {
			serveArchive(engineArchive());
			await installEngine(plugin);
			adapter.files.set(`${PLUGIN_DIR}/data.json`, strToU8("{}"));
			await removeEngine(plugin);
			expect([...adapter.files.keys()]).toEqual([`${PLUGIN_DIR}/data.json`]);
			expect(await isEngineInstalled(plugin)).toBe(false);
		});

		it("does nothing when the folder is absent", async () => {
			await expect(removeEngine(plugin)).resolves.toBeUndefined();
			expect(adapter.mutations).toEqual([]);
		});
	});
});
