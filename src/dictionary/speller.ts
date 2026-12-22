import { Platform } from "obsidian";

/** The part of Electron's session that holds the personal dictionary of Obsidian's own spellchecker. */
export interface SpellerSession {
	listWordsInSpellCheckerDictionary(): Promise<string[]>;
	addWordToSpellCheckerDictionary(word: string): boolean;
	removeWordFromSpellCheckerDictionary(word: string): boolean;
}

type ModuleLoader = (id: string) => unknown;

interface ElectronModule {
	remote?: { getCurrentWebContents?: () => { session?: Partial<SpellerSession> } };
}

function desktopLoader(): ModuleLoader | null {
	if (!Platform.isDesktopApp || typeof window === "undefined") return null;
	return (window as unknown as { require?: ModuleLoader }).require ?? null;
}

/**
 * Obsidian's personal dictionary, or null where it cannot be reached (mobile, or a future Obsidian
 * without `electron.remote`). Obsidian has no public API for it, so every step is checked.
 */
export function obsidianSpeller(load: ModuleLoader | null = desktopLoader()): SpellerSession | null {
	try {
		const electron = load?.("electron") as ElectronModule | undefined;
		const session = electron?.remote?.getCurrentWebContents?.().session;
		const complete =
			typeof session?.listWordsInSpellCheckerDictionary === "function" &&
			typeof session.addWordToSpellCheckerDictionary === "function" &&
			typeof session.removeWordFromSpellCheckerDictionary === "function";
		return complete ? (session as SpellerSession) : null;
	} catch {
		return null;
	}
}
