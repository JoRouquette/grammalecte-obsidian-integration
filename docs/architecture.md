# Architecture

Cette page s'adresse aux contributeurs : comment une vérification circule dans le code, et
pourquoi le moteur intégré est construit comme il l'est.

## Vue d'ensemble

1. Le texte de la note est lu dans l'éditeur.
2. Le Markdown est neutralisé : les caractères de syntaxe sont remplacés par des espaces, donc chaque position reste celle du texte d'origine.
3. Le résultat part vers le moteur choisi (serveur local, serveur distant ou moteur intégré).
4. Grammalecte renvoie des erreurs dont les positions sont relatives à chaque paragraphe. Le plugin les replace sur le document et les dessine en décorations CodeMirror, qui suivent vos modifications jusqu'à la vérification suivante.
5. Si le document change pendant qu'une vérification est en cours, le résultat est abandonné : les positions seraient périmées.

## Organisation du code

```
src/
  main.ts              cycle de vie du plugin, commandes, barre d'état
  checker.ts           possède le moteur, transforme le texte de l'éditeur en erreurs
  settings.ts          forme et valeurs par défaut des réglages
  markdown.ts          neutralise la syntaxe Markdown en gardant les positions
  offsets.ts           conversions de positions (points de code, UTF-16, NFC)
  types.ts             forme d'une erreur, conversion des erreurs brutes de Grammalecte
  providers/
    server.ts          grammalecte-server.py, local ou distant, via requestUrl
    js.ts              le moteur JavaScript intégré
  engine/
    files.ts           liste des fichiers du moteur et dossier d'installation
    glue.ts            code ajouté aux sources du moteur, et amorce du worker
    runner.ts          cycle de vie du worker, file de requêtes, délais
    installer.ts       téléchargement de l'extension officielle, extraction, intégrité
  editor/
    extension.ts       état CodeMirror 6, décorations, clic
    menu.ts            menu de correction
  ui/settingsTab.ts    interface des réglages
```

## Positions et paragraphes

Grammalecte découpe le texte en paragraphes sur `\n` et donne les positions de chaque erreur
relativement à son paragraphe. `paragraphOffsets` et `toIssue`, dans `src/types.ts`, les
replacent sur le document. Toute modification de ce code doit garder les tests de positions au
vert.

Trois conversions entrent en jeu :

- **Serveur** : les positions sont en points de code Unicode. Elles sont converties en unités UTF-16 (`codePointToUtf16`), sinon un emoji décale tout ce qui le suit.
- **Moteur intégré** : le moteur vérifie la forme normalisée NFC de chaque paragraphe. `nfcRangeMapper` ramène les positions sur le texte d'origine. Quand une plage ne peut pas être remappée sans risque, tous les constats du paragraphe sont écartés, sans message visible, et un message `console.debug` le signale.
- **Troncature** : au-delà de la longueur maximale, le texte est coupé sans laisser la moitié d'un caractère hors du plan de base. Avant l'envoi au serveur, un caractère isolé est remplacé par U+FFFD, un pour un, donc les positions restent justes.

## Masquage du Markdown

`maskMarkdown` remplace la syntaxe par des espaces au lieu de la supprimer. Cela garde toutes
les positions intactes. Sont masqués : frontmatter, blocs de code (y compris indentés ou
imbriqués dans une liste), code en ligne, maths, type des callouts, étiquettes de notes de bas de page, définitions de
liens de référence, marqueurs de titres, de listes et de citations.

Pour les wikilinks, la cible est toujours masquée. Seuls l'alias, ou la légende d'un embed,
restent visibles pour la vérification. Un lien sans alias est entièrement masqué, y compris le nom
que le lecteur voit : c'est un choix assumé, la cible n'étant pas du texte rédigé. Une faute dont la
plage recouvre du texte masqué est écartée par `coversMaskedText` (`checker.ts`), sans message.
C'est une heuristique par classe de caractères : les espaces et les marqueurs `*`, `_`, `~`, `=` ne
comptent pas, tout autre caractère masqué fait écarter la faute.

À l'application, `applyIssueReplacement` (`editor/apply.ts`) refuse une suggestion de plus de
`max(200, 4 × longueur de la plage)` caractères, ou qui contient un saut de ligne, un caractère de
contrôle ou un contrôle de direction du texte. La suggestion peut venir d'un serveur distant : le
document reste intact et une notice l'indique. Ce contrôle borne la taille et la forme, il ne
filtre pas la syntaxe Markdown tenant sur une ligne.

