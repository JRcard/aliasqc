# Changements

## Non publié

### Sécurité

- **Le coffre hors de portée de Claude.** L'installation ajoute des règles de refus que Claude Code applique lui-même : `Read(~/.voile/**)`, `Edit(~/.voile/**)`, `Bash(voile leve)`. Les outils MCP `lire`, `ecrire` et `copier` refusent le coffre et `~/.voile`.
- **Hook élargi** (`--avec-hook`) : il surveille Read, Grep et Bash. Il refuse tout fichier interne de voile (même une copie renommée du coffre), `voile leve`, et `cat`, `head`, `grep`… sur un fichier sensible. Les fichiers de données (`.json`, `.yaml`, `.xml`, `.sql`) sont vérifiés en entier, noms compris ; avant, un `.json` contenant « Julie Tremblay » se lisait librement.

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

- **Propagation en une seule lecture du texte**, quel que soit le nombre de noms connus. 8 000 lignes de noms : 9,1 s → 0,8 s ; coffre de 5 000 entrées : 9,8 s → 0,6 s ; suite de tests : 18 s → 6 s.

### Outils

- **`npm run eval`** : corpus de documents fictifs annotés, rappel et précision par type. Niveau 1 (dictionnaire et règles) : rappel 96,6 %, précision 98,8 %. Un test empêche de descendre sous 95 %.
- Intégration continue (GitHub Actions) sous Linux, Windows et macOS.
