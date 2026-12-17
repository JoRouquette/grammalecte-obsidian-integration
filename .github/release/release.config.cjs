'use strict';

// semantic-release configuration for the plugin. It runs from the repository root, with the
// locked tooling installed in .github/release (`npm ci --ignore-scripts --prefix .github/release`),
// so the plugins are named by path: they do not exist in the plugin's own node_modules.
//
// The version comes from the Conventional Commits that reach main:
//   fix, perf, revert  -> patch
//   feat               -> minor
//   "!" or BREAKING CHANGE footer -> major
//   docs, test, refactor, build, ci, style, chore -> no release
//
// The tag is the bare version (1.2.3, no "v"), as Obsidian requires. The release is only ever
// published when the maintainer approves the `release` environment: that approval is the
// human check, so there is no draft to publish by hand afterwards.
const plugin = (name) => require.resolve(name);

module.exports = {
	branches: ['main'],
	tagFormat: '${version}',
	plugins: [
		[
			plugin('@semantic-release/commit-analyzer'),
			{
				preset: 'conventionalcommits',
				releaseRules: [
					{ breaking: true, release: 'major' },
					{ type: 'feat', release: 'minor' },
					{ type: 'fix', release: 'patch' },
					{ type: 'perf', release: 'patch' },
					{ type: 'revert', release: 'patch' },
					{ type: 'docs', release: false },
					{ type: 'test', release: false },
					{ type: 'refactor', release: false },
					{ type: 'build', release: false },
					{ type: 'ci', release: false },
					{ type: 'style', release: false },
					{ type: 'chore', release: false },
				],
			},
		],
		[plugin('@semantic-release/release-notes-generator'), { preset: 'conventionalcommits' }],
		[plugin('@semantic-release/changelog'), { changelogFile: 'CHANGELOG.md' }],
		[
			plugin('@semantic-release/exec'),
			{
				// Also runs in a dry run: the planning job reads the version from here. In the
				// release job, PLANNED is the version that was built and attested: a different
				// one stops everything before any commit or tag.
				verifyReleaseCmd:
					'{ [ -z "$PLANNED" ] || [ "$PLANNED" = "${nextRelease.version}" ]; } && { [ -z "$GITHUB_OUTPUT" ] || echo "version=${nextRelease.version}" >> "$GITHUB_OUTPUT"; }',
				// The files that were built and attested, and the version files that are about to be
				// committed, must carry the version that is released. Never put a value that comes
				// from a commit (notes, subject) in a command here: the token is in its environment.
				prepareCmd:
					'cmp -s release/manifest.json manifest.json && [ "$(jq -r .version manifest.json)" = "${nextRelease.version}" ] || { echo "The built manifest differs from the one to commit, or has the wrong version." >&2; exit 1; }',
				successCmd:
					'[ -z "$GITHUB_STEP_SUMMARY" ] || echo "Release ${nextRelease.version} is published." >> "$GITHUB_STEP_SUMMARY"',
			},
		],
		[
			plugin('@semantic-release/git'),
			{
				assets: ['CHANGELOG.md', 'package.json', 'manifest.json', 'versions.json'],
				message: 'chore(release): ${nextRelease.version} [skip ci]\n\n${nextRelease.notes}',
			},
		],
		[
			plugin('@semantic-release/github'),
			{
				draftRelease: false,
				assets: [
					{ path: 'release/main.js', label: 'main.js' },
					{ path: 'release/manifest.json', label: 'manifest.json' },
					{ path: 'release/styles.css', label: 'styles.css' },
				],
				successComment: false,
				failComment: false,
				releasedLabels: false,
			},
		],
	],
};
