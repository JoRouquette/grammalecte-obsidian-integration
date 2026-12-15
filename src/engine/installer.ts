import { requestUrl, type DataAdapter, type Plugin } from "obsidian";
import { unzipSync } from "fflate";
import { ADDON_API_URL, ENGINE_DATA, ENGINE_DIR, ENGINE_FILES } from "./files";

export type ProgressReporter = (message: string) => void;

/** Hosts the add-on archive may be downloaded from. */
export const ALLOWED_DOWNLOAD_HOSTS: readonly string[] = ["addons.mozilla.org", "addons.cdn.mozilla.net"];

/** Largest archive accepted, in bytes (the real one is about 7 MB). */
export const MAX_ARCHIVE_BYTES = 20 * 1024 * 1024;
/** Largest single extracted file, in bytes. */
export const MAX_ENTRY_BYTES = 25 * 1024 * 1024;
/** Largest total of extracted files, in bytes. */
export const MAX_TOTAL_BYTES = 40 * 1024 * 1024;

/** Written last into a fresh install; its presence marks the install as complete. */
export const MANIFEST_FILE = "engine-manifest.json";

const TEMP_SUFFIX = ".tmp";
const BACKUP_SUFFIX = ".old";

export interface EngineManifest {
	version: string;
	archiveSha256: string;
	files: Record<string, string>;
}

let operationInProgress = false;

function pluginDir(plugin: Plugin): string {
	const dir = plugin.manifest.dir;
	if (!dir) throw new Error("Cannot locate the plugin folder.");
	return dir;
}

function engineDir(plugin: Plugin): string {
	return `${pluginDir(plugin)}/${ENGINE_DIR}`;
}

export function enginePath(plugin: Plugin, file: string): string {
	return `${engineDir(plugin)}/${file}`;
}

/** True when the last install finished (manifest present) and every engine file is there. */
export async function isEngineInstalled(plugin: Plugin): Promise<boolean> {
	const adapter = plugin.app.vault.adapter;
	if (!(await adapter.exists(enginePath(plugin, MANIFEST_FILE)))) return false;
	for (const file of ENGINE_FILES) {
		if (!(await adapter.exists(enginePath(plugin, file)))) return false;
	}
	return true;
}

/** Throws unless `raw` is an https address on an allowed Mozilla host. */
export function assertAllowedDownloadUrl(raw: string): URL {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new Error("The Grammalecte download address is not valid.");
	}
	if (url.protocol !== "https:" || url.username !== "" || url.password !== "") {
		throw new Error("The Grammalecte download address must be a plain https address.");
	}
	if (!ALLOWED_DOWNLOAD_HOSTS.includes(url.hostname.toLowerCase())) {
		throw new Error(`Refusing to download the engine from ${url.hostname}.`);
	}
	return url;
}

export interface AddonInfo {
	url: string;
	/** Lowercase hexadecimal SHA-256 announced by the add-on store. */
	sha256: string;
	version: string;
}

/** Reads the download address and checksum from the add-on store's answer. */
export function parseAddonInfo(json: unknown): AddonInfo {
	const current = (json as { current_version?: { version?: unknown; file?: { url?: unknown; hash?: unknown } } } | null)
		?.current_version;
	const url = current?.file?.url;
	if (typeof url !== "string") {
		throw new Error("Could not find the Grammalecte add-on download URL.");
	}
	assertAllowedDownloadUrl(url);
	const hash = current?.file?.hash;
	if (typeof hash !== "string") {
		throw new Error("The add-on store did not provide a checksum; refusing to install.");
	}
	const match = /^([a-z0-9-]+):([0-9a-f]+)$/i.exec(hash);
	if (!match || match[1]!.toLowerCase() !== "sha256" || match[2]!.length !== 64) {
		throw new Error("The add-on checksum is not a SHA-256 value; refusing to install.");
	}
	const version = typeof current?.version === "string" ? current.version : "unknown";
	return { url, sha256: match[2]!.toLowerCase(), version };
}

export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
	const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
	const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Unzips only the engine files, enforcing the size caps from the archive's
 * directory before anything is inflated, then again on the real sizes.
 */
export function extractEngineFiles(archive: Uint8Array): Record<string, Uint8Array> {
	if (archive.byteLength > MAX_ARCHIVE_BYTES) {
		throw new Error("The downloaded archive is larger than expected; refusing to extract it.");
	}
	let declaredTotal = 0;
	// Synchronous on purpose: fflate's async API builds a worker from bundled
	// source, which does not survive bundling; the archive is small enough.
	const files = unzipSync(archive, {
		filter: (file) => {
			if (!(ENGINE_FILES as readonly string[]).includes(file.name)) return false;
			if (file.originalSize > MAX_ENTRY_BYTES) {
				throw new Error(`${file.name} is larger than expected; refusing to extract it.`);
			}
			declaredTotal += file.originalSize;
			if (declaredTotal > MAX_TOTAL_BYTES) {
				throw new Error("The archive expands to more than expected; refusing to extract it.");
			}
			return true;
		},
	});
	let actualTotal = 0;
	for (const [name, content] of Object.entries(files)) {
		actualTotal += content.byteLength;
		if (content.byteLength > MAX_ENTRY_BYTES || actualTotal > MAX_TOTAL_BYTES) {
			throw new Error(`${name} is larger than declared; refusing to install.`);
		}
	}
	return files;
}

