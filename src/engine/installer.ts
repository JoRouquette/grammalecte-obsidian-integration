import { requestUrl, type DataAdapter, type Plugin } from "obsidian";
import { unzipSync } from "fflate";
import { ADDON_API_URL, DICTIONARY_BUILDER, ENGINE_DATA, ENGINE_DIR, ENGINE_FILES } from "./files";
import { t } from "../i18n";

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
let queueTail: Promise<void> = Promise.resolve();

/**
 * Runs `task` once every earlier read and write of the engine folder is done, so
 * a load never sees a folder halfway through a swap and a swap never starts
 * under a load.
 */
function serialized<T>(task: () => Promise<T>): Promise<T> {
	const run = queueTail.then(task);
	queueTail = run.then(
		() => undefined,
		() => undefined,
	);
	return run;
}

/** Raised when no engine is installed, so callers can tell it from a damaged install without comparing text. */
class EngineNotInstalledError extends Error {
	constructor() {
		super(t("errors.engineNotInstalled"));
	}
}

function pluginDir(plugin: Plugin): string {
	const dir = plugin.manifest.dir;
	if (!dir) throw new Error(t("errors.pluginFolder"));
	return dir;
}

function engineDir(plugin: Plugin): string {
	return `${pluginDir(plugin)}/${ENGINE_DIR}`;
}

export function enginePath(plugin: Plugin, file: string): string {
	return `${engineDir(plugin)}/${file}`;
}

/** A crash between the two renames of a swap leaves only the backup folder: put it back. */
async function recoverInterruptedSwap(plugin: Plugin): Promise<void> {
	const adapter = plugin.app.vault.adapter;
	const dir = engineDir(plugin);
	const backup = `${dir}${BACKUP_SUFFIX}`;
	try {
		if (!(await adapter.exists(dir)) && (await adapter.exists(backup))) {
			await adapter.rename(backup, dir);
		}
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		throw new Error(`The previous engine could not be put back (${reason}). Press Remove, then install the engine again.`);
	}
}

function parseManifest(text: string): EngineManifest {
	const unreadable = new Error(
		"The install record of the Grammalecte engine is unreadable. Reinstall the engine from the plugin settings.",
	);
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw unreadable;
	}
	const files = (parsed as { files?: unknown } | null)?.files;
	if (typeof files !== "object" || files === null) throw unreadable;
	return parsed as EngineManifest;
}

/**
 * Reads every engine file and checks it against the hashes written when the
 * engine was installed. A file that was changed or damaged since is never handed
 * out, so it is never executed.
 */
export function readVerifiedEngine(plugin: Plugin): Promise<Record<string, Uint8Array>> {
	return serialized(async () => {
		await recoverInterruptedSwap(plugin);
		const adapter = plugin.app.vault.adapter;
		const manifestPath = enginePath(plugin, MANIFEST_FILE);
		if (!(await adapter.exists(manifestPath))) throw new EngineNotInstalledError();
		const manifest = parseManifest(await adapter.read(manifestPath));
		const files: Record<string, Uint8Array> = {};
		// The builder is checked like the rest once the install record names it.
		const expected: string[] = [...ENGINE_FILES, ...(DICTIONARY_BUILDER in manifest.files ? [DICTIONARY_BUILDER] : [])];
		for (const file of expected) {
			const path = enginePath(plugin, file);
			if (!(await adapter.exists(path))) throw new EngineNotInstalledError();
			const content = new Uint8Array(await adapter.readBinary(path));
			if ((await sha256Hex(content)) !== manifest.files[file]) {
				throw new Error(
					`The installed Grammalecte engine does not match its install record (${file}). Reinstall the engine from the plugin settings.`,
				);
			}
			files[file] = content;
		}
		return files;
	});
}

/** Whether the installed engine can compile the typed words. */
export async function engineBuildsWords(plugin: Plugin): Promise<boolean> {
	try {
		return DICTIONARY_BUILDER in (await readVerifiedEngine(plugin));
	} catch {
		return false;
	}
}

/** True when the engine is completely installed and every file matches its recorded hash. */
export async function isEngineInstalled(plugin: Plugin): Promise<boolean> {
	return (await engineStatus(plugin)).installed;
}

