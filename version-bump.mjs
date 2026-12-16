import { readFileSync, realpathSync, writeFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';

/**
 * Copies `targetVersion` into manifest.json and registers it in versions.json,
 * both read from and written to `dir`.
 */
export function bumpVersion(targetVersion, dir = '.') {
	if (!targetVersion) {
		throw new Error('npm_package_version is not set; pass the target version in that environment variable.');
	}
	const manifestPath = join(dir, 'manifest.json');
	const versionsPath = join(dir, 'versions.json');

	// read minAppVersion from manifest.json and bump version to target version
	const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
	const { minAppVersion } = manifest;
	manifest.version = targetVersion;
	writeFileSync(manifestPath, JSON.stringify(manifest, null, '\t') + '\n');

	// update versions.json with target version and minAppVersion from manifest.json
	// but only if the target version is not already in versions.json
	const versions = JSON.parse(readFileSync(versionsPath, 'utf8'));
	if (!(targetVersion in versions)) {
		versions[targetVersion] = minAppVersion;
		writeFileSync(versionsPath, JSON.stringify(versions, null, '\t') + '\n');
	}
}

const isMain =
	process.argv[1] !== undefined &&
	realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));

if (isMain) {
	bumpVersion(process.env.npm_package_version);
}