/** Checks every expected file is present, non-empty, and that data files are valid JSON. */
export function verifyEngineFiles(files: Record<string, Uint8Array>): void {
	const missing = ENGINE_FILES.filter((file) => !files[file]);
	if (missing.length > 0) {
		throw new Error(`The downloaded archive is missing ${missing.length} engine file(s).`);
	}
	const decoder = new TextDecoder("utf-8", { fatal: true });
	for (const file of ENGINE_FILES) {
		const content = files[file];
		if (!content || content.byteLength === 0) {
			throw new Error(`The engine file ${file} is empty.`);
		}
		if ((ENGINE_DATA as readonly string[]).includes(file)) {
			try {
				JSON.parse(decoder.decode(content));
			} catch {
				throw new Error(`The engine file ${file} is not valid JSON.`);
			}
		}
	}
}

async function withExclusiveOperation<T>(task: () => Promise<T>): Promise<T> {
	if (operationInProgress) {
		throw new Error("Another engine install or removal is already running.");
	}
	operationInProgress = true;
	try {
		return await task();
	} finally {
		operationInProgress = false;
	}
}

/**
 * Downloads the official Grammalecte browser add-on, verifies it, and replaces
 * `<plugin folder>/engine` with its engine files. Any failure leaves the
 * previous installation untouched.
 */
export function installEngine(plugin: Plugin, report: ProgressReporter = () => {}): Promise<void> {
	return withExclusiveOperation(() => doInstall(plugin, report));
}

async function doInstall(plugin: Plugin, report: ProgressReporter): Promise<void> {
	const adapter = plugin.app.vault.adapter;
	const finalDir = engineDir(plugin);
	const tempDir = `${finalDir}${TEMP_SUFFIX}`;
	const backupDir = `${finalDir}${BACKUP_SUFFIX}`;

	report("Looking up the latest Grammalecte release…");
	const info = parseAddonInfo((await requestUrl({ url: ADDON_API_URL })).json);
	report("Downloading the engine (~7 MB)…");
	const response = await requestUrl({ url: info.url });
	const archive = new Uint8Array(response.arrayBuffer);
	if (archive.byteLength > MAX_ARCHIVE_BYTES) {
		throw new Error("The downloaded archive is larger than expected; refusing to install.");
	}

	report("Verifying…");
	const archiveSha256 = await sha256Hex(archive);
	if (archiveSha256 !== info.sha256) {
		throw new Error("The downloaded archive does not match the published checksum; refusing to install.");
	}
	const files = extractEngineFiles(archive);
	verifyEngineFiles(files);

	report("Installing…");
	// A crash between the two renames below can leave only the backup behind.
	if (!(await adapter.exists(finalDir)) && (await adapter.exists(backupDir))) {
		await adapter.rename(backupDir, finalDir);
	}
	await removeIfExists(adapter, tempDir);
	await removeIfExists(adapter, backupDir);
	try {
		const hashes: Record<string, string> = {};
		for (const file of ENGINE_FILES) {
			const content = files[file]!;
			await ensureParentFolder(adapter, `${tempDir}/${file}`);
			await adapter.writeBinary(`${tempDir}/${file}`, toArrayBuffer(content));
			hashes[file] = await sha256Hex(content);
		}
		const manifest: EngineManifest = { version: info.version, archiveSha256, files: hashes };
		// Last, so an interrupted write never looks like a complete install.
		await adapter.write(`${tempDir}/${MANIFEST_FILE}`, JSON.stringify(manifest, null, "\t"));
		await swapDirectories(adapter, tempDir, finalDir, backupDir);
	} catch (error) {
		await removeIfExists(adapter, tempDir).catch(() => {});
		throw error;
	}
	report("Engine installed.");
}

/** Replaces `finalDir` by `tempDir`, restoring the old folder if the second step fails. */
async function swapDirectories(
	adapter: DataAdapter,
	tempDir: string,
	finalDir: string,
	backupDir: string,
): Promise<void> {
	const hadPrevious = await adapter.exists(finalDir);
	if (hadPrevious) await adapter.rename(finalDir, backupDir);
	try {
		await adapter.rename(tempDir, finalDir);
	} catch (error) {
		if (hadPrevious) await adapter.rename(backupDir, finalDir);
		throw error;
	}
	if (hadPrevious) await removeIfExists(adapter, backupDir).catch(() => {});
}

export function removeEngine(plugin: Plugin): Promise<void> {
	return withExclusiveOperation(async () => {
		const adapter = plugin.app.vault.adapter;
		const dir = engineDir(plugin);
		await removeIfExists(adapter, dir);
		await removeIfExists(adapter, `${dir}${TEMP_SUFFIX}`);
		await removeIfExists(adapter, `${dir}${BACKUP_SUFFIX}`);
	});
}

async function removeIfExists(adapter: DataAdapter, path: string): Promise<void> {
	if (await adapter.exists(path)) {
		await adapter.rmdir(path, true);
	}
}

function toArrayBuffer(data: Uint8Array): ArrayBuffer {
	return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
}

async function ensureParentFolder(adapter: DataAdapter, filePath: string): Promise<void> {
	const segments = filePath.split("/").slice(0, -1);
	let current = "";
	for (const segment of segments) {
		current = current ? `${current}/${segment}` : segment;
		if (!(await adapter.exists(current))) {
			await adapter.mkdir(current);
		}
	}
}
