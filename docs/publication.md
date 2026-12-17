# Publication

Cette page décrit comment sortir une nouvelle version du plugin.

## Règles de version

Les versions suivent [SemVer](https://semver.org) : `majeure.mineure.correctif`, sans préfixe
`v` et sans suffixe de préversion. Obsidian lit la version dans `manifest.json` et attend que
l'étiquette (tag) de la release lui soit identique.

La version n'est plus choisie à la main : [semantic-release](https://semantic-release.gitbook.io/)
la calcule à partir des [Conventional Commits](https://www.conventionalcommits.org) qui arrivent
sur `main`.

| Commit sur `main` | Version |
| --- | --- |
| `fix:`, `perf:`, `revert:` | correctif |
| `feat:` | mineure |
| `!` après le type, ou un pied de page `BREAKING CHANGE:` | majeure |
| `docs:`, `test:`, `refactor:`, `build:`, `ci:`, `style:`, `chore:` | aucune release |

L'étiquette est la version nue (`1.2.3`). `manifest.json`, `package.json` et `versions.json` sont
mis à jour par le workflow, dans le commit de release, avec le `CHANGELOG.md`.

## Déroulé

À chaque poussée sur `main`, le workflow **Release Obsidian plugin** :

1. calcule la version suivante à blanc (job `plan`) et s'arrête s'il n'y a rien à publier ;
2. vérifie, construit et atteste le plugin à cette version (jobs `build` et `attest`) ;
3. attend votre approbation de l'environnement `release` ;
4. une fois approuvé, écrit la version, la committe sur `main`, crée l'étiquette puis la release, publiée, avec `main.js`, `manifest.json` et `styles.css` (job `release`).

Votre approbation est le geste qui rend la version publique : il n'y a pas de brouillon à publier ensuite. Avant d'approuver, les fichiers qui seront publiés se téléchargent dans l'artefact `release-files` de l'exécution.
Aucun commit de release, aucune étiquette et aucune release ne se fait sans votre approbation. Les
jobs `plan`, `build` et `attest` tournent seuls et ne publient aucune release. `attest` enregistre toutefois une attestation de provenance, y compris pour une version dont l'exécution sera ensuite rejetée ou périmée. Elle désigne le commit de `main` qui a servi à construire, pas le commit de release, qui ajoute seulement la version et le `CHANGELOG.md`.

Le job `release` refuse de continuer :

- si `main` a bougé depuis le début de l'exécution ;
- si les fichiers téléchargés ne sont pas ceux qui ont été construits (empreinte comparée dans `attest` puis dans `release`) ;
- si la version recalculée n'est pas celle qui a été planifiée, ou si le manifeste construit diffère du manifeste à committer.

Il n'y a alors rien de publié.

**Exécution périmée.** Tout push sur `main` pendant qu'une exécution attend votre approbation la rend
périmée : l'approuver échoue sur « main moved ». Rejetez-la, puis approuvez l'exécution la plus
récente, qui replanifie la release. Tant que la périmée n'est pas rejetée ou terminée, la suivante
reste en file.

**Fenêtre de publication.** Le commit de release, qui met `manifest.json` à la nouvelle version, est sur `main` et l'étiquette existe avant que la release soit publiée : le plugin crée d'abord la release en brouillon, y envoie les fichiers, puis la publie. Si le job échoue entre les deux, la version est étiquetée mais pas publiée : semantic-release la compte, et la suivante repart de cette étiquette et saute la version (voir « Quand un workflow échoue »). Une release publiée ne se rattrape pas toujours en supprimant son étiquette : si les « releases immuables » de GitHub sont activées sur le dépôt (Settings > General), l'étiquette et les fichiers sont verrouillés dès la publication, la version est définitive et se corrige par une version suivante. Sinon, pour défaire une release : supprimez la release, puis l'étiquette distante, puis annulez le commit de release par une pull request (`git revert`). Sa fusion relance `plan` : l'exécution qui suit annonce de nouveau la version tant que les commits `fix` sont dans l'historique, donc rejetez-la si vous ne voulez pas republier. Pour reprendre une release manquante, recréez-la à la main (voir « Quand un workflow échoue » : n'y supprimez pas l'étiquette).

## Mise en place (une seule fois)

À faire **avant** de fusionner la pull request qui introduit ce workflow.

- **Environnement `release`** : dans les réglages du dépôt, créer l'environnement `release`, y ajouter un relecteur obligatoire et limiter les branches de déploiement à `main`. Laisser « Prevent self-review » désactivé tant que vous êtes le seul relecteur, sinon vous ne pouvez pas approuver votre propre exécution. Un environnement qui n'existe pas est créé par GitHub sans aucune protection : la release partirait sans approbation.
- **Secret `RELEASE_TOKEN`** : à enregistrer comme secret **de l'environnement `release`**, pas du dépôt. Un secret de dépôt est lisible par n'importe quel workflow du dépôt, donc l'approbation ne le protégerait pas. `main` exige une pull request : ce jeton est celui d'un compte qui peut contourner cette règle. Préférer un jeton à portée limitée à ce dépôt (`contents: write`, sans permission sur les workflows) et à expiration courte.
- **Contournement du ruleset** : ajouter ce compte à la liste de contournement du ruleset « Protect main ». Cette liste contient des rôles, des équipes ou des GitHub Apps, pas des utilisateurs : sur un dépôt personnel, c'est en pratique le rôle d'administrateur du dépôt (`Repository admin`), et le jeton doit être celui d'un compte qui a ce rôle.
- **Étiquettes (recommandé)** : le job `plan` tourne à chaque push sur `main` avec le jeton du workflow en écriture (le plugin GitHub le demande même à blanc). Un ruleset d'étiquettes qui réserve la création des étiquettes de version à ce même rôle limite ce que ce job peut faire (il bloque aussi la suppression d'une étiquette par un autre rôle).

Le jeton est dans l'environnement du processus semantic-release. Le script de version n'y tourne plus : la version est écrite dans une étape précédente, sans jeton. Mais ce processus charge encore du code du dépôt : `.github/release/release.config.cjs`, tout fichier de configuration semantic-release à la racine (`.releaserc*`, `release.config.*`, clé `release` de `package.json`), les plugins verrouillés et leurs dépendances, et les commandes `exec`. Relisez toute modification de ces fichiers, de `version-bump.mjs`, de `.github/` et du lockfile de `.github/release/` comme du code sensible. Aucune valeur issue d'un commit (notes, titre) ne doit entrer dans une commande `exec`.

Le jeton à expiration courte doit être renouvelé avant sa date : sinon la release échoue sans autre cause apparente. Le workflow suppose un dépôt public (`git fetch` et `git ls-remote` sans identifiants).

## Avant de fusionner

Contrôler, depuis un clone à jour (`git fetch --tags origin`) :

- `git merge-base --is-ancestor 1.0.0 origin/main` : l'étiquette `1.0.0` doit faire partie de l'historique de `main`, sinon semantic-release ne voit aucune release précédente, calcule de nouveau `1.0.0` et le job `release` échoue sur l'étiquette qui existe déjà ;
- `git log 1.0.0..origin/main --format=%s` : la liste des commits qui compteront pour la prochaine version ;
- la stratégie de fusion : en fusion classique, chaque commit de la branche est analysé, donc un `fix` ou un `feat` dans la pull request déclenche une release au merge. En rebase, chaque commit est analysé comme en fusion classique. En squash, c'est le titre qui compte, plus les pieds de page `BREAKING CHANGE:` du message : mettre le titre en `ci:` et relire le corps.

## Première exécution

L'étiquette `1.0.0` existe déjà, sur le commit de la première release publiée (vérifié sur origin le 16/12/2026). Au premier passage sur `main` après la fusion, semantic-release part de cette étiquette : si seuls des commits correctifs (`fix`, `perf`, `revert`) l'ont suivie, le résultat est un correctif, donc `1.0.1`, avec un `CHANGELOG.md` qui ne couvre que ces commits. Un `feat` donnerait `1.1.0`, un changement cassant `2.0.0`. Si aucun commit publiable n'a suivi la dernière étiquette (`docs`, `ci`, `chore`, `test`, `refactor`, `build`, `style`), le `plan` annonce simplement qu'il n'y a rien à publier.

## Quand un workflow échoue

- Avant l'approbation, rien n'est publié : corrigez et relancez (`workflow_dispatch` sur `main`).
- Dans le job `release`, l'ordre est : commit de release poussé sur `main`, puis étiquette, puis release. **Ne supprimez pas l'étiquette pour relancer le workflow** : le commit de release est déjà sur `main`, et un rejeu ajouterait une seconde section au `CHANGELOG.md`, un second commit de release et une seconde release.
  - Si l'étiquette existe mais que la release n'est pas publiée : ouvrez d'abord la page des releases. Si un **brouillon** porte la version (le plugin l'a créé puis a échoué en route), vérifiez qu'il contient `main.js`, `manifest.json` et `styles.css` (sinon `gh release upload <version> --clobber main.js manifest.json styles.css`, ou l'interface web si `gh` ne trouve pas le brouillon), puis publiez-le depuis la page des releases (Edit, puis Publish release) ou avec `gh release edit <version> --draft=false`. S'il n'y a aucun brouillon, recréez la release à la main, en brouillon puis publiée (c'est la forme qui convient aussi aux releases immuables), avec `gh release create <version> --draft --verify-tag --title <version> --notes-file <notes> main.js manifest.json styles.css`, depuis le dossier où vous avez téléchargé l'artefact `release-files` de l'exécution. Les notes sont la section de la version dans `CHANGELOG.md`. Vérifiez les trois fichiers du brouillon, puis `gh release edit <version> --draft=false`.
  - Si le commit de release est sur `main` sans étiquette : vérifiez que `main` n'a pas avancé depuis, créez l'étiquette à la main sur ce commit, puis la release comme ci-dessus.
- Un `plan` sans version annoncée n'est pas une erreur : il n'y a rien à publier.

## Annuaire des plugins Obsidian

L'entrée du plugin se gère sur [community.obsidian.md](https://community.obsidian.md), pas par
une pull request sur `obsidianmd/obsidian-releases`.

- Obsidian lit `manifest.json` sur la branche par défaut, et la release dont l'étiquette est égale à la version du manifeste.
- La release doit contenir `main.js`, `manifest.json` et `styles.css`.
- Après une nouvelle release, relancez la revue depuis la page de l'entrée (**Check for new releases**).
- Le dépôt doit avoir ses issues activées.
- `minAppVersion` reste à 1.4 tant que le plugin garde un repli pour les versions d'Obsidian plus anciennes que 1.13.