/**
 * Whether the engine can be used, and why not when it cannot. "Not installed" has
 * no problem attached; a damaged or unreadable install does.
 */
export async function engineStatus(plugin: Plugin): Promise<{ installed: boolean; problem?: string }> {
	try {
		await readVerifiedEngine(plugin);
		return { installed: true };
	} catch (error) {
		if (error instanceof EngineNotInstalledError) return { installed: false };
		return { installed: false, problem: error instanceof Error ? error.message : String(error) };
	}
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
 * Unzips only the engine files. The sizes declared in the archive's directory
 * are a first filter, applied before a file is inflated; they come from the
 * archive itself, so the real sizes are checked again once the files are inflated.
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
			if (!(ENGINE_FILES as readonly string[]).includes(file.name) && file.name !== DICTIONARY_BUILDER) return false;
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
		throw new Error(t("errors.installRunning"));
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
	report(t("engine.lookingUp"));
	const info = parseAddonInfo((await requestUrl({ url: ADDON_API_URL })).json);
	report(t("engine.downloading"));
	const response = await requestUrl({ url: info.url });
	const archive = new Uint8Array(response.arrayBuffer);
	if (archive.byteLength > MAX_ARCHIVE_BYTES) {
		throw new Error("The downloaded archive is larger than expected; refusing to install.");
	}

	report(t("engine.verifying"));
	const archiveSha256 = await sha256Hex(archive);
	if (archiveSha256 !== info.sha256) {
		throw new Error(t("errors.checksumMismatch"));
	}
	const files = extractEngineFiles(archive);
	verifyEngineFiles(files);

	// Only the phase that touches the engine folder waits in line: a slow download never holds up a load.
	await serialized(() => writeEngine(plugin, files, info.version, archiveSha256, report));
	report(t("engine.installed"));
}

async function writeEngine(
	plugin: Plugin,
	files: Record<string, Uint8Array>,
	version: string,
	archiveSha256: string,
	report: ProgressReporter,
): Promise<void> {
	const adapter = plugin.app.vault.adapter;
	const finalDir = engineDir(plugin);
	const tempDir = `${finalDir}${TEMP_SUFFIX}`;
	const backupDir = `${finalDir}${BACKUP_SUFFIX}`;

	report("Installing…");
	await recoverInterruptedSwap(plugin);
	await removeIfExists(adapter, tempDir);
	await removeIfExists(adapter, backupDir);
	try {
		const hashes: Record<string, string> = {};
		for (const file of [...ENGINE_FILES, ...(files[DICTIONARY_BUILDER] ? [DICTIONARY_BUILDER] : [])]) {
			const content = files[file]!;
			await ensureParentFolder(adapter, `${tempDir}/${file}`);
			await adapter.writeBinary(`${tempDir}/${file}`, toArrayBuffer(content));
			hashes[file] = await sha256Hex(content);
		}
		const manifest: EngineManifest = { version, archiveSha256, files: hashes };
		// Last, so an interrupted write never looks like a complete install.
		await adapter.write(`${tempDir}/${MANIFEST_FILE}`, JSON.stringify(manifest, null, "\t"));
		await swapDirectories(adapter, tempDir, finalDir, backupDir);
	} catch (error) {
		await removeIfExists(adapter, tempDir).catch(() => {});
		throw error;
	}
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
		if (hadPrevious) {
			// If this fails too, the backup is put back at the next read; the original error is the one to report.
			await adapter.rename(backupDir, finalDir).catch(() => {});
		}
		throw error;
	}
	if (hadPrevious) await removeIfExists(adapter, backupDir).catch(() => {});
}

export function removeEngine(plugin: Plugin): Promise<void> {
	return withExclusiveOperation(() =>
		serialized(async () => {
			const adapter = plugin.app.vault.adapter;
			const dir = engineDir(plugin);
			// The backup goes first: were "engine" removed before it, the recovery would bring the old engine back.
			await removeIfExists(adapter, `${dir}${BACKUP_SUFFIX}`);
			await removeIfExists(adapter, `${dir}${TEMP_SUFFIX}`);
			await removeIfExists(adapter, dir);
		}),
	);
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