## Le moteur intégré

Le moteur est le build JavaScript officiel de Grammalecte, un ensemble de scripts classiques.

- Ils sont concaténés avec `ENGINE_GLUE` et évalués dans une seule portée de fonction où `process` et `require` sont masqués. Le moteur emprunte alors son chemin « navigateur », même dans Electron.
- `helpers.loadFile` est remplacé : les fichiers de données viennent de chaînes que le fil principal lit dans le vault.
- Le moteur n'est jamais commité. Il est téléchargé dans `engine/` à l'exécution, et ignoré par git.

### Le worker

`EngineRunner` (`src/engine/runner.ts`) fait tourner le moteur dans un Web Worker construit à
partir d'un blob.

- Le worker traite une requête à la fois. Les requêtes attendent dans une file côté plugin et lui sont transmises une par une.
- Le délai d'une requête se mesure donc à partir de son envoi au worker, jamais pendant son attente derrière une autre.
- Délais : 120 s pour le chargement (le dictionnaire est lourd sur mobile), 30 s pour une vérification, 15 s pour une suggestion.
- Un worker qui dépasse son délai n'est plus considéré comme fiable : il est abandonné, toutes les requêtes en attente sont rejetées, et `JsProvider` en démarre un neuf à l'appel suivant.
- Avant tout code du moteur, le worker remplace les points d'entrée réseau par des fonctions qui lèvent une erreur. Cela réduit la surface qu'un moteur altéré pourrait utiliser pour faire sortir du texte. Ce n'est pas une frontière de sécurité : notamment les workers imbriqués, `import()` dynamique, BroadcastChannel, WebTransport, indexedDB et les copies de `fetch` prises sur les prototypes restent possibles.

### Installation et intégrité

`src/engine/installer.ts` :

1. interroge l'API du catalogue d'extensions Mozilla ; l'adresse de téléchargement doit être en https sur `addons.mozilla.org` ou `addons.cdn.mozilla.net` ;
2. télécharge l'archive et vérifie sa somme SHA-256 contre celle publiée ;
3. n'extrait que les fichiers de la liste `ENGINE_FILES`, avec des plafonds de taille (archive 20 Mo ; fichier 25 Mo et total 40 Mo, d'abord sur les tailles déclarées, puis recontrôlés après décompression) ;
4. vérifie que chaque fichier est présent et non vide, et que les fichiers de données sont du JSON valide ;
5. écrit tout dans `engine.tmp/`, le manifeste `engine-manifest.json` en dernier, puis échange les dossiers (`engine` → `engine.old`, `engine.tmp` → `engine`).

Le manifeste contient l'empreinte SHA-256 de chaque fichier. `readVerifiedEngine` la recalcule
à chaque chargement et refuse de rendre un fichier qui ne correspond plus. Les octets vérifiés sont
ceux qui partent au worker, sans relecture entre le contrôle et l'exécution.

Ce contrôle détecte une corruption, une synchronisation partielle ou la modification d'un seul
fichier. Il ne protège pas contre quelqu'un qui peut écrire dans le dossier du plugin : le manifeste
y est écrit avec les fichiers, et cette personne pourrait aussi remplacer `main.js`.

Les opérations qui touchent au dossier du moteur (écriture et échange à l'installation, suppression,
lecture et vérification) passent dans une même file. Un chargement ne voit donc jamais un dossier à
moitié échangé, et un échange ne démarre pas sous une lecture. Le téléchargement, la vérification de
l'archive et son extraction se font avant, hors de la file : une connexion lente ne bloque pas les
vérifications. Si seul `engine.old` existe (arrêt brutal entre les deux renommages), il est remis en
place à la prochaine lecture ou installation. Si cette remise en place échoue, l'installation s'arrête
avec un message qui demande de supprimer le moteur puis de le réinstaller. La suppression retire
`engine.old` avant `engine`, pour que la récupération ne le ramène pas.

## Réglages

`src/ui/settingsTab.ts` décrit les réglages une seule fois, sous forme de lignes et de
sections. Deux chemins les affichent :

- à partir d'Obsidian 1.13, `getSettingDefinitions()` fournit des définitions déclaratives, ce qui rend les réglages cherchables ;
- avant, `display()` les dessine à l'ancienne.

`manifest.json` garde `minAppVersion` à 1.4. Les API plus récentes ne sont appelées que lorsque
la version d'Obsidian les fournit.
