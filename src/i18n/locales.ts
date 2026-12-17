/**
 * Every sentence the plugin shows to the user, in each supported language.
 * English is the reference: French must have exactly the same keys and the same
 * {placeholders} (tests/i18n.test.ts checks both).
 *
 * Technical diagnostics (a malformed server answer, a worker failure) stay in
 * English on purpose: they are meant for bug reports, not for the reader of a note.
 */
export const en = {
	commands: {
		checkNote: "Check the current note",
		clearHighlights: "Clear highlights",
		fixTypographyNote: "Fix typography in the note",
		fixTypographySelection: "Fix typography in the selection",
		fixAllNote: "Fix every issue in the note (asks first)",
		toggleCheckAsYouType: "Toggle checking as you type",
		ribbon: "Check grammar (Grammalecte)",
	},
	notices: {
		checkingAsYouType: "checking as you type.",
		checkingOnDemand: "checking on demand only.",
		openNoteFirst: "open a note in edit mode first.",
		bulkFailed: "the bulk fix failed, nothing was changed. See the console.",
		bulkAlreadyRunning: "a bulk fix is already running on this note.",
		selectTextFirst: "select some text first.",
		changedDuringCheck: "the note changed during the check. Run the command again.",
		checkInterrupted: "the check was interrupted. Run the command again.",
		changedMeanwhile: "the note changed meanwhile, nothing was changed.",
	},
	status: {
		checking: "checking…",
		error: "error",
		noIssue: "no issue",
		partial: "partial",
	},
	menu: {
		staleSuggestion: "The text changed since it was checked, so the suggestion was not applied.",
		unsafeSuggestion:
			"This suggestion could not be applied safely (links, formatting or unusual content). Edit the text by hand.",
		noSuggestion: "No suggestion",
		fixRule: "Fix the {count} occurrences of this rule",
		fixCategory: "Fix all {count} issues of type “{label}”",
		addToDictionary: "Add to personal dictionary",
		wordAdded: "“{word}” added to your dictionary.",
		ignoreRule: "Ignore this rule",
		ruleIgnored: "Rule {rule} ignored.",
		learnMore: "Learn more",
	},
	card: {
		grammar: "Grammar",
		spelling: "Spelling",
		unknownWord: "Unknown word: {word}",
		suggestions: "Suggestions",
	},
	modal: {
		title: "Fix {count} issues?",
		apply: "Apply",
		cancel: "Cancel",
		truncated: "The note is longer than the checking limit: its end is not included.",
	},
	bulk: {
		nothingToFix: "Nothing to fix.",
		nothingFixed: "Nothing fixed",
		fixed: "{count} fixed",
		leftAlone: "{count} left alone ({reasons})",
		truncatedTail: " The note is longer than the checking limit: its end was not checked.",
		reasonAmbiguous: "{count} with several suggestions",
		reasonUnsafe: "{count} unsafe to apply",
		reasonStale: "{count} out of date",
		reasonOverlapping: "{count} overlapping",
	},
	categories: {
		apos: "typographic apostrophe",
		nbsp: "non-breaking space",
		unit: "space before a unit",
		esp: "extra space",
		tab: "extra tab",
		typo: "typographic sign",
		num: "number formatting",
		virg: "comma",
		maj: "capital letter",
		ocr: "scanning error",
		mapos: "missing apostrophe",
		liga: "ligature",
		poncfin: "final punctuation",
	},
	errors: {
		noServerUrl: "No server URL configured.",
		invalidServerUrl: "The server URL is not a valid address (expected e.g. https://host:port).",
		badProtocol: "The server URL must start with https:// or http://.",
		urlCredentials: "The server URL must not contain a username or a password.",
		noHost: "The server URL has no host.",
		insecureHttp:
			"This server uses plain HTTP over the network, so your text would travel unencrypted. " +
			"Use https://, or confirm the risk in the plugin settings.",
		unreachable: "Cannot reach {url}: {detail}",
		timeout: "{url} did not answer within {seconds} s.",
		httpStatus: "{url} answered HTTP {status}.",
		notJson: "{url} did not return JSON; is it a Grammalecte server?",
		unexpectedResponse: "{url} sent an unexpected response ({detail}); is it a Grammalecte server?",
		serverError: "{url} reported an error.",
		checkerUnloaded: "The Grammalecte checker was unloaded.",
		engineNotInstalled: "The Grammalecte engine is not installed. Install it from the plugin settings.",
		pluginFolder: "Cannot locate the plugin folder.",
		installRunning: "Another engine install or removal is already running.",
		checksumMismatch: "The downloaded archive does not match the published checksum; refusing to install.",
	},
	engine: {
		lookingUp: "Looking up the latest Grammalecte release…",
		downloading: "Downloading the engine (~7 MB)…",
		verifying: "Verifying…",
		installed: "Engine installed.",
		installedNotice: "engine installed.",
	},
	settings: {
		language: {
			name: "Interface language",
			desc: "Language of the menus, notices and settings. Command names change after Obsidian restarts. Before Obsidian 1.8.7, “Follow Obsidian” follows the system language.",
			system: "Follow Obsidian",
			en: "English",
			fr: "Français",
		},
		provider: {
			name: "Grammar checker",
			desc: "Where the text is analysed.",
			local: "Local Grammalecte server",
			remote: "Remote Grammalecte server",
			js: "Bundled engine (offline, works on mobile)",
		},
		server: {
			name: "Server URL",
			localDesc: "Address of the grammalecte-server.py instance running on this machine.",
			remoteDesc: "Address of a Grammalecte server you trust. Your note text is sent to it.",
			startHint: "Start the server with: python3 grammalecte-server.py -p 8080 (from the Grammalecte Python package).",
			insecureAllowed: "Warning: this server uses plain HTTP over the network. Your text is sent unencrypted.",
			insecureBlocked:
				"This server uses plain HTTP over the network, so nothing is sent to it. Use https://, or allow unencrypted connections.",
			test: "Test",
			reachable: "Grammalecte {version} reachable at {url}.",
		},
		insecure: {
			name: "Allow unencrypted connections",
			desc: "Send your text over plain HTTP to a server that is not on this machine. Anyone on the network path can read it. Leave off unless you accept that.",
		},
		engine: {
			name: "Grammalecte engine",
			desc: "Downloads the official JavaScript engine (~9 MB) into the plugin folder. Checking then runs locally, in a worker.",
			installed: "Engine installed.",
			notInstalled: "Engine not installed yet.",
			install: "Install / update",
			remove: "Remove",
			starting: "starting…",
			removed: "engine removed.",
		},
		checking: {
			heading: "Checking",
			asYouType: "Check as you type",
			asYouTypeDesc: "Re-check the note shortly after you stop typing.",
			delay: "Typing delay",
			delayDesc: "How long to wait after the last keystroke, in milliseconds.",
			grammar: "Grammar mistakes",
			spelling: "Spelling mistakes",
			ignoreMarkdown: "Ignore Markdown syntax",
			ignoreMarkdownDesc: "Blank out code, math, link targets and frontmatter before checking.",
			maxLength: "Maximum note length",
			maxLengthDesc: "Characters checked in a single pass; longer notes are checked up to this limit.",
		},
		bulk: {
			heading: "Bulk fixes",
			ambiguity: "Several suggestions",
			ambiguityDesc: "What a bulk fix does with an issue whose rule offers more than one correction.",
			skip: "Leave it alone",
			first: "Take the first suggestion",
			family: "Fix: {label}",
			familyDesc: 'Rule family "{family}". Ticked families are corrected by the "Fix typography" commands.',
		},
		card: {
			heading: "Correction",
			ui: "Correction display",
			uiDesc:
				"What opens when you click an underlined issue: a card with the explanation, suggestions and actions, or Obsidian's native menu.",
			card: "Correction card",
			menu: "Native menu",
			shortcuts: "Keyboard shortcuts",
			shortcutsDesc:
				"On the card, the digits 1 to 9 apply a suggestion and a letter runs an action. The arrows move, Enter confirms and Escape closes.",
		},
		exceptions: {
			heading: "Exceptions",
			dictionary: "Personal dictionary",
			dictionaryDesc: "Words that are never reported as misspelled.",
			rules: "Ignored rules",
			rulesDesc: "Grammalecte rule identifiers that are never reported.",
			placeholder: "One entry per line",
		},
	},
};

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };

