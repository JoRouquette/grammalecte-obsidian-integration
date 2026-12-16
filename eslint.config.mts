import obsidianmd from 'eslint-plugin-obsidianmd';
import globals from 'globals';
import { globalIgnores, defineConfig } from 'eslint/config';

export default defineConfig(
	globalIgnores([
		'node_modules',
		'.github',
		'dist',
		'engine',
		'esbuild.config.mjs',
		'version-bump.mjs',
		'versions.json',
		'main.js',
		'package.json',
		'package-lock.json',
		'tsconfig.json',
	]),
	{
		languageOptions: {
			globals: {
				...globals.browser,
			},
			parserOptions: {
				projectService: {
					allowDefaultProject: ['eslint.config.mts', 'vitest.config.ts', 'manifest.json'],
				},
				tsconfigRootDir: import.meta.dirname,
				extraFileExtensions: ['.json'],
			},
		},
	},
	...obsidianmd.configs.recommended,
	{
		// "Grammalecte" is a proper noun, and the placeholder is a URL: neither is
		// ordinary UI prose, so the sentence-case rule must leave them alone.
		files: ['src/**/*.ts'],
		rules: {
			'obsidianmd/ui/sentence-case': [
				'warn',
				{
					brands: ['Grammalecte', 'Markdown', 'JavaScript'],
					acronyms: ['HTTP', 'MB'],
					ignoreRegex: ['^https?://'],
					enforceCamelCaseLower: true,
				},
			],
		},
	},
	{
		// Tests run in Node, outside Obsidian, and load the Grammalecte engine the
		// same way the worker does.
		files: ['tests/**/*.ts'],
		languageOptions: {
			globals: {
				...globals.node,
			},
		},
		rules: {
			'obsidianmd/no-nodejs-modules': 'off',
			'obsidianmd/no-global-this': 'off',
			'obsidianmd/rule-custom-message': 'off',
			'@typescript-eslint/no-implied-eval': 'off',
			'@typescript-eslint/no-unsafe-call': 'off',
			'no-restricted-globals': 'off',
		},
	},
);
