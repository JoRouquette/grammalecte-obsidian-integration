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

- Underlines appear as you stop typing. Click one to open the correction menu:
  - a suggestion applies it immediately;
  - **Ignore this rule** silences that Grammalecte rule everywhere;
  - **Add to personal dictionary** silences that word everywhere;
  - **Learn more** opens Grammalecte's explanation page, when the rule has one.
- The ribbon icon (✓) checks the current note on demand.
- The status bar shows the issue count for the current note, `no issue`, or
  `error` — hover it for the reason.

### Commands

| Command | What it does |
| --- | --- |
| **Check the current note** | Runs a check now, and reports connection errors immediately |
| **Clear highlights** | Removes the underlines from the current note |
| **Toggle checking as you type** | Switches between live and on-demand checking |

Assign hotkeys to them in *Settings → Hotkeys*.

## Settings

| Setting | Meaning |
| --- | --- |
| **Grammar checker** | Which backend to use, and its URL or engine install |
| **Check as you type** | Re-check shortly after you stop typing |
| **Typing delay** | How long to wait, 300–5000 ms (default 1200) |
| **Grammar mistakes** | Report grammar errors |
| **Spelling mistakes** | Report unknown words |
| **Ignore Markdown syntax** | Blank out code, math, link targets and frontmatter before checking |
| **Maximum note length** | Characters checked in one pass; longer notes are checked up to this limit and the status bar says `partial` |
| **Personal dictionary** | Words never reported as misspelled, one per line |
| **Ignored rules** | Grammalecte rule ids never reported, one per line |

Rule ids look like `g3__conf_marre_mare__b2_a1_1`; the *Ignore this rule* menu
entry fills this list for you.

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

1. Run the **Bump version** workflow on `main` and pick `patch`, `minor` or
   `major`. It pushes a `chore/bump-version-X.Y.Z` branch and links to the pull
   request in the run summary.
2. Open that pull request, check it, and merge it.
3. The **Release Obsidian plugin** workflow then builds the plugin and creates a
   **draft** release tagged with the new version.
4. Check the draft's files (`main.js`, `manifest.json`, and `styles.css` if
   there is one), then publish it. The tag is created at that moment.

When the release workflow runs after the merge, it refuses a version that is not
a plain `x.y.z`, that differs between `manifest.json` and `package.json`, or that
is not higher than the latest tag. A version that already has a tag is skipped
with nothing to release. A draft has no tag until it is published, so it does not
count in that comparison.

The first release, `1.0.0`, needs no bump: `manifest.json` already says `1.0.0`.
Start it by running the **Release Obsidian plugin** workflow by hand from `main`.

If a run fails after a draft was created, publish or delete that draft before
running the workflow again: it refuses to create a second release for the same
tag.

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
