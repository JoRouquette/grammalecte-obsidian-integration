import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requestUrl = vi.hoisted(() => vi.fn());
vi.mock("obsidian", () => ({ requestUrl }));

import { DICTIONARY_BUILDER, ENGINE_DATA, ENGINE_FILES } from "../src/engine/files";
import { setLocale } from "../src/i18n";
import {
	MANIFEST_FILE,
	readVerifiedEngine,
	assertAllowedDownloadUrl,
	extractEngineFiles,
	engineBuildsWords,
	installEngine,
	engineStatus,
	isEngineInstalled,
	parseAddonInfo,
	removeEngine,
} from "../src/engine/installer";

const PLUGIN_DIR = "config/plugins/grammalecte";
const GOOD_URL = "https://addons.mozilla.org/firefox/downloads/file/1/grammalecte.xpi";

class MemoryAdapter {
	files = new Map<string, Uint8Array>();
	dirs = new Set<string>(["config", "config/plugins", PLUGIN_DIR]);
	/** Makes the next rename whose target matches throw. */
	failRenameTo: string | null = null;

	async exists(path: string): Promise<boolean> {
		return this.files.has(path) || this.dirs.has(path);
	}
	async mkdir(path: string): Promise<void> {
		this.dirs.add(path);
	}
	async readBinary(path: string): Promise<ArrayBuffer> {
		const bytes = this.files.get(path);
		if (!bytes) throw new Error(`ENOENT ${path}`);
		return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
	}
	async read(path: string): Promise<string> {
		return this.text(path);
	}
	async writeBinary(path: string, data: ArrayBuffer): Promise<void> {
		this.files.set(path, new Uint8Array(data.slice(0)));
	}
	async write(path: string, data: string): Promise<void> {
		this.files.set(path, new TextEncoder().encode(data));
	}
	async rmdir(path: string): Promise<void> {
		for (const key of [...this.files.keys()]) if (key.startsWith(`${path}/`)) this.files.delete(key);
		for (const dir of [...this.dirs]) if (dir === path || dir.startsWith(`${path}/`)) this.dirs.delete(dir);
	}
	async rename(from: string, to: string): Promise<void> {
		if (this.failRenameTo === to) {
			this.failRenameTo = null;
			throw new Error("rename failed");
		}
		for (const [key, value] of [...this.files]) {
			if (key.startsWith(`${from}/`)) {
				this.files.delete(key);
				this.files.set(`${to}${key.slice(from.length)}`, value);
			}
		}
		for (const dir of [...this.dirs]) {
			if (dir === from || dir.startsWith(`${from}/`)) {
				this.dirs.delete(dir);
				this.dirs.add(`${to}${dir.slice(from.length)}`);
			}
		}
	}
	text(path: string): string {
		return new TextDecoder().decode(this.files.get(path));
	}
}

function makePlugin(adapter: MemoryAdapter) {
	return { manifest: { dir: PLUGIN_DIR }, app: { vault: { adapter } } } as never;
}

function engineArchive(overrides: Record<string, string> = {}): Uint8Array {
	const entries: Record<string, Uint8Array> = {};
	for (const file of ENGINE_FILES) {
		const isData = (ENGINE_DATA as readonly string[]).includes(file);
		entries[file] = new TextEncoder().encode(overrides[file] ?? (isData ? "{}" : "var x = 1;"));
	}
	entries["README.txt"] = new TextEncoder().encode("ignored");
	return zipSync(entries);
}

