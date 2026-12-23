# Utilisation

Cette page s'adresse aux utilisateurs du plugin : choix du moteur, commandes, réglages.

## Les trois moteurs

Le moteur se choisit dans *Paramètres → Correcteur Grammalecte → Grammar checker*. Les
soulignements, le menu de correction et les commandes sont identiques quel que soit le moteur.

| Moteur | Mise en place | Destination du texte | Mobile |
| --- | --- | --- | --- |
| **Serveur local** | Lancer `grammalecte-server.py` vous-même | Reste sur votre machine si l'adresse est la sienne | Non |
| **Serveur distant** | L'adresse d'un serveur Grammalecte de confiance | Envoyé à ce serveur | Oui |
| **Moteur intégré** | Un clic dans les paramètres | Reste sur votre appareil | Oui |

### Serveur local

Téléchargez le paquet Python de Grammalecte sur [grammalecte.net](https://grammalecte.net), puis
démarrez le serveur :

```bash
python3 grammalecte-server.py -p 8080
```

Indiquez `http://localhost:8080` comme adresse du serveur, puis appuyez sur **Test** dans les
paramètres. Le bouton affiche la version de Grammalecte quand la connexion fonctionne. Si un
autre service répond sur cette adresse, le test le signale.

### Serveur distant

Tout hôte qui exécute le même `grammalecte-server.py` convient, par exemple un serveur à vous.
Le texte de vos notes lui est envoyé en entier : n'utilisez qu'une instance de confiance.
C'est l'option la plus simple sur mobile.

Il n'y a pas d'adresse par défaut : renseignez celle de votre serveur dans les paramètres.

### Moteur intégré (hors ligne)

Choisissez *Bundled engine* et appuyez sur **Install / update**. Le plugin télécharge
l'extension officielle de Grammalecte pour navigateur depuis addons.mozilla.org, puis en extrait
les 9 Mo environ de moteur et de dictionnaires dont il a besoin, dans
`<vault>/.obsidian/plugins/correcteur-grammalecte/engine/`.

La vérification s'exécute ensuite dans Obsidian, dans un Web Worker, pour que la frappe reste
fluide. Le texte est vérifié sur place et n'est envoyé nulle part.

- La première vérification après chaque démarrage prend un moment, le temps de charger le dictionnaire.
- Le moteur chargé occupe environ 40 Mo de mémoire (mesuré sur ordinateur). Sur un vieux téléphone, un serveur distant peut être un meilleur compromis.
- **Remove** supprime de nouveau les fichiers téléchargés.

#### Contrôle d'intégrité

À l'installation, le plugin enregistre l'empreinte SHA-256 de chaque fichier du moteur. À chaque
chargement, il recalcule ces empreintes et les compare. Si un fichier a changé ou s'il est
abîmé, le moteur est considéré comme non installé, avec un message qui demande de le
réinstaller, et le fichier concerné n'est pas exécuté. Ce contrôle protège d'une corruption ou d'une
synchronisation partielle ; il ne protège pas d'une personne qui peut écrire dans le dossier du plugin.

Si une installation a été interrompue au mauvais moment, le plugin remet en place la version
précédente à la prochaine vérification, ou à la prochaine installation.

## Réseau et confidentialité

Aucun texte de note n'est envoyé tant que vous ne lancez pas une vérification. Le bouton **Test**
envoie une courte phrase d'essai, et le menu de correction envoie un mot seul pour obtenir des
suggestions. La vérification pendant la frappe est désactivée par défaut.

Les serveurs doivent utiliser `https://`, sauf sur cette machine (`localhost`, `127.0.0.0/8`,
`[::1]`). Le HTTP en clair vers un autre hôte est refusé, sauf si vous cochez **Allow
unencrypted connections**. Quiconque se trouve sur le trajet réseau peut alors lire le texte.

Usage du réseau :

- **Serveur local** : les requêtes vont à l'adresse indiquée, sur cette machine par défaut. Le texte ne reste sur votre machine que si cette adresse est bien celle de cette machine.
- **Serveur distant** : le texte de la note est envoyé à l'adresse indiquée.
- **Moteur intégré** : un téléchargement de l'extension officielle depuis addons.mozilla.org quand vous appuyez sur **Install / update**. Aucun texte n'est envoyé.
- **Learn more** (menu de correction) : ouvre grammalecte.net dans votre navigateur, uniquement quand vous cliquez. Aucun texte de note n'est envoyé.
- Le plugin n'a ni télémétrie, ni statistiques, ni compte, ni publicité.

Le worker du moteur intégré est configuré pour refuser l'accès au réseau. C'est une précaution,
pas une frontière de sécurité.

## Utiliser le plugin

- Les soulignements apparaissent quand vous arrêtez de taper si **Check as you type** est activé (désactivé par défaut) ; sinon, lancez **Check the current note**. Un clic ouvre la carte de correction (ou le menu natif d'Obsidian, selon le réglage **Correction display**) :
  - une suggestion l'applique immédiatement, sauf si elle est anormalement longue ou contient un saut de ligne ou un caractère de contrôle : une notice l'indique et la note reste intacte ;
  - **Ignore this rule** fait taire cette règle Grammalecte partout ;
  - **Add to personal dictionary** fait taire ce mot partout ;
  - **Learn more** ouvre la page d'explication de Grammalecte, quand la règle en a une.
  - Au clavier, sur la carte : les chiffres 1 à 9 appliquent la suggestion correspondante, une lettre lance l'action qui la porte (`R` corriger la règle, `T` corriger le type, `D` dictionnaire, `I` ignorer la règle, `L` en savoir plus), les flèches déplacent la sélection, Entrée valide et Échap ferme. Le réglage **Keyboard shortcuts** les désactive.
- Quand la note contient plusieurs fautes de la même règle ou du même type, le menu propose aussi **Fix the N occurrences of this rule** et **Fix all N issues of type …** (voir [Corriger plusieurs fautes d'un coup](#corriger-plusieurs-fautes-dun-coup)).
- L'icône du ruban (✓) vérifie la note courante à la demande.
- Le **panneau des erreurs** (commande *Show the issues panel*) liste dans la barre latérale droite toutes les fautes de la note courante, dans l'ordre du document, avec leur ligne et le texte qui les entoure. On filtre par grammaire ou orthographe, un clic sur une entrée sélectionne le texte fautif dans la note, et le bouton d'une entrée applique sa première suggestion. Pour une faute de grammaire, le type de la règle s'affiche à côté du badge. Pour une faute d'orthographe, la première suggestion est demandée au correcteur à mesure que la liste s'affiche, uniquement pour les entrées visibles : le bouton apparaît dès qu'elle arrive, et reste absent si le mot n'a aucune suggestion (cliquez alors le mot dans la note pour voir les autres propositions). La liste suit la note en cours d'édition et se met à jour après chaque vérification.
- La barre d'état indique le nombre de fautes de la note par type (grammaire, orthographe), `no issue`, ou `error`. Survolez-la pour connaître la raison, cliquez dessus pour ouvrir le panneau des erreurs. Le réglage **Status bar** choisit le détail par type, le total seul, ou la masque.
- Si la note change pendant qu'une vérification est en cours, le résultat est abandonné plutôt qu'appliqué à des positions périmées.

### Ce qui est ignoré dans une note

Avec **Ignore Markdown syntax** (activé par défaut), le plugin ne vérifie pas :

- le frontmatter, les blocs de code (y compris indentés ou imbriqués dans une liste) et le code en ligne ;
- les formules mathématiques ;
- les cibles de liens ; pour un wikilink avec alias, seul l'alias (ou la légende d'un embed) est vérifié ; un wikilink sans alias est lu comme son nom (voir plus bas) ;
- le type des callouts (`> [!note]`), l'étiquette des notes de bas de page et les définitions de liens de référence (le titre et le texte restent vérifiés) ;
- les marqueurs de titres, de listes et de citations.

Avec **Ignore Templater tags** (activé par défaut), le plugin ne vérifie pas les balises Templater : tout ce qui se trouve de `<%` à `%>`, y compris sur plusieurs lignes et avec les variantes `<%*`, `<%-`, `<%_`, `-%>` et `_%>`. Un `<%` sans `%>` de fermeture reste vérifié. Comme Templater, qui s'arrête au premier `%>` sans lire les chaînes JavaScript de la balise, le plugin ferme la balise au premier `%>`. Quand **Ignore Markdown syntax** est activé, un `<%` écrit dans un code en ligne ou dans un bloc de code est une simple citation, pas une balise : il n'ouvre rien et le texte qui suit reste vérifié (un `<%` dans un bloc de code indenté ou entre doubles accents graves n'est pas reconnu comme une citation). Réglage désactivé, le code est vérifié comme du texte et une balise reste une balise partout, comme dans un fichier de gabarit. Un mot placé sur la même ligne qu'une balise, que la clé d'un champ Dataview ou qu'une URL, juste après elle, ne reçoit plus de demande de majuscule, puisqu'il ne commence pas la phrase dans la note ; après un commentaire, la demande est conservée, car un commentaire n'affiche rien.

Avec **Ignore comments** (activé par défaut), le plugin ne vérifie pas les commentaires Obsidian (`%% ... %%`) ni les commentaires HTML (`<!-- ... -->`), y compris sur plusieurs lignes. Un commentaire sans marque de fermeture reste vérifié. Les marques écrites dans du code (bloc, code en ligne), dans les formules ou dans le frontmatter ne comptent pas. Dans un même passage, la marque la plus proche gagne : un `%%` à l'intérieur d'un commentaire HTML n'ouvre pas de commentaire Obsidian.

Avec **Ignore Dataview field names** (activé par défaut), le plugin ne vérifie pas le nom ni le `::` d'un champ Dataview en ligne : `statut:: fini` en début de ligne (après une puce éventuelle), `[statut:: fini]` ou `(statut:: fini)`. La valeur reste vérifiée. Un nom de champ ne contient que des lettres, des chiffres, `_`, `-`, `/` et des espaces (60 caractères au plus) et le `::` est suivi d'un espace : `std::vector` ou un `::` en milieu de phrase ne sont pas touchés.

Avec **Ignore bare web addresses** (activé par défaut), le plugin ne vérifie pas les adresses `http://` et `https://` écrites dans le texte, sans la ponctuation qui termine la phrase.

Avec **Ignore phonetic transcriptions** (activé par défaut), le plugin ne vérifie pas non plus une transcription : un texte entre barres obliques (`/likɔtʃe/`) ou entre crochets (`[ʃa]`) qui contient au moins un symbole de l'alphabet phonétique international. Un `et/ou` ou un `[mot]` ordinaire reste vérifié, de même qu'une transcription écrite uniquement avec des lettres ordinaires (`/ki/`). Pour ce que cette règle ne couvre pas, la liste **Ignored patterns** accepte des expressions régulières.

Avec **Read link names in their sentence** (activé par défaut), un wikilink sans alias est lu comme son nom : dans `la [[Monairie]] sont`, Grammalecte voit « la Monairie sont » et ne propose plus de corriger « la » en « là », et `l'[[Arali]]` reste une apostrophe. Le nom lui-même n'est jamais signalé ni corrigé, la cible du lien n'est pas modifiée. Désactivé, un wikilink sans alias est ignoré en entier.

Avec **No capital letter at the start of a list item** (activé par défaut), le plugin ne demande pas de majuscule au premier mot d'un élément de liste. Une majuscule en début de paragraphe reste demandée.

Une faute dont la plage recouvre du texte ignoré (lien, code en ligne, note de bas de page...) est écartée sans message : appliquer la suggestion réécrirait ce texte. Les marqueurs d'emphase (`*`, `_`, `~`, `=`) ne comptent pas.

### Commandes

| Commande | Effet |
| --- | --- |
| **Check the current note** | Lance une vérification tout de suite et signale aussitôt les erreurs de connexion |
| **Clear highlights** | Retire les soulignements de la note courante |
| **Toggle checking as you type** | Bascule entre vérification pendant la frappe et vérification à la demande |
| **Show the issues panel** | Ouvre le panneau latéral qui liste les fautes de la note courante |
| **Fix typography in the note** | Revérifie la note, puis corrige toutes les fautes des familles cochées dans les réglages |
| **Fix typography in the selection** | Idem, limité au texte sélectionné |
| **Fix every issue in the note (asks first)** | Corrige les fautes de toutes les familles, après avoir listé leur nombre par règle et demandé confirmation ; les fautes à plusieurs suggestions suivent le réglage « Several suggestions » |

Attribuez-leur des raccourcis dans *Paramètres → Raccourcis clavier*.

### Corriger plusieurs fautes d'un coup

Grammalecte signale beaucoup de fautes qui n'ont qu'une seule correction : une apostrophe droite à remplacer par une apostrophe typographique, une espace à remplacer par une espace insécable, deux espaces de suite. Les corriger une à une est fastidieux.

- Depuis le menu de correction : **Fix the N occurrences of this rule** (même identifiant de règle) et **Fix all N issues of type …** (même famille Grammalecte, comme `apos` ou `nbsp`).
- Depuis la palette de commandes : les trois commandes ci-dessus.
- Depuis le panneau latéral : un encart *Bulk fixes*, fixé en bas, liste ce qui est corrigeable d'un geste : une ligne par famille cochée dans les réglages, puis une ligne par règle qui compte au moins deux fautes corrigeables. Le bouton de chaque ligne indique le nombre de corrections et lance la même correction groupée que le menu.

Chaque correction passe par les mêmes contrôles qu'une suggestion appliquée seule : le texte doit être inchangé depuis la vérification, le remplacement doit avoir une taille raisonnable, et la syntaxe Markdown n'est pas touchée. Toutes les modifications forment une seule transaction : un seul Ctrl+Z les annule toutes. Les espaces en début de ligne ne sont jamais modifiés, car ils forment une indentation de liste ; en fin de ligne, seules deux espaces ou plus suivies d'une ligne de texte sont laissées, car elles forment un saut de ligne dur. Une faute qui ne peut pas être corrigée sans risque est laissée telle quelle et comptée dans la notice, par exemple `12 fixed, 3 left alone (3 with several suggestions)`.

Rien n'est figé dans le code, les réglages de la section *Bulk fixes* décident de ce qui est corrigé :

- **Several suggestions** : laisser la faute de côté (par défaut) ou prendre la première suggestion.
- **Fix: …** : un interrupteur par famille de règles Grammalecte. Par défaut : apostrophe typographique, espace insécable, espace avant une unité, espace en trop, signes typographiques et mise en forme des nombres. Vous pouvez en cocher d'autres, y compris des familles que Grammalecte désactive par défaut (`ocr`, `mapos`, `liga`, `poncfin` ; activez-les d'abord dans les options du serveur), ou tout décocher.

## Réglages

| Réglage | Signification |
| --- | --- |
| **Interface language** | Langue des menus, messages et réglages du plugin : celle d'Obsidian (par défaut), l'anglais ou le français. Le nom des commandes ne change qu'après un redémarrage d'Obsidian |
| **Grammar checker** | Le moteur à utiliser, avec son adresse ou l'installation du moteur intégré. Le bouton *Test* affiche son résultat dans la ligne elle-même |
| **Check as you type** | Revérifier peu après l'arrêt de la frappe |
| **Typing delay** | Délai d'attente, de 300 à 5000 ms (1200 par défaut) |
| **Grammar mistakes** | Signaler les fautes de grammaire |
| **Spelling mistakes** | Signaler les mots inconnus |
| **Ignore Markdown syntax** | Neutraliser code, maths, cibles de liens et frontmatter avant la vérification |
| **Ignore Templater tags** | Ne pas vérifier les balises Templater, de `<%` à `%>`, y compris sur plusieurs lignes. Activé par défaut ; un `<%` sans `%>` de fermeture reste vérifié, et, avec **Ignore Markdown syntax**, un `<%` cité en code n'ouvre pas de balise |
| **Ignore comments** | Ne pas vérifier les commentaires `%% ... %%` et `<!-- ... -->`, y compris sur plusieurs lignes. Activé par défaut ; un commentaire sans marque de fermeture reste vérifié |
| **Ignore Dataview field names** | Ne pas vérifier le nom ni le `::` d'un champ Dataview en ligne ; la valeur reste vérifiée. Activé par défaut |
| **Ignore bare web addresses** | Ne pas vérifier les adresses `http://` et `https://` écrites dans le texte. Activé par défaut |
| **Ignore phonetic transcriptions** | Ne pas vérifier le texte entre barres obliques ou entre crochets qui contient des symboles de l'alphabet phonétique international, comme `/likɔtʃe/`. Activé par défaut ; un texte sans aucun de ces symboles reste vérifié |
| **Read link names in their sentence** | Lire un wikilink sans alias comme son nom, pour que la phrase reste correcte aux yeux de Grammalecte. Activé par défaut |
| **No capital letter at the start of a list item** | Ne pas demander de majuscule au premier mot d'un élément de liste. Activé par défaut |
| **Maximum note length** | Nombre de caractères vérifiés en une passe (60 000 par défaut) ; au-delà, la note est vérifiée jusqu'à cette limite et la barre d'état affiche `partial` |
| **Personal dictionary** | Mots jamais signalés comme mal orthographiés, avec un champ pour en ajouter (plusieurs d'un coup en collant) et un bouton pour les retirer (voir [Dictionnaire personnel](#dictionnaire-personnel)) |
| **Share with Obsidian's spellchecker** | Partage avec le dictionnaire d'Obsidian, sur ordinateur. Désactivé par défaut |
| **Ignored rules** | Identifiants de règles Grammalecte jamais signalées, modifiés de la même façon |
| **Ignored patterns** | Expressions régulières (syntaxe JavaScript), une par ligne : le texte qui correspond n'est jamais vérifié |
| **Correction display** | Ce qui s'ouvre au clic sur une faute : la carte de correction (par défaut) ou le menu natif d'Obsidian |
| **Keyboard shortcuts** | Sur la carte, les chiffres 1 à 9 appliquent une suggestion et une lettre lance une action (affichée à côté de chaque entrée) ; flèches, Entrée et Échap pour naviguer. Activé par défaut |
| **Several suggestions** | Ce que fait une correction groupée d'une faute qui a plusieurs suggestions : la laisser, ou prendre la première |
| **Fix: …** | Un interrupteur par famille de règles corrigée par les commandes *Fix typography* |

Les identifiants de règles ressemblent à `g3__conf_marre_mare__b2_a1_1`. L'entrée de menu
*Ignore this rule* remplit cette liste pour vous. Les réglages sont rangés par thème : moteur de correction, vérification, correction, apparence, corrections groupées (avec leurs familles de règles) et exceptions.

L'interface du plugin existe en anglais et en français. Cette page cite les intitulés en
anglais, qui sont ceux de l'interface quand le réglage *Interface language* est sur l'anglais.

### Dictionnaire personnel

Les mots jamais signalés comme mal orthographiés sont enregistrés dans `dictionnaire.json`, dans le dossier du plugin. Le plugin le crée au démarrage s'il y a des mots à reprendre, sinon au premier ajout. La grammaire n'est pas concernée.

- **Reprise des versions précédentes** : à sa création, le fichier reçoit les mots de l'ancienne liste du plugin et, si le partage était activé, ceux de l'ancienne note. La note reste en place ; vous pouvez la supprimer après vérification.
- **Synchronisation** : le fichier suit vos appareils seulement si votre synchronisation copie tous les fichiers du dossier du plugin ; Obsidian Sync ne le fait probablement pas. **Désinstaller le plugin supprime le fichier.**
- **Copie de secours** : `dictionnaire.json.bak`, à côté, sert à la vérification si le fichier devient illisible.
- **Fichier illisible** : un message le signale et le plugin ne l'écrase pas.
- **Partage avec Obsidian** (ordinateur seulement, désactivé par défaut) : l'orthographe accepte aussi les mots du dictionnaire d'Obsidian, sans les copier dans le fichier ni les lister. Un mot ajouté ou retiré dans le plugin l'est aussi chez Obsidian. Ce dictionnaire est commun à tous vos coffres ; sous Windows et macOS, c'est celui du système.

Aucun mot du dictionnaire n'est envoyé au serveur Grammalecte en plus du texte de la note vérifiée : le filtrage se fait dans le plugin.

### Types des mots

Un mot accepté n'est plus signalé, mais Grammalecte ne sait pas comment l'accorder. Le bouton à étiquette d'un mot, ou **Qualifier les mots** pour tous ceux qui ne le sont pas encore, permet de lui donner un type :

- **nom** : masculin, féminin, épicène (« un ou une artiste »), à deux genres (quatre formes), à la fois nom et adjectif, ou toujours au pluriel ;
- **adjectif**, **adverbe**, **verbe** ;
- **nom propre** : prénom ou personnage (masculin, féminin, épicène), nom de famille, lieu (masculin, féminin ou sans genre précisé).

Les formes régulières sont proposées et se corrigent avant d'enregistrer.

Deux cases évitent de saisir deux fois la même forme. **Same form in the plural** (noms, sauf ceux toujours au pluriel, et adjectifs) masque les champs du pluriel. **Same form in the feminine** (adjectifs, noms à deux genres, « nom et adjectif ») masque ceux du féminin. Elles sont cochées d'avance quand les formes sont identiques.

- **Plusieurs appareils** : mettez le plugin à jour partout. Une version plus ancienne ne reconnaît pas un type récent ni les formes saisies avec lui.
- **Moteur intégré seulement.** Avec un serveur, les types n'ont aucun effet sur la grammaire ; les formes saisies restent acceptées à l'orthographe.
- **Réinstallez le moteur** s'il a été installé par une version précédente : il lui manque le compilateur de dictionnaire.
- **Verbes** : saisissez les formes voulues (infinitif, présent, participe passé). Elles ne sont pas conjuguées, les autres temps restent signalés et les corrections proposées autour d'un verbe ajouté sont souvent médiocres.
- Un adjectif ajouté mal accordé est parfois signalé sans proposition.

### Forme et couleurs des soulignements

La forme de chaque type se règle dans **Appearance** : ondulé, pointillé ou continu (une nouvelle installation souligne la grammaire en pointillé et l'orthographe en ondulé ; une installation qui avait déjà enregistré des réglages garde l'ondulé). Le soulignement est dessiné à partir d'une image : ses couleurs sont donc des variables
CSS, et non des réglages. Pour la forme ondulée : `--grammalecte-wave-grammar` (grammaire),
`--grammalecte-wave-spelling` (orthographe) et `--grammalecte-wave-default`, qui sert de repli.
Les formes pointillée et continue ont les leurs : `--grammalecte-dots-grammar`, `--grammalecte-dots-spelling`,
`--grammalecte-line-grammar` et `--grammalecte-line-spelling` (image de 4 par 4 pixels).
Le plugin en fournit une valeur pour le thème clair et une pour le thème sombre.

Pour en changer une, ajoutez un extrait CSS (Paramètres → Apparence → Extraits CSS) qui reprend le
sélecteur du thème. Par exemple, pour souligner les fautes d'orthographe en orange sur le thème sombre :

```css
body.theme-dark {
	--grammalecte-wave-spelling: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='6' height='4' viewBox='0 0 6 4'%3E%3Cpath d='M0 2Q1.5 0 3 2T6 2' fill='none' stroke='%23ff8800'/%3E%3C/svg%3E");
}
```

Utilisez `body.theme-light` pour le thème clair. L'image est une onde tracée sur une grille de
6 par 4 ; elle suit la taille de la police. Le sélecteur `body.theme-dark` l'emporte sur celui
du plugin, quel que soit l'ordre de chargement.

## Problèmes courants

- **Le test du serveur échoue** : vérifiez que `grammalecte-server.py` tourne, que l'adresse et le port correspondent, et que l'adresse est en `https://` si le serveur n'est pas sur cette machine.
- **Le moteur intégré demande une réinstallation** : un fichier ne correspond plus à son empreinte d'installation. Appuyez sur **Install / update**.
- **Le moteur intégré ne répond plus** : après un délai dépassé (30 s pour une vérification), le plugin abandonne ce worker et en démarre un neuf à l'appel suivant.
- **Un message de statut `partial`** : la note dépasse **Maximum note length**. Augmentez la limite, ou vérifiez la note par morceaux.
