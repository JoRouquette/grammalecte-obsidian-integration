# Développement

Cette page s'adresse aux contributeurs : outils, commandes, tests et conventions.

## Prérequis

- Node.js 22 ou 24 (la CI teste ces deux versions).
- pnpm, via Corepack (`corepack enable`).

## Commandes

```bash
pnpm install
pnpm run dev     # build en continu vers main.js
pnpm run build   # vérification des types, puis bundle de production
pnpm run lint
pnpm run test
```

- `pnpm run build` lance `tsc -noEmit`, puis esbuild.
- `pnpm run lint` s'exécute avec `--max-warnings 0` : un avertissement fait échouer la commande.
- Pour essayer le plugin, copiez `main.js`, `manifest.json` et `styles.css` dans `<vault>/.obsidian/plugins/correcteur-grammalecte/`, puis rechargez Obsidian.

## Tests

Les tests utilisent vitest. `tests/stubs/obsidian.ts` remplace l'API d'Obsidian (alias dans
`vitest.config.ts`).

- Les tests qui ont besoin d'un serveur Grammalecte sont ignorés tant qu'aucun n'est joignable. `GRAMMALECTE_SERVER` remplace l'adresse utilisée.
- Les tests du moteur sont ignorés tant que le moteur n'est pas installé dans `engine/`.
- Les doublures de worker (`FakeWorker`) répondent par des messages `{ id, ok, result }`. Un changement du protocole entre `runner.ts` et `glue.ts` oblige à mettre à jour `runner.test.ts`, `worker.test.ts`, `glue-worker.test.ts` et `js-provider.test.ts`.
- Les tests de positions (`offsets.test.ts`, `provider-offsets.test.ts`, `types.test.ts`) doivent rester verts à chaque modification de la conversion des positions.
- Un test de `installer-integrity.test.ts` compresse un gros tampon : il peut dépasser son délai quand la machine est chargée.

## Conventions

- **Lint** : `eslint-plugin-obsidianmd`. Le dossier `engine/` est ignoré. Les intitulés de l'interface suivent la casse « phrase » ; les marques et sigles reconnus (Grammalecte, Markdown, JavaScript, HTTP, MB) sont déclarés dans `eslint.config.mts`.
- **Désactivations ESLint en ligne** : la configuration les refuse sans description et pour `no-deprecated`. Une exception se décide dans `eslint.config.mts`, avec sa justification.
- **Réglages** : toute nouvelle option s'ajoute dans `src/settings.ts` (forme, valeur par défaut, bornes éventuelles) puis dans `src/ui/settingsTab.ts`, une seule fois, pour les deux chemins d'affichage.
- **Positions** : le masquage du Markdown ne doit jamais décaler un caractère. Remplacer par des espaces, ne pas supprimer.
- **Actions GitHub** : chaque action est épinglée sur le commit complet de sa version, avec la version en commentaire.
- **Version minimale d'Obsidian** : `minAppVersion` reste à 1.4. Une API plus récente ne s'appelle que derrière un test de disponibilité.

## Branches et pull requests

La branche `main` est protégée : pas de suppression, pas de push forcé, pull request obligatoire.
Une pull request se fusionne avec un commit de fusion. Les messages de commit suivent le
format Conventional Commits, en anglais.

## Où trouver le reste

- [Architecture](architecture.md) pour le fonctionnement interne.
- [Publication](publication.md) pour les versions et les releases.
