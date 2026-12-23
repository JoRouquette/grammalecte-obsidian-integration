# Correcteur Grammalecte pour Obsidian

> **English version:** [README.md](README.md)

Correction grammaticale et orthographique du français dans Obsidian, avec
[Grammalecte](https://grammalecte.net). Les fautes sont soulignées pendant que vous
écrivez. Un clic ouvre l'explication et permet d'appliquer une correction.

## Fonctionnalités

- Fautes de grammaire (en bleu) et d'orthographe (en rouge) soulignées directement dans l'éditeur, avec une forme de soulignement réglable par type (ondulé, pointillé ou continu).
- La barre d'état donne le nombre de fautes par type et ouvre le panneau au clic ; son contenu se règle, ou elle se masque.
- Un clic sur un soulignement ouvre une carte avec l'explication de Grammalecte, les corrections proposées et les actions (ignorer la règle, ajouter le mot au dictionnaire). Une fois la carte ouverte, tout se fait aussi au clavier : chiffres pour les suggestions, lettres pour les actions.
- Un panneau latéral liste toutes les fautes de la note, avec filtre grammaire ou orthographe, accès direct à la faute et correction en un clic pour la grammaire.
- Vérification à la demande, ou pendant la frappe (avec délai) si vous l'activez.
- Correction groupée : toutes les apostrophes typographiques ou toutes les espaces insécables d'une note d'un seul geste, annulable d'un seul Ctrl+Z. Le panneau latéral liste en bas les corrections groupées possibles.
- Trois moteurs interchangeables, dont un qui fonctionne hors ligne et sur mobile.
- Interface en français ou en anglais, au choix (réglage *Interface language*, qui suit Obsidian par défaut).
- Le Markdown est pris en compte : code, maths, cibles de liens et frontmatter ne sont pas vérifiés.

## Installation

Le plugin n'est pas dans le catalogue communautaire. Copiez `main.js`, `manifest.json` et
`styles.css` dans `<vault>/.obsidian/plugins/correcteur-grammalecte/`, puis activez
**Correcteur Grammalecte** dans *Paramètres → Plugins communautaires*.

Pour compiler depuis les sources :

```bash
pnpm install
pnpm run build
```

## Choisir un moteur

Grammalecte ne fait pas partie du plugin. Le choix du moteur se fait dans
*Paramètres → Correcteur Grammalecte → Grammar checker*. Le reste ne change pas.

| Moteur | Mise en place | Destination du texte | Mobile |
| --- | --- | --- | --- |
| **Serveur local** | Lancer `grammalecte-server.py` vous-même | Reste sur votre machine si l'adresse est la sienne | Non |
| **Serveur distant** | L'adresse d'un serveur Grammalecte de confiance | Envoyé à ce serveur | Oui |
| **Moteur intégré** | Un clic dans les paramètres | Reste sur votre appareil | Oui |

Le détail de chaque moteur, les commandes et les réglages sont dans
[docs/utilisation.md](docs/utilisation.md).

## Dictionnaire personnel

Les mots que vous acceptez sont enregistrés dans `dictionnaire.json`, dans le dossier du plugin.
Sur ordinateur, vous pouvez aussi le partager avec le correcteur d'Obsidian (désactivé par
défaut). Le détail est dans [docs/utilisation.md](docs/utilisation.md#dictionnaire-personnel).

Avec le moteur intégré, un mot peut recevoir un type (nom, adjectif, adverbe, prénom, lieu, verbe) pour
que Grammalecte fasse les accords. Réinstallez le moteur s'il date d'une version précédente.

## Réseau et confidentialité

Aucun texte de note n'est envoyé tant que vous ne lancez pas une vérification (le bouton Test et les
suggestions envoient une phrase d'essai ou un mot seul) : la vérification pendant la
frappe est désactivée par défaut. Les serveurs doivent utiliser `https://`, sauf sur cette
machine (`localhost`, `127.0.0.0/8`, `[::1]`). Le HTTP en clair vers un autre hôte est refusé
tant que vous ne l'autorisez pas dans les paramètres.

Le plugin n'a ni télémétrie, ni statistiques, ni compte, ni publicité. Le détail de chaque
moteur est dans [docs/utilisation.md](docs/utilisation.md#réseau-et-confidentialité).

## Documentation

- [Utilisation](docs/utilisation.md) : moteurs, commandes, réglages, couleurs des soulignements.
- [Architecture](docs/architecture.md) : fonctionnement interne, moteur intégré, masquage du Markdown.
- [Développement](docs/developpement.md) : outils, tests, conventions.
- [Publication](docs/publication.md) : versions SemVer et workflows de release.

## Crédits

Ce plugin est parti d'un fork de
[grammalecte-obsidian](https://github.com/mpeterschmitt/grammalecte-obsidian), écrit par
unurled, qui a conçu le plugin d'origine et ses trois moteurs. Merci pour ce point de départ.

Le projet a divergé depuis. Il n'est plus tenu en phase avec l'original : il a son propre
identifiant de plugin, son nom, sa numérotation de versions et son processus de publication,
et il porte ses propres correctifs. Signalez les problèmes ici, pas à l'auteur d'origine. Il
est maintenu de façon indépendante et n'est ni affilié à unurled, ni approuvé par lui.

L'original est publié sous licence MIT. Sa mention de copyright est conservée dans
[LICENSE](LICENSE), à côté de celle de ce projet.

Grammalecte est écrit par Olivier R. et publié sous GPL v3. Ce plugin ne fait que le piloter :
le moteur est téléchargé depuis les versions officielles et n'est pas redistribué ici.

## Licence

MIT, voir [LICENSE](LICENSE). En bref : faites-en ce que vous voulez, sans aucune garantie.
L'auteur n'est pas responsable des dommages, pertes de données ou autres problèmes liés à
son utilisation.