function sha256(bytes: Uint8Array): string {
	return createHash("sha256").update(bytes).digest("hex");
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Mocks the AMO answer, then the archive download. */
function serve(archive: Uint8Array, file: { url?: string; hash?: string | null } = {}): void {
	const hash = file.hash === undefined ? `sha256:${sha256(archive)}` : file.hash;
	requestUrl.mockReset();
	requestUrl
		.mockResolvedValueOnce({
			json: { current_version: { version: "7.1.0", file: { url: file.url ?? GOOD_URL, ...(hash === null ? {} : { hash }) } } },
		})
		.mockResolvedValueOnce({ arrayBuffer: toArrayBuffer(archive) });
}

/** Seeds a complete previous install whose files all say "old", with a matching install record. */
function seedOldInstall(adapter: MemoryAdapter): void {
	adapter.dirs.add(`${PLUGIN_DIR}/engine`);
	const old = new TextEncoder().encode("old");
	const files: Record<string, string> = {};
	for (const file of ENGINE_FILES) {
		adapter.files.set(`${PLUGIN_DIR}/engine/${file}`, old);
		files[file] = sha256(old);
	}
	const manifest = { version: "old", archiveSha256: "", files };
	adapter.files.set(`${PLUGIN_DIR}/engine/${MANIFEST_FILE}`, new TextEncoder().encode(JSON.stringify(manifest)));
}

let adapter: MemoryAdapter;
beforeEach(() => {
	adapter = new MemoryAdapter();
});

describe("assertAllowedDownloadUrl", () => {
	it("allows https on the two Mozilla hosts only", () => {
		expect(() => assertAllowedDownloadUrl("https://addons.mozilla.org/x.xpi")).not.toThrow();
		expect(() => assertAllowedDownloadUrl("https://addons.cdn.mozilla.net/x.xpi")).not.toThrow();
		for (const raw of [
			"http://addons.mozilla.org/x.xpi",
			"https://evil.example/x.xpi",
			"https://addons.mozilla.org.evil.example/x.xpi",
			"https://user@addons.mozilla.org/x.xpi",
			"nonsense",
		]) {
			expect(() => assertAllowedDownloadUrl(raw)).toThrow();
		}
	});
});

describe("parseAddonInfo", () => {
	const base = (hash: unknown) => ({ current_version: { file: { url: GOOD_URL, hash } } });

	it("requires a sha256:<hex> checksum", () => {
		const hex = "a".repeat(64);
		expect(parseAddonInfo(base(`sha256:${hex.toUpperCase()}`)).sha256).toBe(hex);
		expect(() => parseAddonInfo(base(undefined))).toThrow(/checksum/);
		expect(() => parseAddonInfo(base(`sha512:${"a".repeat(128)}`))).toThrow(/SHA-256/);
		expect(() => parseAddonInfo(base("sha256:abc"))).toThrow(/SHA-256/);
		expect(() => parseAddonInfo(base(hex))).toThrow(/SHA-256/);
	});

	it("refuses a download address outside the allowed hosts", () => {
		expect(() => parseAddonInfo({ current_version: { file: { url: "https://evil.example/x", hash: `sha256:${"a".repeat(64)}` } } })).toThrow();
	});
});

describe("extractEngineFiles", () => {
	it("refuses an archive over the size cap", () => {
		expect(() => extractEngineFiles(new Uint8Array(20 * 1024 * 1024 + 1))).toThrow(/larger than expected/);
	});

	it("refuses an entry that inflates past the per-file cap", () => {
		const big = zipSync({ [ENGINE_FILES[0]!]: new Uint8Array(26 * 1024 * 1024) });
		expect(big.byteLength).toBeLessThan(20 * 1024 * 1024);
		expect(() => extractEngineFiles(big)).toThrow(/larger than expected/);
	});

	it("refuses a total past the cap and ignores unlisted entries", () => {
		const entries: Record<string, Uint8Array> = {};
		for (const file of ENGINE_FILES.slice(0, 3)) entries[file] = new Uint8Array(15 * 1024 * 1024);
		expect(() => extractEngineFiles(zipSync(entries))).toThrow(/expands to more than expected/);
		const unlistedOnly = zipSync({ "other.bin": new Uint8Array(30 * 1024 * 1024) });
		expect(extractEngineFiles(unlistedOnly)).toEqual({});
	}, 30_000);
});

describe("installEngine", () => {
	it("installs a verified archive and marks it complete last", async () => {
		serve(engineArchive());
		const writes: string[] = [];
		const original = adapter.writeBinary.bind(adapter);
		adapter.writeBinary = async (path, data) => {
			writes.push(path);
			return original(path, data);
		};
		const plugin = makePlugin(adapter);
		expect(await isEngineInstalled(plugin)).toBe(false);
		await installEngine(plugin);
		expect(await isEngineInstalled(plugin)).toBe(true);
		expect(writes.length).toBe(ENGINE_FILES.length);
		const manifest = JSON.parse(adapter.text(`${PLUGIN_DIR}/engine/${MANIFEST_FILE}`)) as { version: string; files: Record<string, string> };
		expect(manifest.version).toBe("7.1.0");
		expect(Object.keys(manifest.files)).toHaveLength(ENGINE_FILES.length);
		expect(await adapter.exists(`${PLUGIN_DIR}/engine.tmp`)).toBe(false);
		expect(await adapter.exists(`${PLUGIN_DIR}/engine.old`)).toBe(false);
	});

	it("treats an engine folder without the manifest as not installed", async () => {
		seedOldInstall(adapter);
		adapter.files.delete(`${PLUGIN_DIR}/engine/${MANIFEST_FILE}`);
		expect(await isEngineInstalled(makePlugin(adapter))).toBe(false);
	});

	it("reports an absent engine the same way whatever the interface language", async () => {
		setLocale("fr");
		try {
			expect(await engineStatus(makePlugin(adapter))).toEqual({ installed: false });
		} finally {
			setLocale("en");
		}
	});

	it("tells an absent engine from a damaged one", async () => {
		const plugin = makePlugin(adapter);
		expect(await engineStatus(plugin)).toEqual({ installed: false });
		seedOldInstall(adapter);
		expect(await engineStatus(plugin)).toEqual({ installed: true });
		adapter.files.set(`${PLUGIN_DIR}/engine/${ENGINE_FILES[0]}`, new Uint8Array([1, 2, 3]));
		const status = await engineStatus(plugin);
		expect(status.installed).toBe(false);
		expect(status.problem).toMatch(/does not match its install record/);
	});

	it("gives an actionable message when the backup cannot be put back while reading", async () => {
		seedOldInstall(adapter);
		await adapter.rename(`${PLUGIN_DIR}/engine`, `${PLUGIN_DIR}/engine.old`);
		adapter.failRenameTo = `${PLUGIN_DIR}/engine`;
		await expect(readVerifiedEngine(makePlugin(adapter))).rejects.toThrow(/Press Remove/);
	});

	it.each([
		["a missing checksum", { hash: null }, /checksum/],
		["another algorithm", { hash: `sha512:${"a".repeat(128)}` }, /SHA-256/],
		["a different checksum", { hash: `sha256:${"0".repeat(64)}` }, /does not match/],
		["a foreign host", { url: "https://evil.example/x.xpi" }, /Refusing|download/],
		["plain http", { url: "http://addons.mozilla.org/x.xpi" }, /https/],
	])("refuses %s and keeps the previous install", async (_label, file, message) => {
		seedOldInstall(adapter);
		serve(engineArchive(), file);
		await expect(installEngine(makePlugin(adapter))).rejects.toThrow(message);
		expect(adapter.text(`${PLUGIN_DIR}/engine/${ENGINE_FILES[0]!}`)).toBe("old");
		expect(await isEngineInstalled(makePlugin(adapter))).toBe(true);
	});

	it("does not download from a foreign host", async () => {
		serve(engineArchive(), { url: "https://evil.example/x.xpi" });
		await expect(installEngine(makePlugin(adapter))).rejects.toThrow();
		expect(requestUrl).toHaveBeenCalledTimes(1);
	});

	it("refuses an archive with an empty file, leaving no partial folder", async () => {
		seedOldInstall(adapter);
		serve(engineArchive({ [ENGINE_FILES[0]!]: "" }));
		await expect(installEngine(makePlugin(adapter))).rejects.toThrow(/empty/);
		expect(adapter.text(`${PLUGIN_DIR}/engine/${ENGINE_FILES[0]!}`)).toBe("old");
		expect(await adapter.exists(`${PLUGIN_DIR}/engine.tmp`)).toBe(false);
	});

	it("refuses a data file that is not JSON", async () => {
		serve(engineArchive({ [ENGINE_DATA[0]]: "not json" }));
		await expect(installEngine(makePlugin(adapter))).rejects.toThrow(/not valid JSON/);
		expect(await adapter.exists(`${PLUGIN_DIR}/engine`)).toBe(false);
	});

	it("refuses an archive missing an engine file", async () => {
		const partial = zipSync({ [ENGINE_FILES[0]!]: new TextEncoder().encode("x") });
		serve(partial);
		await expect(installEngine(makePlugin(adapter))).rejects.toThrow(/missing/);
	});

	it("keeps the old install when a write fails midway", async () => {
		seedOldInstall(adapter);
		serve(engineArchive());
		let count = 0;
		const original = adapter.writeBinary.bind(adapter);
		adapter.writeBinary = async (path, data) => {
			if (++count === 5) throw new Error("disk full");
			return original(path, data);
		};
		await expect(installEngine(makePlugin(adapter))).rejects.toThrow("disk full");
		expect(adapter.text(`${PLUGIN_DIR}/engine/${ENGINE_FILES[0]!}`)).toBe("old");
		expect(await isEngineInstalled(makePlugin(adapter))).toBe(true);
		expect(await adapter.exists(`${PLUGIN_DIR}/engine.tmp`)).toBe(false);
	});

	it("restores the old install when the final rename fails", async () => {
		seedOldInstall(adapter);
		serve(engineArchive());
		adapter.failRenameTo = `${PLUGIN_DIR}/engine`;
		await expect(installEngine(makePlugin(adapter))).rejects.toThrow("rename failed");
		expect(adapter.text(`${PLUGIN_DIR}/engine/${ENGINE_FILES[0]!}`)).toBe("old");
		expect(await adapter.exists(`${PLUGIN_DIR}/engine.tmp`)).toBe(false);
	});

	it("replaces an existing install on success", async () => {
		seedOldInstall(adapter);
		serve(engineArchive());
		await installEngine(makePlugin(adapter));
		expect(adapter.text(`${PLUGIN_DIR}/engine/${ENGINE_FILES[0]!}`)).toBe("var x = 1;");
		expect(await adapter.exists(`${PLUGIN_DIR}/engine.old`)).toBe(false);
	});

	it("refuses to run two operations at once", async () => {
		serve(engineArchive());
		const plugin = makePlugin(adapter);
		const first = installEngine(plugin);
		await expect(installEngine(plugin)).rejects.toThrow(/already running/);
		await expect(removeEngine(plugin)).rejects.toThrow(/already running/);
		await first;
	});
});

describe("removeEngine", () => {
	it("deletes the engine and leftovers", async () => {
		seedOldInstall(adapter);
		adapter.dirs.add(`${PLUGIN_DIR}/engine.tmp`);
		await removeEngine(makePlugin(adapter));
		expect(await adapter.exists(`${PLUGIN_DIR}/engine`)).toBe(false);
		expect(await adapter.exists(`${PLUGIN_DIR}/engine.tmp`)).toBe(false);
	});
});

describe("engine integrity and recovery", () => {
	it("hands out the files of an intact install", async () => {
		seedOldInstall(adapter);
		const files = await readVerifiedEngine(makePlugin(adapter));
		expect(Object.keys(files)).toHaveLength(ENGINE_FILES.length);
	});

	it("refuses a file changed since the install, and reports the engine as not installed", async () => {
		seedOldInstall(adapter);
		const tampered = `${PLUGIN_DIR}/engine/${ENGINE_FILES[3]!}`;
		adapter.files.set(tampered, new TextEncoder().encode("evil()"));
		await expect(readVerifiedEngine(makePlugin(adapter))).rejects.toThrow(/does not match its install record/);
		expect(await isEngineInstalled(makePlugin(adapter))).toBe(false);
	});

	it("refuses an unreadable install record", async () => {
		seedOldInstall(adapter);
		adapter.files.set(`${PLUGIN_DIR}/engine/${MANIFEST_FILE}`, new TextEncoder().encode("not json"));
		await expect(readVerifiedEngine(makePlugin(adapter))).rejects.toThrow(/unreadable/);
	});

	it("puts the backup folder back when a crash left only that", async () => {
		seedOldInstall(adapter);
		await adapter.rename(`${PLUGIN_DIR}/engine`, `${PLUGIN_DIR}/engine.old`);
		expect(await adapter.exists(`${PLUGIN_DIR}/engine`)).toBe(false);
		expect(await isEngineInstalled(makePlugin(adapter))).toBe(true);
		expect(await adapter.exists(`${PLUGIN_DIR}/engine`)).toBe(true);
		expect(await adapter.exists(`${PLUGIN_DIR}/engine.old`)).toBe(false);
	});

	it("does not hold up a load while the download is pending", async () => {
		seedOldInstall(adapter);
		let release: (value: unknown) => void = () => {};
		requestUrl.mockReset();
		requestUrl.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
		const plugin = makePlugin(adapter);
		const install = installEngine(plugin);
		install.catch(() => {});
		// The install is stuck on the network: the old engine can still be read.
		const files = await readVerifiedEngine(plugin);
		expect(Object.keys(files)).toHaveLength(ENGINE_FILES.length);
		release({ json: {} });
		await expect(install).rejects.toThrow();
	});

	it("does not bring a removed engine back from a leftover backup", async () => {
		seedOldInstall(adapter);
		await adapter.rename(`${PLUGIN_DIR}/engine`, `${PLUGIN_DIR}/engine.old`);
		seedOldInstall(adapter);
		const plugin = makePlugin(adapter);
		const failing = adapter.rmdir.bind(adapter);
		adapter.rmdir = async (path: string) => {
			if (path.endsWith("/engine")) throw new Error("locked");
			return failing(path);
		};
		await expect(removeEngine(plugin)).rejects.toThrow("locked");
		// The backup was removed first: reading does not restore an old engine over nothing.
		expect(await adapter.exists(`${PLUGIN_DIR}/engine.old`)).toBe(false);
	});

	it("stops the install with a clear message when the backup cannot be put back", async () => {
		seedOldInstall(adapter);
		await adapter.rename(`${PLUGIN_DIR}/engine`, `${PLUGIN_DIR}/engine.old`);
		serve(engineArchive());
		adapter.failRenameTo = `${PLUGIN_DIR}/engine`;
		await expect(installEngine(makePlugin(adapter))).rejects.toThrow(/Press Remove/);
	});

	it("never mixes two versions when a load starts during an install", async () => {
		seedOldInstall(adapter);
		serve(engineArchive());
		const plugin = makePlugin(adapter);
		const install = installEngine(plugin);
		const read = readVerifiedEngine(plugin);
		await install;
		const files = await read;
		const versions = new Set(ENGINE_FILES.filter((f) => !(ENGINE_DATA as readonly string[]).includes(f)).map((f) => new TextDecoder().decode(files[f])));
		expect(versions.size).toBe(1);
	});

});

describe("the dictionary builder", () => {
	const builder = () => `${PLUGIN_DIR}/engine/${DICTIONARY_BUILDER}`;
	const withBuilder = (): Uint8Array => {
		const entries: Record<string, Uint8Array> = {};
		for (const file of [...ENGINE_FILES, DICTIONARY_BUILDER]) {
			const isData = (ENGINE_DATA as readonly string[]).includes(file);
			entries[file] = new TextEncoder().encode(isData ? "{}" : "var x = 1;");
		}
		return zipSync(entries);
	};

	it("is installed and verified when the archive holds it", async () => {
		serve(withBuilder());
		const plugin = makePlugin(adapter);
		await installEngine(plugin);
		expect(await engineBuildsWords(plugin)).toBe(true);
		expect((await readVerifiedEngine(plugin))[DICTIONARY_BUILDER]).toBeDefined();
		adapter.files.set(builder(), new Uint8Array([1]));
		expect(await isEngineInstalled(plugin)).toBe(false);
	});

	it("is not needed by an engine installed before", async () => {
		seedOldInstall(adapter);
		const plugin = makePlugin(adapter);
		expect(await isEngineInstalled(plugin)).toBe(true);
		expect(await engineBuildsWords(plugin)).toBe(false);
	});
});
