# Correcteur Grammalecte for Obsidian

> **Documentation en français :** [README.fr.md](README.fr.md) et [docs/](docs/README.md)

French grammar and spell checking inside Obsidian, powered by
[Grammalecte](https://grammalecte.net). Mistakes are underlined while you write;
click one to read the explanation and apply a correction.

## Features

- Grammar and spelling mistakes underlined directly in the editor: blue for
  grammar, red for spelling.
- Click an underline for Grammalecte's explanation, its suggested corrections,
  and a way to ignore that rule or add the word to your dictionary.
- Checks when you ask, or as you type (debounced) once you turn that on.
- Fixes a whole family of mistakes at once, such as every typographic
  apostrophe or no-break space of a note, in a single undo step.
- Three interchangeable backends, including one that runs fully offline and on
  mobile.
- Markdown-aware: code, math, link targets and frontmatter are not checked.

## Install

This plugin is not in the community catalogue. Copy `main.js`, `manifest.json`
and `styles.css` into `<vault>/.obsidian/plugins/correcteur-grammalecte/`, then enable
**Correcteur Grammalecte** in *Settings → Community plugins*.

To build from source:

```bash
pnpm install
pnpm run build
```

## Choosing a backend

Grammalecte itself is not part of the plugin. Pick where the checking happens in
*Settings → Correcteur Grammalecte → Grammar checker*; everything else behaves the same.

| Backend | Setup | Where your text goes | Mobile |
| --- | --- | --- | --- |
| **Local server** | Run `grammalecte-server.py` yourself | Stays on your machine | No |
| **Remote server** | A Grammalecte server URL you trust | Sent to that server | Yes |
| **Bundled engine** | One click in settings | Stays on your device | Yes |

### Local server

Download the Grammalecte Python package from
[grammalecte.net](https://grammalecte.net), then start the server:

```bash
python3 grammalecte-server.py -p 8080
```

Set the server URL to `http://localhost:8080` and press **Test** in the
settings — it reports the Grammalecte version when the connection works.

### Remote server

Any host running the same `grammalecte-server.py` works, for example a server of
your own. Your note text is sent to it in full, so only use an instance you
trust. This is the simplest option on mobile.

### Network and privacy

Nothing is sent anywhere until you run a check: checking as you type is off by
default. Servers must use `https://`, except on this machine (`localhost`,
`127.0.0.0/8`, `[::1]`); plain HTTP to another host is refused unless you allow it
in the settings.

Network use, in full:

- **Local server**: requests go to the URL you set, on this machine by default.
- **Remote server**: your note text is sent to the URL you set.
- **Bundled engine**: one download of the official Grammalecte browser extension
  from addons.mozilla.org when you press **Install / update**. No note text is
  sent.
- The plugin has no telemetry, no analytics, no account and no advertising.

The bundled engine's worker is set up to refuse network access. Treat that as a
safeguard, not as a security boundary.

### Bundled engine (offline)

Choose *Bundled engine* and press **Install / update**. The plugin downloads the
official Grammalecte browser extension from addons.mozilla.org and extracts the
~9 MB of engine and dictionary files it needs into
`<vault>/.obsidian/plugins/correcteur-grammalecte/engine/`.

Checking then runs inside Obsidian, in a Web Worker, so typing stays responsive.
The text is checked locally and is not sent anywhere.
The first check after each start takes a moment while the dictionary loads, and the loaded engine costs roughly 40 MB of heap
(measured on desktop) — on an old phone, a remote server may be the better
trade.

**Remove** deletes the downloaded files again.

## Using it

- Underlines appear as you stop typing. Click one to open the correction card (or the native menu, see *Correction display* in the settings):
  - a suggestion applies it immediately;
  - **Ignore this rule** silences that Grammalecte rule everywhere;
  - **Add to personal dictionary** silences that word everywhere;
  - **Learn more** opens Grammalecte's explanation page, when the rule has one.
  - from the keyboard, on the card: digits 1–9 apply the matching suggestion, a letter runs the
    action that shows it (`R` fix the rule, `T` fix the type, `D` dictionary, `I` ignore the rule,
    `L` learn more), the arrows move, Enter confirms and Escape closes. The *Keyboard shortcuts*
    setting turns this off.
- The correction menu also offers **Fix the N occurrences of this rule** and
  **Fix all N issues of type …** when the note holds several, see
  [Fixing many issues at once](#fixing-many-issues-at-once).
- The ribbon icon (✓) checks the current note on demand.
- The **issues panel** (command *Show the issues panel*) lists every issue of the current note in the right
  sidebar, in document order, with its line and the text around it. Filter by grammar or spelling, click an
  entry to select the faulty text in the note, or apply the first suggestion with the button on the entry. A grammar
  issue shows its rule type next to the badge. For a spelling issue the first suggestion is fetched as the list is
  drawn, for the visible entries only: the button appears once it arrives, and stays out when the word has none
  (click the word in the note to see other proposals).
  The list follows the note you are editing and refreshes after each check.
- The status bar shows the issue count for the current note, split by kind
  (grammar, spelling), `no issue`, or `error` — hover it for the reason, click it to open the
  issues panel. The *Status bar* setting chooses the split, the total only, or hides it.

### Commands

| Command | What it does |
| --- | --- |
| **Check the current note** | Runs a check now, and reports connection errors immediately |
| **Clear highlights** | Removes the underlines from the current note |
| **Toggle checking as you type** | Switches between live and on-demand checking |
| **Show the issues panel** | Opens the side panel listing the issues of the current note |
| **Fix typography in the note** | Checks again, then fixes every issue of the families ticked in the settings |
| **Fix typography in the selection** | The same, limited to the selected text |
| **Fix every issue in the note (asks first)** | Fixes issues of any family, after listing how many there are for each rule; issues with several suggestions follow the "Several suggestions" setting |

Assign hotkeys to them in *Settings → Hotkeys*.

### Fixing many issues at once

Grammalecte reports many mistakes that have exactly one correction: a straight
apostrophe that should be typographic, a space that should be a no-break space,
two spaces in a row. Fixing them one click at a time is tedious, so the plugin
can fix them together.

- From the correction menu: **Fix the N occurrences of this rule** (same rule id)
  and **Fix all N issues of type …** (same Grammalecte family, such as `apos` or
  `nbsp`).
- From the command palette: the three commands above.
- From the issues panel: a *Bulk fixes* section pinned at the bottom lists what can be fixed in one go, one row per family ticked in the settings, then one row per rule with at least two fixable issues. Each button shows its count and runs the same bulk fix as the menu.

Every fix goes through the same checks as a single suggestion: the text must be
unchanged since the check, the replacement must be of reasonable length, and
Markdown syntax is left alone. All the changes land in one transaction, so one
undo reverts them all. Blanks at the start of a line are never changed, since they are a list
indentation; at the end of a line, only two or more spaces followed by a line of text are left alone,
since they are a Markdown hard line break. Issues that cannot be fixed safely are left alone and
counted in the notice, for instance `12 fixed, 3 left alone (3 with several
suggestions)`.

Nothing is hard-coded. The *Bulk fixes* settings decide what is corrected:

- **Several suggestions** — leave such an issue alone (default) or take the
  first suggestion.
- **Fix: …** — one switch per Grammalecte family. Defaults: typographic
  apostrophe, no-break space, space before a unit, extra space, typographic
  signs and number formatting. Tick more, including families that Grammalecte
  disables by default (`ocr`, `mapos`, `liga`, `poncfin`; enable them first with
  the server options), or untick them all.

## Settings

| Setting | Meaning |
| --- | --- |
| **Interface language** | Language of the plugin's menus, messages and settings: follow Obsidian (default), English or French. Command names change after Obsidian restarts |
| **Grammar checker** | Which backend to use, and its URL or engine install. The *Test* button shows its result in the row itself |
| **Check as you type** | Re-check shortly after you stop typing |
| **Typing delay** | How long to wait, 300–5000 ms (default 1200) |
| **Grammar mistakes** | Report grammar errors |
| **Spelling mistakes** | Report unknown words |
| **Ignore Markdown syntax** | Blank out code, math, link targets and frontmatter before checking |
| **Ignore Templater tags** | Skip Templater tags, from `<%` to `%>`, including those that span several lines. On by default; a `<%` with no closing `%>` is still checked, and, with *Ignore Markdown syntax*, a `<%` quoted in inline code or a fenced block opens no tag (not in an indented block, nor between double backticks) |
| **Ignore comments** | Skip Obsidian comments (`%% ... %%`) and HTML comments (`<!-- ... -->`), including multi-line ones. On by default; a comment with no closing mark is still checked |
| **Ignore Dataview field names** | Skip the name and the `::` of a Dataview inline field such as `status::` or `[status:: done]`; the value stays checked. On by default |
| **Ignore bare web addresses** | Skip `http://` and `https://` addresses written in the text, without the punctuation that ends the sentence. On by default |
| **Ignore phonetic transcriptions** | Skip text between slashes or square brackets that holds phonetic alphabet (IPA) symbols, such as `/likɔtʃe/`. On by default; text without any IPA symbol is still checked |
| **Read link names in their sentence** | Read a wikilink without an alias as its name, so the sentence stays correct for Grammalecte. On by default |
| **No capital letter at the start of a list item** | Do not ask for a capital letter on the first word of a list item. On by default |
| **Maximum note length** | Characters checked in one pass; longer notes are checked up to this limit and the status bar says `partial` |
| **Personal dictionary** | Words never reported as misspelled: a list with a button to remove each word, and a field to add some (several at once when pasted, one per line or separated by commas) |
| **Share the dictionary with Obsidian** | Off by default. Also accepts the words of Obsidian's dictionary and of a note of the vault, see [Shared dictionary](#shared-dictionary) |
| **Ignored rules** | Grammalecte rule ids never reported, edited the same way |
| **Ignored patterns** | Regular expressions (JavaScript syntax), one per line: the text they match is never checked |
| **Correction display** | What opens when you click an issue: the correction card (default) or Obsidian's native menu |
| **Keyboard shortcuts** | On the card, digits 1–9 apply a suggestion and a letter runs an action (shown next to each entry); arrows move, Enter confirms, Escape closes. On by default |
| **Status bar** | What the status bar item shows: the count by kind (default), the total only, or nothing. Desktop only |
| **Grammar underline**, **Spelling underline** | Shape of the underline for each kind: wavy, dotted or solid. A new install underlines grammar dotted and spelling wavy; an install that had already saved settings keeps wavy |
| **Several suggestions** | What a bulk fix does with an issue that has more than one suggestion: leave it alone, or take the first |
| **Fix: …** | One switch per rule family corrected by the *Fix typography* commands |

Rule ids look like `g3__conf_marre_mare__b2_a1_1`; the *Ignore this rule* menu
entry fills this list for you.

### Shared dictionary

With *Share the dictionary with Obsidian* on, spelling accepts the words of a note of the vault
(`Dictionnaire Grammalecte.md` by default, one word per line), of Obsidian's own dictionary and of
the plugin's list. The note is the reference and syncs with the vault.

- Adding a word writes it in the note and in Obsidian. Words added from Obsidian's menu are
  accepted but not copied into the note; words of the note are added to Obsidian at the next check.
- Removing a word in the plugin's settings removes it from all three. A word deleted by hand in the
  note, or removed in Obsidian's settings, can come back from the other source.
- A button copies the plugin's list into the note. The list is kept, and works alone when the
  setting is off.
- No dictionary word is sent to a server on top of the text being checked. Obsidian's dictionary is
  shared by all your vaults (on Windows and macOS it is the system's), so words of the note become
  visible there.
- On mobile Obsidian's dictionary cannot be reached: only the note and the plugin's list are used,
  and a word removed there stays in the desktop's Obsidian dictionary. On desktop the access relies
  on an Electron interface that Obsidian does not guarantee.

### Underline shape and colours

The shape of each kind is a setting (*Appearance*: wavy, dotted or solid; grammar is dotted and
spelling wavy by default). The colours are drawn from an image, so they are CSS variables
rather than settings: `--grammalecte-wave-grammar`, `--grammalecte-wave-spelling`
and `--grammalecte-wave-default` (the fallback) for the wavy shape, and `--grammalecte-dots-*` and
`--grammalecte-line-*` (grammar or spelling, on a 4 by 4 grid) for the dotted and solid ones. The plugin sets one value per
theme. To change one, add a CSS snippet (Settings → Appearance → CSS snippets)
with the theme selector, for example:

```css
body.theme-dark {
	--grammalecte-wave-spelling: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='6' height='4' viewBox='0 0 6 4'%3E%3Cpath d='M0 2Q1.5 0 3 2T6 2' fill='none' stroke='%23ff8800'/%3E%3C/svg%3E");
}
```

Use `body.theme-light` for the light theme. A selector such as `body.theme-dark`
wins over the plugin's own, whatever the load order. The image is a wave drawn on
a 6 by 4 grid; it is scaled with the font size.

## How it works

- The note is read from the editor, Markdown syntax is replaced by spaces (so
  every offset still matches the original text), and the result is sent to the
  chosen backend.
- Grammalecte returns errors with offsets relative to each paragraph; the plugin
  maps them back onto the document and draws them as CodeMirror decorations,
  which follow your edits until the next check.
- If the document changes while a check is in flight, the result is discarded
  rather than applied at stale positions.
- The bundled engine is the official Grammalecte JavaScript build, evaluated in
  a worker with its file loader pointed at data the plugin reads from the vault.

More detail for contributors is in [AGENTS.md](AGENTS.md).

## Development

```bash
pnpm install
pnpm run dev     # watch build into main.js
pnpm run build   # type-check, then production bundle
pnpm run lint
pnpm run test
```

Tests that need a Grammalecte server are skipped unless one is reachable
(`GRAMMALECTE_SERVER` overrides the URL), and the engine tests are skipped until
the engine is installed in `engine/`.

### Releasing

Versions follow [Semantic Versioning](https://semver.org): `major.minor.patch`,
with no `v` prefix and no pre-release suffix. Obsidian reads the version from
`manifest.json` and expects the release tag to match it exactly.

The version is computed from the [Conventional Commits](https://www.conventionalcommits.org)
that reach `main`, by [semantic-release](https://semantic-release.gitbook.io/):

| Commit | Version |
| --- | --- |
| `fix:`, `perf:`, `revert:` | patch |
| `feat:` | minor |
| `!` after the type, or a `BREAKING CHANGE:` footer | major |
| `docs:`, `test:`, `refactor:`, `build:`, `ci:`, `style:`, `chore:` | no release |

On every push to `main`, the **Release Obsidian plugin** workflow checks whether a
release is due. If it is, it lints, tests, builds and attests the plugin, then waits
for the approval of the `release` environment. After that approval it commits the new
version (`manifest.json`, `versions.json`, `package.json` and `CHANGELOG.md`), creates
the tag and the release with `main.js`, `manifest.json` and `styles.css`. The approval is
the moment the release becomes public. See [docs/publication.md](docs/publication.md) (in French) for the
one-time setup and for recovering from a failed run.

## Credits

This plugin started as a fork of
[grammalecte-obsidian](https://github.com/mpeterschmitt/grammalecte-obsidian) by
unurled, who wrote the original plugin, including its three backends. Thanks for
that starting point.

It has diverged since. It is no longer kept in step with the original: it has its
own plugin id, name, version numbers and release process, and it carries its own
fixes and changes. Expect differences, and report problems here rather than to
the original author. This project is maintained independently and is not
affiliated with or endorsed by unurled.

The original is published under the MIT licence. Its copyright notice is kept in
[LICENSE](LICENSE), next to this project's own.

Grammalecte is written by Olivier R. and released under the GPL v3. This plugin
only drives it: the engine is downloaded from the official releases and is not
redistributed here.

## Licence

MIT — see [LICENSE](LICENSE). In short: do what you like with it, and it comes
with absolutely no warranty. The author is not liable for any damage, data loss
or other trouble arising from its use.
