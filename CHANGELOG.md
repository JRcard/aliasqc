# Changements

## 0.5.0 — 2026-12-21

### Le contrôle du masquage, plus souple

Motif : un fichier jugé « insuffisant » était refusé sans autre issue qu'une autorisation fichier par fichier, à refaire à chaque modification.

- **Mode « avertir », par défaut** (`~/.aliasqc/config.json`) : un fichier insuffisant est lu, calculé et copié quand même, ses suspects masqués, avec un avertissement que Claude doit signaler. `aliasqc controle refuser` rétablit le refus d'avant ; `aliasqc controle` affiche le mode. Revenir à « avertir » demande un terminal et « oui » ; règle de refus `Bash(aliasqc controle avertir)` et refus du hook.
- **`aliasqc autoriser <dossier>`** (en mode « refuser ») : tout ce que contient le dossier, sous-dossiers compris, même modifié ou ajouté ensuite.
- **Les autorisations ne gardent plus les chemins en clair** (un chemin peut nommer un client) : l'empreinte SHA-256 du chemin, comme les rapports. Les autorisations d'avant sont converties à la première lecture.

### La vérification des mises à jour, une fois par 24 h

- Les sessions qui suivent une vérification réussie de moins de 24 h ne font plus rien (ni `git`, ni avis) ; avant, la version était comparée et l'avis répété à chaque session.
- **Un `git fetch` raté** (hors ligne) ne compte plus comme fait : il est retenté à la session suivante, au plus une fois par heure. Avant, il fallait attendre 24 h.

### Retiré (sans effet sur le masquage)

- **Les signaux faibles du contrôle** (ville avant un code postal, sigle, nom de domaine, titre) : ils ne masquaient rien et ne changeaient pas le verdict. Les suspects (colonne de noms, organisme, entre parenthèses) restent.
- **`aliasqc installer --remplacer-voile`**, la détection de voile et la reconnaissance des copies faites par voile.
- **`--substituts`** de `aliasqc copie` et de l'outil `copier`.
- **La validation des paramètres MCP** contre le schéma des outils : les outils vérifient eux-mêmes ce qu'ils utilisent.

## 0.4.0 — 2026-12-13

### Les nouvelles versions signalées

Motif : aliasqc s'installe depuis un clone Git sur plusieurs postes. Rien ne disait à un poste qu'une version plus récente était publiée ; il fallait penser à faire `git pull` soi-même.

- **`aliasqc verifier-mise-a-jour`**, hook `SessionStart` ajouté par `aliasqc installer` (sauf `--sans-verification`) : `git fetch` au plus une fois par jour (8 s au plus, état dans `~/.aliasqc/mise-a-jour.json`), puis comparaison de la version de `package.json` sur la branche suivie avec celle du poste. Plus récente : un message à l'utilisateur et une consigne à Claude de le signaler. Ne modifie jamais le clone, muet en cas d'erreur, code 0 toujours. `aliasqc desinstaller` le retire.
- **`aliasqc mettre-a-jour`** : `git pull --ff-only`, `npm install`, `npm run build` dans le dossier d'aliasqc ; refuse si le clone a des modifications non commitées.

## 0.3.0 — 2026-12-13

### Le contrôle du masquage

Motif : sur une liste de dossiers d'un cabinet (CSV, 198 lignes), des renseignements restaient en clair : syndicats de copropriété dans la colonne des parties adverses, sigles d'organismes, assureurs et employeurs entre parenthèses, ville avant le code postal, domaine du cabinet dans les chemins. Un contrôle fait par l'IA vient trop tard : elle a déjà reçu le texte.

