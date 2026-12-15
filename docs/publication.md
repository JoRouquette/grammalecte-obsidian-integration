# Publication

Cette page décrit comment sortir une nouvelle version du plugin.

## Règles de version

Les versions suivent [SemVer](https://semver.org) : `majeure.mineure.correctif`, sans préfixe
`v` et sans suffixe de préversion. Obsidian lit la version dans `manifest.json` et attend que
l'étiquette (tag) de la release lui soit identique.

- `manifest.json` et `package.json` portent la même version.
- La version doit être strictement supérieure à la plus haute étiquette existante.
- Une version qui a déjà une étiquette est ignorée : il n'y a rien à publier.
- Un brouillon de release n'a pas d'étiquette tant qu'il n'est pas publié, donc il ne compte pas dans cette comparaison.

## Déroulé

1. Lancer le workflow **Bump version** sur `main` et choisir `patch`, `minor` ou `major`. Il pousse une branche `chore/bump-version-X.Y.Z` et met le lien de la pull request dans le résumé de l'exécution.
2. Ouvrir cette pull request, la relire et la fusionner. Les workflows lancés avec le jeton du workflow ne se déclenchent pas sur la branche poussée par ce même jeton : le lint tourne à l'ouverture de la pull request, pas avant.
3. Le workflow **Release Obsidian plugin** construit alors le plugin et crée une release en **brouillon**, étiquetée avec la nouvelle version.
4. Vérifier les fichiers du brouillon (`main.js`, `manifest.json` et `styles.css`), puis le publier. L'étiquette est créée à ce moment-là.

Aucun tag, aucune release et aucun lancement de workflow ne se fait sans validation humaine : la
publication du brouillon est le geste qui rend la version publique.

## Première version

La version `1.0.0` n'a pas besoin de montée de version : `manifest.json` la porte déjà. Elle se
lance en démarrant à la main le workflow **Release Obsidian plugin** depuis `main`.

## Quand un workflow échoue

Le workflow de release refuse :

- une version qui n'est pas de la forme `x.y.z` (zéros de tête interdits) ;
- une version qui diffère entre `manifest.json` et `package.json` ;
- une version qui n'est pas supérieure à la dernière étiquette.

Si une exécution échoue après la création d'un brouillon, publiez ou supprimez ce brouillon
avant de relancer le workflow : il refuse de créer une seconde release pour la même étiquette.

## Annuaire des plugins Obsidian

L'entrée du plugin se gère sur [community.obsidian.md](https://community.obsidian.md), pas par
une pull request sur `obsidianmd/obsidian-releases`.

- Obsidian lit `manifest.json` sur la branche par défaut, et la release dont l'étiquette est égale à la version du manifeste.
- La release doit contenir `main.js`, `manifest.json` et `styles.css`.
- Après une nouvelle release, relancez la revue depuis la page de l'entrée (**Check for new releases**).
- Le dépôt doit avoir ses issues activées.
- `minAppVersion` reste à 1.4 tant que le plugin garde un repli pour les versions d'Obsidian plus anciennes que 1.13.
