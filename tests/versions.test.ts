import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { bumpVersion } from "../version-bump.mjs";

const root = new URL("../", import.meta.url);
const scriptUrl = new URL("version-bump.mjs", root);

function readJson<T>(path: string): T {
	return JSON.parse(readFileSync(path, "utf8")) as T;
}

interface Manifest {
	version: string;
	minAppVersion: string;
	[key: string]: unknown;
}

describe("release files", () => {
	const manifest = readJson<Manifest>(fileURLToPath(new URL("manifest.json", root)));
	const pkg = readJson<{ version: string }>(fileURLToPath(new URL("package.json", root)));
	const versions = readJson<Record<string, string>>(fileURLToPath(new URL("versions.json", root)));

	it("keeps manifest.json and package.json on the same version", () => {
		expect(manifest.version).toBe(pkg.version);
	});

	it("maps the manifest version to its minimum app version in versions.json", () => {
		expect(versions[manifest.version]).toBe(manifest.minAppVersion);
	});
});

describe("version-bump.mjs", () => {
	const dirs: string[] = [];

	function workDir(): string {
		const dir = mkdtempSync(join(tmpdir(), "grammalecte-bump-"));
		dirs.push(dir);
		cpSync(new URL("manifest.json", root), join(dir, "manifest.json"));
		cpSync(new URL("versions.json", root), join(dir, "versions.json"));
		return dir;
	}

	afterEach(() => {
		for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
	});

	it("updates the manifest and registers the new version", () => {
		const dir = workDir();
		const before = readJson<Manifest>(join(dir, "manifest.json"));
		bumpVersion("2.3.4", dir);

		const manifest = readJson<Manifest>(join(dir, "manifest.json"));
		expect(manifest).toEqual({ ...before, version: "2.3.4" });
		const versions = readJson<Record<string, string>>(join(dir, "versions.json"));
		expect(versions["2.3.4"]).toBe(before.minAppVersion);
		// Existing entries are kept.
		expect(versions[before.version]).toBe(before.minAppVersion);
	});

	it("ends both files with a line break and indents with tabs", () => {
		const dir = workDir();
		bumpVersion("2.3.4", dir);
		for (const file of ["manifest.json", "versions.json"]) {
			const content = readFileSync(join(dir, file), "utf8");
			expect(content.endsWith("}\n")).toBe(true);
			expect(content.endsWith("\n\n")).toBe(false);
			expect(content).toContain('\n\t"');
		}
	});

	it("does not touch versions.json when the version is already listed", () => {
		const dir = workDir();
		const listed = join(dir, "versions.json");
		writeFileSync(listed, '{"2.3.4":"0.0.1"}');
		bumpVersion("2.3.4", dir);
		expect(readFileSync(listed, "utf8")).toBe('{"2.3.4":"0.0.1"}');
	});

	it("throws when the target version is missing, before writing anything", () => {
		const dir = workDir();
		const manifestBefore = readFileSync(join(dir, "manifest.json"), "utf8");
		const versionsBefore = readFileSync(join(dir, "versions.json"), "utf8");
		const bump = bumpVersion;
		expect(() => bump(undefined, dir)).toThrow(/npm_package_version/);
		expect(() => bump("", dir)).toThrow(/npm_package_version/);
		expect(readFileSync(join(dir, "manifest.json"), "utf8")).toBe(manifestBefore);
		expect(readFileSync(join(dir, "versions.json"), "utf8")).toBe(versionsBefore);
	});

	describe("when run as a script", () => {
		const script = fileURLToPath(scriptUrl);

		function run(dir: string, version: string | undefined): void {
			const env: Record<string, string | undefined> = { ...process.env };
			// Windows keeps environment names in whatever case the parent used.
			for (const key of Object.keys(env)) if (key.toLowerCase() === "npm_package_version") delete env[key];
			if (version !== undefined) env.npm_package_version = version;
			execFileSync(process.execPath, [script], { cwd: dir, env, stdio: "pipe" });
		}

		it("bumps the files of the current directory from npm_package_version", () => {
			const dir = workDir();
			run(dir, "3.0.0");
			expect(readJson<Manifest>(join(dir, "manifest.json")).version).toBe("3.0.0");
			expect(readJson<Record<string, string>>(join(dir, "versions.json"))["3.0.0"]).toBeDefined();
		});

		it("fails when npm_package_version is not set", () => {
			const dir = workDir();
			expect(() => run(dir, undefined)).toThrow(/npm_package_version/);
		});
	});
});