export type Translations = Widen<typeof en>;

/** U+00A0 keeps a French « » or : ? ! glued to the word before it. */
const NB = "\u00a0";

export const fr: Translations = {
	commands: {
		checkNote: "Vérifier la note courante",
		clearHighlights: "Effacer les soulignements",
		fixTypographyNote: "Corriger la typographie de la note",
		fixTypographySelection: "Corriger la typographie de la sélection",
		fixAllNote: "Corriger toutes les erreurs de la note (demande confirmation)",
		toggleCheckAsYouType: "Activer ou désactiver la vérification en cours de frappe",
		ribbon: "Vérifier la grammaire (Grammalecte)",
	},
	notices: {
		checkingAsYouType: "vérification en cours de frappe.",
		checkingOnDemand: "vérification à la demande uniquement.",
		openNoteFirst: "ouvrez d’abord une note en mode édition.",
		bulkFailed: "la correction groupée a échoué, rien n’a été modifié. Voir la console.",
		bulkAlreadyRunning: "une correction groupée est déjà en cours sur cette note.",
		selectTextFirst: "sélectionnez d’abord du texte.",
		changedDuringCheck: "la note a changé pendant la vérification. Relancez la commande.",
		checkInterrupted: "la vérification a été interrompue. Relancez la commande.",
		changedMeanwhile: "la note a changé entre-temps, rien n’a été modifié.",
	},
	status: {
		checking: "vérification…",
		error: "erreur",
		noIssue: "aucune erreur",
		partial: "partiel",
	},
	menu: {
		staleSuggestion: "Le texte a changé depuis la vérification : la suggestion n’a pas été appliquée.",
		unsafeSuggestion:
			"Cette suggestion ne peut pas être appliquée sans risque (liens, mise en forme ou contenu inhabituel). Modifiez le texte à la main.",
		noSuggestion: "Aucune suggestion",
		fixRule: "Corriger les {count} occurrences de cette règle",
		fixCategory: "Corriger les {count} erreurs de type «" + NB + "{label}" + NB + "»",
		addToDictionary: "Ajouter au dictionnaire personnel",
		wordAdded: "«" + NB + "{word}" + NB + "» ajouté à votre dictionnaire.",
		ignoreRule: "Ignorer cette règle",
		ruleIgnored: "Règle {rule} ignorée.",
		learnMore: "En savoir plus",
	},
	card: {
		grammar: "Grammaire",
		spelling: "Orthographe",
		unknownWord: "Mot inconnu" + NB + ": {word}",
		suggestions: "Suggestions",
	},
	modal: {
		title: "Corriger {count} erreurs" + NB + "?",
		apply: "Appliquer",
		cancel: "Annuler",
		truncated: "La note dépasse la limite de vérification : sa fin n’est pas incluse.",
	},
	bulk: {
		nothingToFix: "Rien à corriger.",
		nothingFixed: "Rien de corrigé",
		fixed: "{count} corrigée(s)",
		leftAlone: "{count} laissée(s) de côté ({reasons})",
		truncatedTail: " La note dépasse la limite de vérification : sa fin n’a pas été vérifiée.",
		reasonAmbiguous: "{count} avec plusieurs suggestions",
		reasonUnsafe: "{count} risquée(s) à appliquer",
		reasonStale: "{count} périmée(s)",
		reasonOverlapping: "{count} qui se chevauchent",
	},
	categories: {
		apos: "apostrophe typographique",
		nbsp: "espace insécable",
		unit: "espace avant une unité",
		esp: "espace en trop",
		tab: "tabulation en trop",
		typo: "signe typographique",
		num: "format des nombres",
		virg: "virgule",
		maj: "majuscule",
		ocr: "erreur de numérisation",
		mapos: "apostrophe manquante",
		liga: "ligature",
		poncfin: "ponctuation finale",
	},
	errors: {
		noServerUrl: "Aucune adresse de serveur n’est configurée.",
		invalidServerUrl: "L’adresse du serveur n’est pas valide (attendu par exemple https://hôte:port).",
		badProtocol: "L’adresse du serveur doit commencer par https:// ou http://.",
		urlCredentials: "L’adresse du serveur ne doit contenir ni nom d’utilisateur ni mot de passe.",
		noHost: "L’adresse du serveur n’a pas d’hôte.",
		insecureHttp:
			"Ce serveur utilise du HTTP simple à travers le réseau : votre texte circulerait sans chiffrement. " +
			"Utilisez https://, ou confirmez le risque dans les réglages du plugin.",
		unreachable: "Impossible de joindre {url}" + NB + ": {detail}",
		timeout: "{url} n’a pas répondu en {seconds}" + NB + "s.",
		httpStatus: "{url} a répondu HTTP {status}.",
		notJson: "{url} n’a pas renvoyé de JSON. Est-ce bien un serveur Grammalecte" + NB + "?",
		unexpectedResponse: "{url} a envoyé une réponse inattendue ({detail}). Est-ce bien un serveur Grammalecte" + NB + "?",
		serverError: "{url} a signalé une erreur.",
		checkerUnloaded: "Le vérificateur Grammalecte a été déchargé.",
		engineNotInstalled: "Le moteur Grammalecte n’est pas installé. Installez-le depuis les réglages du plugin.",
		pluginFolder: "Impossible de localiser le dossier du plugin.",
		installRunning: "Une autre installation ou suppression du moteur est déjà en cours.",
		checksumMismatch: "L’archive téléchargée ne correspond pas à la somme de contrôle publiée ; installation refusée.",
	},
	engine: {
		lookingUp: "Recherche de la dernière version de Grammalecte…",
		downloading: "Téléchargement du moteur (~7" + NB + "Mo)…",
		verifying: "Vérification…",
		installed: "Moteur installé.",
		installedNotice: "moteur installé.",
	},
	settings: {
		language: {
			name: "Langue de l’interface",
			desc: "Langue des menus, des notifications et des réglages. Le nom des commandes change après un redémarrage d’Obsidian. Avant Obsidian 1.8.7, « Suivre Obsidian » suit la langue du système.",
			system: "Suivre Obsidian",
			en: "English",
			fr: "Français",
		},
		provider: {
			name: "Correcteur",
			desc: "L’endroit où le texte est analysé.",
			local: "Serveur Grammalecte local",
			remote: "Serveur Grammalecte distant",
			js: "Moteur intégré (hors ligne, fonctionne sur mobile)",
		},
		server: {
			name: "Adresse du serveur",
			localDesc: "Adresse de l’instance de grammalecte-server.py qui tourne sur cet ordinateur.",
			remoteDesc: "Adresse d’un serveur Grammalecte de confiance. Le texte de vos notes lui est envoyé.",
			startHint:
				"Lancez le serveur avec" + NB + ": python3 grammalecte-server.py -p 8080 (depuis le paquet Python Grammalecte).",
			insecureAllowed:
				"Attention" + NB + ": ce serveur utilise du HTTP simple à travers le réseau. Votre texte est envoyé sans chiffrement.",
			insecureBlocked:
				"Ce serveur utilise du HTTP simple à travers le réseau, donc rien ne lui est envoyé. Utilisez https://, ou autorisez les connexions non chiffrées.",
			test: "Tester",
			reachable: "Grammalecte {version} joignable à l’adresse {url}.",
		},
		insecure: {
			name: "Autoriser les connexions non chiffrées",
			desc: "Envoie votre texte en HTTP simple à un serveur qui n’est pas sur cet ordinateur. Toute personne sur le trajet réseau peut le lire. À laisser désactivé sauf si vous acceptez ce risque.",
		},
		engine: {
			name: "Moteur Grammalecte",
			desc: "Télécharge le moteur JavaScript officiel (~9" + NB + "Mo) dans le dossier du plugin. La vérification se fait alors en local, dans un worker.",
			installed: "Moteur installé.",
			notInstalled: "Moteur pas encore installé.",
			install: "Installer / mettre à jour",
			remove: "Supprimer",
			starting: "démarrage…",
			removed: "moteur supprimé.",
		},
		checking: {
			heading: "Vérification",
			asYouType: "Vérifier en cours de frappe",
			asYouTypeDesc: "Revérifie la note peu après l’arrêt de la frappe.",
			delay: "Délai de frappe",
			delayDesc: "Durée d’attente après la dernière touche, en millisecondes.",
			grammar: "Fautes de grammaire",
			spelling: "Fautes d’orthographe",
			ignoreMarkdown: "Ignorer la syntaxe Markdown",
			ignoreMarkdownDesc: "Masque le code, les formules, les cibles de liens et les propriétés avant la vérification.",
			maxLength: "Longueur maximale de la note",
			maxLengthDesc: "Nombre de caractères vérifiés en une passe. Une note plus longue est vérifiée jusqu’à cette limite.",
		},
		bulk: {
			heading: "Corrections groupées",
			ambiguity: "Plusieurs suggestions",
			ambiguityDesc: "Ce que fait une correction groupée d’une erreur dont la règle propose plus d’une correction.",
			skip: "La laisser telle quelle",
			first: "Prendre la première suggestion",
			family: "Corriger" + NB + ": {label}",
			familyDesc:
				"Famille de règles «" + NB + "{family}" + NB + "». Les familles cochées sont corrigées par les commandes «" + NB + "Corriger la typographie" + NB + "».",
		},
		card: {
			heading: "Correction",
			ui: "Affichage de la correction",
			uiDesc:
				"Ce qui s’ouvre au clic sur une faute soulignée : une carte avec l’explication, les suggestions et les actions, ou le menu natif d’Obsidian.",
			card: "Carte de correction",
			menu: "Menu natif",
			shortcuts: "Raccourcis clavier",
			shortcutsDesc:
				"Sur la carte, les chiffres 1 à 9 appliquent une suggestion et une lettre lance une action. Les flèches déplacent, Entrée valide et Échap ferme.",
		},
		exceptions: {
			heading: "Exceptions",
			dictionary: "Dictionnaire personnel",
			dictionaryDesc: "Mots qui ne sont jamais signalés comme mal orthographiés.",
			rules: "Règles ignorées",
			rulesDesc: "Identifiants de règles Grammalecte qui ne sont jamais signalées.",
			placeholder: "Une entrée par ligne",
		},
	},
};

export type Locale = "en" | "fr";
export const LOCALES: readonly Locale[] = ["en", "fr"];

type Leaves<T, P extends string = ""> = {
	[K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];

export type TranslationKey = Leaves<typeof en>;

export const DICTIONARIES: Record<Locale, Translations> = { en, fr };