- **Suspects forts masqués** (`[SUSPECT_n]`) après la détection : cellule en clair dans une colonne de noms (repérée par son contenu, quel que soit l'en-tête), organisme ou assureur, texte entre parenthèses après un nom masqué.
- **Signaux faibles comptés** (laissés en clair) : ville avant un code postal, sigle, nom de domaine, titre professionnel.
- **Verdict** : suffisant, suspects masqués, ou insuffisant. Insuffisant (plus de 20 % d'une colonne de noms en clair, ou plus de 40 suspects forts) : `lire`, `tableau` et `copier` refusent le fichier, avec un motif sans valeur.
- **`aliasqc autoriser <fichier>`** : l'utilisateur seul passe outre (terminal obligatoire, confirmation, règle de refus `Bash(aliasqc autoriser)`, refus du hook) ; à refaire si le fichier change.
- **`aliasqc rapports`** : le journal des contrôles (`~/.aliasqc/rapports.jsonl`), sans valeur ni chemin.
- Les tests écrivent rapports et autorisations dans un dossier temporaire (`test/outils/isoler.ts`).

## 0.2.0 — 2026-12-12

Première version d'aliasqc, dérivé de [voile](https://git.hyko.cx/hykocx/voile) 0.1.0, de hykocx (licence MIT), à partir de son commit `8413191`.

### Nom

- **voile devient aliasqc**, partout : la commande (`aliasqc`), le paquet, le serveur MCP (`mcp__aliasqc__lire`, `tableau`, `copier`, `ecrire`), le dossier des données (`~/.aliasqc`) et les variables d'environnement (`ALIASQC_COFFRE`, `ALIASQC_JAMAIS`, `ALIASQC_MODELE`…). Les deux outils peuvent cohabiter sur un poste sans se gêner.
- **« voiler » devient « masquer »** dans les messages et la documentation : copies masquées, lecture masquée. Le dossier de sortie par défaut d'une copie : `<source>-masque`.
- Les copies faites par voile (en-tête « Copie voilée par voile ») sont toujours reconnues : leur texte n'est jamais masqué une seconde fois.

- **`aliasqc installer --remplacer-voile`** : sur un poste qui a déjà voile, retire son serveur MCP, ses permissions, ses règles de refus et son hook (remplacé par celui d'aliasqc), et reprend `~/.voile` (coffre, liste « jamais », modèle). Deux coffres ne se fusionnent jamais. Sans l'option, l'installation signale voile.

### Repris de voile

- **Le hook ne prend plus « Claude » pour une personne** (`CLAUDE.md`, `CLAUDE.local.md`, « Claude Code ») et ne cherche que les identifiants dans ces fichiers ; il respecte `~/.aliasqc/jamais.txt`. Correctif de hykocx (son commit `6c31d2d`), adapté au hook élargi.


### Sécurité

- **Le coffre hors de portée de Claude.** L'installation ajoute des règles de refus que Claude Code applique lui-même : `Read(~/.aliasqc/**)`, `Edit(~/.aliasqc/**)`, `Bash(aliasqc leve)`. Les outils MCP `lire`, `ecrire` et `copier` refusent le coffre et `~/.aliasqc`.
- **Hook élargi** (`--avec-hook`) : il surveille Read, Grep et Bash. Il refuse tout fichier interne d'aliasqc (même une copie renommée du coffre), `aliasqc leve`, et `cat`, `head`, `grep`… sur un fichier sensible. Les fichiers de données (`.json`, `.yaml`, `.xml`, `.sql`) sont vérifiés en entier, noms compris ; avant, un `.json` contenant « Julie Tremblay » se lisait librement.

### Fiabilité

- **Coffre partagé entre processus.** Chaque attribution de jetons relit le coffre sous un verrou de fichier ; avant, deux sessions Claude Code pouvaient donner le même jeton à deux personnes (démontré : 9 jetons en double sur 120 avec 4 processus).
- **Écriture atomique du coffre** (fichier temporaire, puis renommage) : un plantage ne le laisse jamais à moitié écrit.
- **Un jeton retiré n'est jamais redonné** à une autre valeur (compteurs enregistrés dans le coffre).
- **Copie Excel** : le XML n'est plus réécrit là où rien n'est remplacé ; « &#10; » ne devient plus « &amp;#10; ».

### Détection

- **Jetons liés** : dans un même document, « Tremblay » seul devient `[NOM_PERSONNE_1]` quand « Julie Tremblay » est `[PERSONNE_1]` (et `[PRENOM_PERSONNE_1]` pour « Julie »), s'il n'y a qu'un candidat.
- **En-têtes avec abréviation** : « Heures rég. » faisait passer l'en-tête pour une fin de phrase, et tout le tableau n'était plus reconnu (matricules et noms hors dictionnaire manqués).
- **Adresses** : le point de « Blvd. », « app. »… reste dans l'adresse.

### Performance

- **Propagation en une seule lecture du texte**, quel que soit le nombre de noms connus. 8 000 lignes de noms : 9,1 s → 0,8 s ; coffre de 5 000 entrées : 9,8 s → 0,6 s ; suite de tests : 18 s → 4 s.

### Serveur MCP

- **Les deux époques du protocole** : la version 2026-07-28, sans état (`server/discover`, version et capacités du client dans chaque requête, `resultType`, erreur -32022 qui liste les versions prises en charge), et les versions 2024-11-05 à 2025-11-25 par `initialize`. Avant, `initialize` renvoyait telle quelle n'importe quelle version demandée.
- **Titres et annotations des outils** : `lire` et `tableau` en lecture seule ; `copier` et `ecrire` écrivent et peuvent remplacer un fichier.
- **Progression et annulation** : avancement des longs travaux (OCR page par page, modèle, copie fichier par fichier) ; `notifications/cancelled` arrête le travail à l'étape suivante, sans réponse ensuite. Vérifié par stdio : une copie de 300 fichiers annulée s'arrête après le premier.
- **Validation des paramètres** contre le schéma de chaque outil : un paramètre inconnu, d'un mauvais type ou hors limites est refusé avec un message que Claude peut corriger ; outil inconnu ou requête mal formée : erreur de protocole -32602.
- **Cache borné** : au plus 32 documents et 40 millions de caractères en mémoire ; le moins récent sort en premier.
- **Fermeture de l'entrée** : les demandes en cours ont 5 s pour finir, puis elles sont annulées.

### Outils

- **`npm run eval`** : corpus de documents fictifs annotés, rappel et précision par type. Niveau 1 (dictionnaire et règles) : rappel 96,6 %, précision 98,8 %. Un test empêche de descendre sous 95 %.
- Intégration continue (GitHub Actions) sous Linux, Windows et macOS.
