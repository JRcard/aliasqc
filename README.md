# aliasqc

**L'IA voit le texte, pas les personnes.**

`aliasqc` remplace les renseignements personnels par des jetons avant d'envoyer un texte à une IA, puis remet les vraies valeurs dans la réponse. La correspondance reste sur votre poste.

> aliasqc est dérivé de [voile](https://git.hyko.cx/hykocx/voile), de hykocx (licence MIT), à partir de son commit `8413191`. Ce qui a changé depuis : [CHANGELOG.md](CHANGELOG.md).

```
Son NAS est le 046 454 286, courriel julie@exemple.ca.
        ↓ aliasqc pose
Son NAS est le [NAS_1], courriel [COURRIEL_1].
        ↓ (l'IA travaille)
        ↓ aliasqc leve
Son NAS est le 046 454 286, courriel julie@exemple.ca.
```

Pensé pour le Québec : noms de personnes et d'entreprises, adresses, matricules, NAS, carte RAMQ, codes postaux canadiens, textes en français. Fonctionne sous Linux, Windows et macOS, sur un poste ordinaire (pas de carte graphique). Le moteur n'a aucune dépendance ; la lecture des documents utilise `unpdf`, `mammoth` et `read-excel-file`, et la détection des noms par modèle `@huggingface/transformers`.

## Installation

Il faut Git et Node.js 22.18 ou plus récent. aliasqc s'installe sur votre poste à partir de ce dépôt.

Avec Claude Code : clonez le dépôt, ouvrez le dossier dans Claude Code et demandez « installe aliasqc ». Claude suit les étapes ci-dessous.

À la main :

```
git clone <adresse de ce dépôt>
cd aliasqc
npm install
npm run build
npm install -g .
```

La commande `aliasqc` est maintenant disponible partout. Elle pointe vers ce dossier : gardez-le à sa place.

Pour que Claude Code lise vos documents à travers aliasqc, lancez ensuite cette commande, puis redémarrez Claude Code (voir [Avec Claude Code](#avec-claude-code)) :

```
aliasqc installer
```

Mettre à jour :

```
aliasqc mettre-a-jour
```

La commande fait `git pull`, `npm install` et `npm run build` dans le dossier d'aliasqc (elle refuse si ce dossier a des modifications non commitées), puis demande de redémarrer Claude Code. Vous n'avez pas à y penser : quand une nouvelle version est publiée, Claude vous le dit au début d'une session (voir [Avec Claude Code](#avec-claude-code)). Une version antérieure à 0.4.0 n'a pas cette commande : faites une dernière fois `git pull`, `npm install`, `npm run build`, puis `aliasqc installer` pour ajouter l'avis.

## Utilisation

Lister ce qui serait masqué (les valeurs ne sont jamais affichées en entier) :

```
aliasqc scan courriel.txt
```

Masquer un texte avant de le coller dans une IA :

```
aliasqc pose courriel.txt > masque.txt
```

Remettre les vraies valeurs dans la réponse de l'IA :

```
aliasqc leve reponse.txt
```

Supprimer le coffre quand vous avez fini :

```
aliasqc oublie
```

Sans fichier, `aliasqc` lit l'entrée standard, ce qui permet de l'enchaîner avec d'autres commandes :

```
cat courriel.txt | aliasqc pose | aliasqc leve
```

`aliasqc scan` sort avec le code 1 s'il trouve quelque chose, ce qui permet de l'utiliser dans un script, un hook ou la CI. Ajoutez `--json` pour une sortie lisible par une machine. Chaque ligne indique aussi la source de la détection (`colonne`, `civilite`, `prenom-nom`, `modele`, `propagation`…) et si la valeur sera reconnue dans les documents suivants : c'est la façon de comprendre un faux positif sans voir la valeur. `aliasqc coffre liste` donne la même source pour chaque entrée du coffre.

## Avec Claude Code

Claude lit vos documents à travers aliasqc, sans que vous ayez rien à faire :

```
aliasqc installer
```

Redémarrez ensuite Claude Code. L'installation ajoute :

- **Un outil MCP `aliasqc`** avec quatre actions :
  - `lire` : ouvre un fichier (PDF, y compris scanné, Word `.docx` `.docm`, Excel `.xlsx` `.xlsm`, CSV, texte) et ne donne à Claude que la version masquée. Les gros fichiers se lisent par morceaux : options `feuille`, `pages` (PDF, « 10-20 »), `ligne_debut`, `ligne_fin`. Une réponse trop longue est coupée avec l'indication de la suite. Les lignes Excel vides ou à zéro sont omises (option `inclure_vides`), et l'option `coordonnees` affiche le numéro de ligne Excel et la lettre des colonnes, pour citer une cellule. La détection se fait toujours sur le document entier : les jetons restent les mêmes d'un morceau à l'autre ;
  - `tableau` : calcule sur un tableau sans le lire en entier (filtres, sommes, comptes, moyennes, min, max, regroupements). Le calcul se fait sur votre poste avec les vraies valeurs ; Claude ne reçoit que le résultat, libellés masqués. Dans une colonne de noms, on ne filtre que par jeton (`= [PERSONNE_12]`) : impossible de deviner un nom en essayant des filtres ;
  - `copier` : produit des copies masquées d'un fichier ou d'un dossier (voir [Copies masquées](#copies-masquées-pour-un-dépôt-git)) ;
  - `ecrire` : écrit un fichier texte en remettant les vraies valeurs sur votre poste. Claude ne les voit jamais.
- **La permission** d'utiliser `lire` sans confirmation (la version masquée ne montre rien de sensible). `ecrire` demande toujours votre accord.
- **L'avis de nouvelle version** : un hook `SessionStart` (`aliasqc verifier-mise-a-jour`) fait un `git fetch` dans le dossier d'aliasqc au plus une fois par jour et compare la version publiée sur GitHub à la vôtre. Si elle est plus récente, un message s'affiche au début de la session et Claude vous le signale. Il ne modifie jamais rien, se tait hors ligne et ne bloque jamais Claude Code. Pour ne pas l'avoir : `aliasqc installer --sans-verification`.
- **Des règles de refus** que Claude Code applique lui-même : `Read(~/.aliasqc/**)`, `Edit(~/.aliasqc/**)`, `Bash(aliasqc leve)` et `Bash(aliasqc autoriser)`. Claude ne peut ni lire le coffre avec ses outils de fichiers, ni lancer `aliasqc leve`, qui affiche les vraies valeurs, ni passer outre au [contrôle du masquage](#le-contrôle-du-masquage). Les outils d'aliasqc refusent aussi de lire ou d'écrire le coffre et le dossier `~/.aliasqc`.

Claude passe par `aliasqc` parce que l'outil le lui demande, mais rien ne l'y oblige. Pour l'y obliger, ajoutez `--avec-hook` :

```
aliasqc installer --avec-hook
```

Le hook surveille les outils Read, Grep et Bash de Claude :

- quand Claude veut lire un PDF, un Word, un Excel ou un fichier texte qui contient des renseignements personnels, la lecture directe est refusée et Claude est redirigé vers `aliasqc`. C'est aussi le cas d'un `cat`, `head`, `grep` ou `Get-Content` sur ce fichier dans le shell ;
- tout ce qui touche au coffre ou au dossier `~/.aliasqc` est refusé, y compris une copie renommée du coffre, ainsi que `aliasqc leve` ;
- dans le code source, seuls les identifiants comptent (NAS, courriel…), pas les noms. Les fichiers de données (`.json`, `.yaml`, `.xml`, `.sql`) sont vérifiés en entier, sauf les fichiers de configuration connus (`package.json`, `tsconfig.json`, dossier `.github`…) ;
- dans les fichiers de Claude Code (`CLAUDE.md`, `CLAUDE.local.md`, le dossier `.claude/`), le hook cherche les identifiants mais pas les noms ; « Claude » dans `CLAUDE.md` ou « Claude Code » n'est jamais un nom. Il respecte aussi `~/.aliasqc/jamais.txt` : ajoutez-y votre prénom pour lire vos propres notes de travail.

Votre code et les fichiers propres se lisent normalement. Le hook peut se tromper : un nom dans un fichier de données ou un code postal dans un script suffit à le bloquer. Relancez `aliasqc installer` sans l'option pour le retirer.

Vos propres messages ne sont pas touchés. Dans le chat, Claude parle avec des jetons (`[COURRIEL_1]`) ; les fichiers qu'il produit avec `ecrire` contiennent les vraies valeurs.

Le serveur MCP comprend les deux époques du protocole : la version 2026-07-28, sans état (version et capacités du client dans chaque requête, `server/discover`), et les versions 2024-11-05 à 2025-11-25, qui commencent par `initialize`. Quand le client le demande, il envoie l'avancement des longs travaux (OCR page par page, copie fichier par fichier), et il s'arrête à l'étape suivante si la demande est annulée. Un paramètre mal nommé ou d'un mauvais type est refusé avec un message qui permet à Claude de corriger son appel (« vouliez-vous dire « ligne_debut » ? »). Les documents lus restent en mémoire pour être relus par morceaux, au plus 32 à la fois.

Le serveur MCP est enregistré avec `claude mcp add --scope user`. La permission, les règles de refus, l'avis de nouvelle version (et le hook de lecture, s'il est demandé) vont dans `~/.claude/settings.json`, à côté de vos réglages existants (une copie est gardée dans `settings.json.aliasqc.bak`).

**voile déjà installé ?** aliasqc en est dérivé : garder les deux donnerait deux coffres, et des jetons différents pour la même personne. Remplacez-le :

```
aliasqc installer --remplacer-voile
```

Son serveur MCP, sa permission, ses règles de refus et son hook sont retirés (le hook d'aliasqc prend sa place s'il y en avait un), et `~/.voile` devient `~/.aliasqc` : le coffre, la liste « jamais » et le modèle sont repris tels quels. Ce qui existe déjà des deux côtés, comme deux coffres, n'est jamais fusionné : celui de voile reste dans `~/.voile`. Sans l'option, `aliasqc installer` signale seulement voile. La commande `voile` elle-même reste installée : `npm uninstall -g @hykocx/voile` la retire.

Pour tout retirer :

```
aliasqc desinstaller
```

Options : `--reglages chemin` pour un autre `settings.json`, `--commande "…"` si `aliasqc` n'est pas dans le `PATH`, `--sans-mcp` pour ne pas toucher au serveur MCP.

Limites : un script (Python, Node…) qui ouvre lui-même un fichier n'est pas surveillé, et une commande peut toujours être tournée de façon à échapper au hook. aliasqc protège contre les fuites accidentelles, pas contre un document piégé qui donnerait des instructions à Claude. Pour les dossiers sensibles, ajoutez des règles `deny` dans les permissions de Claude Code, ou activez son bac à sable (sandbox).

## Copies masquées (pour un dépôt git)

Pour garder une trace des documents source d'un développement sans garder les originaux :

```
aliasqc copie documents/ --vers documents-masques/ --coffre ~/.aliasqc/projets/mon-projet.json
```

- **Excel (.xlsx, .xlsm) et CSV gardent leur format** : seules les cellules sensibles changent. Feuilles, nombres, dates, formules, mise en forme et cellules fusionnées restent intacts. Les autres endroits où un classeur cache des valeurs sont nettoyés aussi : textes partagés, commentaires et leur auteur, caches de tableaux croisés, auteur du fichier.
- **PDF et Word deviennent des `.md` masqués** (OCR compris pour un scan). Les images et les autres fichiers binaires ne sont pas copiés.
- **Les noms de fichiers et de dossiers sont masqués** aussi : `Paie Julie Tremblay.xlsx` devient `Paie [PERSONNE_1].xlsx`.
- **Filet de sécurité** : après le nettoyage, aliasqc cherche chaque valeur remplacée dans toutes les parties du fichier produit. S'il en reste une, la copie de ce fichier est refusée.
- Les originaux ne sont jamais modifiés, et le dossier de sortie ne peut pas être le dossier source. Un CSV en Windows-1252 (export d'Excel sous Windows) est lu correctement et copié en UTF-8.
- `--substituts` remplace les jetons par des valeurs fictives de même format, utiles pour tester un analyseur : un nom fictif, un NAS fictif valide (commence par 0, jamais attribué), un matricule de même forme (`XQZ001`), un téléphone en 555-01xx, `H0H 0H0`, `personne3@exemple.com`.

Précautions : une copie masquée reste un renseignement personnel au sens de la Loi 25 tant qu'on peut la relier aux personnes (avec le coffre, ou par recoupement). Gardez le dépôt privé et **le coffre hors du dépôt**. Relisez les copies avant de commiter : un nom raté par la détection resterait dans l'historique git.

## Le coffre

Le coffre contient la table jeton ↔ vraie valeur. **Il contient donc les vraies données** : ne le partagez pas et ne le versionnez pas.

Emplacement par défaut :

```
~/.aliasqc/coffre.json
```

Changez-le avec `--coffre chemin` ou la variable `ALIASQC_COFFRE`. Plusieurs `aliasqc pose` de suite complètent le même coffre : une même valeur garde le même jeton d'un message à l'autre.

Le coffre se partage sans risque entre plusieurs processus (deux sessions Claude Code, ou la commande pendant que le serveur MCP tourne) : chaque attribution de jetons relit le coffre sous un verrou (`coffre.json.verrou`), et l'écriture est atomique (fichier temporaire, puis renommage). Un plantage ne laisse donc jamais un coffre à moitié écrit, et un jeton retiré n'est jamais redonné à une autre valeur. Si une commande aliasqc a été tuée et qu'un verrou reste, il est ignoré au bout d'une minute (ou dès que son processus n'existe plus).

Seules les valeurs **fiables** sont reconnues dans les documents suivants : un nom de deux mots ou plus, un nom après une civilité ou dans une colonne Nom ou Employé, une entreprise, un matricule. Un mot isolé (un prénom seul, un mot douteux du modèle) n'est masqué qu'à l'endroit où il a été trouvé : une erreur ne se répète pas dans tous les fichiers.

Voir le coffre (aperçus seulement, jamais les vraies valeurs) :

```
aliasqc coffre liste
```

Retirer une entrée mal détectée, et ne plus jamais la masquer :

```
aliasqc coffre retirer "Date" --jamais
```

Les mots à ne jamais masquer comme nom ou entreprise sont dans `~/.aliasqc/jamais.txt`, un par ligne, en plus de la liste intégrée : en-têtes de colonnes, termes de paie et de dépenses, métiers de la construction (français et anglais), les 1 330 municipalités, MRC et régions du Québec. Une ligne avec des espaces ou des virgules est une expression laissée telle quelle partout, par exemple le nom et l'adresse de votre propre entreprise :

```
Vexo-T inc., 3100, boul. R.L Bédard
```

## Ce qui est détecté

| Type | Exemples | Validation |
|---|---|---|
| `NAS` | `046 454 286`, `046-454-286` | Somme de Luhn |
| `RAMQ` | `TREM 8562 1512` | Mois (+50 pour les femmes) et jour plausibles |
| `CODE_POSTAL` | `G1R 4P5`, `g1r4p5` | Lettres permises par Postes Canada |
| `TELEPHONE` | `(418) 555-0142 poste 22`, `+1 418.555.0142` | Plan de numérotation nord-américain |
| `COURRIEL` | `julie@exemple.ca` | — |
| `CARTE_CREDIT` | `4111 1111 1111 1111` | Somme de Luhn |
| `PERSONNE` | `Julie Tremblay`, `GAGNON, Pierre`, `Mme Côté` | Voir ci-dessous |
| `ORGANISATION` | `Vexo-T inc.`, `TRANSPORT ABC`, `9123-4567 Québec inc.` | Forme juridique, mot d'entreprise en tête (Groupe, Transport, Location…), colonne Client ou Fournisseur, modèle |
| `ADRESSE` | `1250, rue des Érables, app. 3`, `12-1250 boul. Talbot`, `1234, 3e Rang`, `C.P. 1234` | Numéro civique + type de voie (rue, av., boul., chemin, rang…) ; sans type de voie, « numéro, nom » suivi d'une ville, d'une province ou d'un code postal (`4536, L-F Tremblay, Saguenay`, ville au besoin sur la ligne suivante), ou avec des initiales de voie (`4536, L-F Tremblay`) ; colonnes Adresse, Domicile, No civique. La ville reste visible |
| `MATRICULE` | `BAR017` | Colonne Matricule, Code employé, # Employé ; puis partout, et les autres codes de même forme |

Un mot-clé explicite rend la détection tolérante, utile surtout après un OCR : après « Tél », « Cell. » ou « Fax », toute suite 3-3-4 est un téléphone (même un central en 1xx, souvent un chiffre mal lu) ; après « NAS » ou « assurance sociale », neuf chiffres sont un NAS même si la somme de contrôle échoue. Dans les pages lues par OCR, le modèle ne masque pas un mot isolé, ni un groupe de mots qui ressemble, à une lettre près, à un métier ou à un mot courant (« Pipefiter Foreman »). Une entreprise ou un nom déjà connu, mal lu à une lettre près par mot (« Groune Vexo-T » pour « Groupe Vexo-T »), reçoit le même jeton.

Les nombres ne sont jamais coupés : un nom ou une entreprise ne commence ni ne finit par un nombre, rien n'est masqué juste après une décimale (`55.4111111111111111` reste un taux), et dix chiffres collés (`4185551234`) ne sont un téléphone qu'avec un indice (« tél. », « cellulaire », colonne Téléphone). Une colonne d'identifiants (« # Fact », « No commande ») ne contient ni téléphone, ni carte, ni NAS ; neuf chiffres ou un code de la forme des matricules ne sont pas masqués après un libellé technique (« Cédule/ Classe/ Épaisseur : », « Facture »).

Ce qui n'est jamais un nom : les mots juste avant une distance (« TR - RIO TINTO 491 KM ») sont un lieu, laissé en clair en entier, et restent en clair ailleurs dans la même colonne (« ENTRE LEVIS ET … »), sauf s'ils appartiennent à une personne sûre (colonne de noms, civilité) ; dans une ligne d'article (quantité et unité « 2.00 UN », pouces « 1 1/2" », libellé bilingue « VERIN PLAT / FLAT BODY JACK » en majuscules, « Longueur : », « Matériel : »), un nom deviné par le dictionnaire ou le modèle est ignoré. En majuscules, « prénom + mot » (« JACK PLAT ») est masqué sur place mais pas propagé, sauf la forme « NOM, Prénom ». Un texte déjà masqué (jetons, en-tête des copies) n'est jamais re-masqué.

Dans un tableau, **la ligne d'en-tête n'est jamais masquée**, et aliasqc se fie à la colonne : une colonne Nom, Employé, Matricule, Client, Fournisseur ou Adresse est masquée en entier ; dans les autres (métiers, descriptions, notes), seules les détections sûres comptent (prénom suivi d'un nom, civilité, nom déjà connu, forme juridique), jamais un mot isolé deviné. « X Inc » est toujours une entreprise, et une entreprise garde le même jeton d'une page à l'autre.

### Les noms, en deux niveaux

**Niveau 1, toujours actif, sans téléchargement :**

- un dictionnaire de 11 860 prénoms donnés au Québec depuis 1980 (« Julie Tremblay », « Marie-Ève Côté-Gagnon ») ;
- les civilités : M., Mme, Monsieur, Madame, Dr, Dre, Me ;
- les colonnes de tableaux (Excel, CSV) dont l'en-tête est Nom, Prénom, Employé, Salarié, Signataire, etc. : toutes leurs cellules (dans une colonne Client, seulement celles qui ressemblent à une personne) ;
- les courriels : `julie.levesque@…` fait masquer « Levesque » ailleurs ;
- la propagation : un nom trouvé une fois est masqué partout, y compris son nom de famille seul, sans tenir compte des accents ni des majuscules (« LEVESQUE »), et dans les documents suivants (grâce au coffre). Un prénom composé connu est aussi trouvé collé à un code (« TBLQ-L-MARC-ANDRÉ ») ; un mot seul, lui, ne mord jamais dans un nom composé (« Lac-Saint-Jean »).

**Niveau 2, le modèle CamemBERT-NER (actif par défaut) :** un modèle de reconnaissance d'entités entraîné sur le français. Il trouve les noms absents du dictionnaire (« Wojciech Kowalski », « Nkechi Okonkwo ») et ceux qui n'ont pas de contexte. Il tourne sur votre poste : 110 Mo téléchargés une seule fois dans `~/.aliasqc/modeles`, environ 400 Mo de mémoire pendant l'utilisation, une fraction de seconde par document.

```
aliasqc modele
```

Télécharge le modèle à l'avance, ainsi que l'OCR français pour les PDF scannés (environ 1 Mo dans `~/.aliasqc/ocr`). `aliasqc installer` le fait déjà. Sur un poste trop faible ou sans accès Internet, gardez le niveau 1 seulement :

```
aliasqc installer --sans-modele
```

Le réglage est retenu dans `~/.aliasqc/config.json`. Pour une seule commande : `--sans-modele`, ou la variable `ALIASQC_MODELE=0`. Si le modèle ne peut pas se charger, aliasqc continue au niveau 1 et le signale.

Les montants (heures, taux, salaires) ne sont pas masqués : sans le nom, ils ne désignent personne, et Claude en a besoin pour calculer ou vérifier.

### Une même personne, plusieurs écritures

Dans un même document, un nom ou un prénom seul est relié au nom complet qui le contient :

```
Julie Tremblay a signé. Mme Tremblay a rappelé. Julie est partie.
        ↓
[PERSONNE_1] a signé. Mme [NOM_PERSONNE_1] a rappelé. [PRENOM_PERSONNE_1] est partie.
```

L'IA voit ainsi qu'il s'agit de la même personne. Le lien ne se fait que s'il n'y a qu'un seul candidat (avec « Julie Tremblay » et « Marc Tremblay », « Tremblay » seul garde un jeton ordinaire), et jamais d'un document à l'autre. Avec `--substituts`, le nom seul devient la même partie du nom fictif.

## Le contrôle du masquage

Aucun détecteur n'est parfait. Après chaque détection, aliasqc cherche ce qui ressemble à un renseignement resté en clair, **avant** que Claude reçoive le texte (`lire`, `tableau`, `copier`, `aliasqc pose`, `aliasqc copie`).

**Suspects forts**, masqués en plus avec un jeton `[SUSPECT_n]` (remis par `ecrire` comme les autres) :

- une cellule en clair dans une colonne dont les autres cellules sont des noms masqués (au moins la moitié de 4 cellules ou plus), quel que soit son en-tête (« Partie adverse ») ;
- un organisme : « Syndicat de copropriété … », « Université … », « Ministère … », « Ville de … », « Caisse … », « Commission … », un assureur (« … Assurance ») ;
- un texte entre parenthèses juste après un nom masqué (« [PERSONNE_3] (assureur ou employeur) »).

**Signaux faibles**, laissés en clair et comptés : la ville avant un code postal, un sigle seul dans une cellule ou entre parenthèses, un nom de domaine (hors courriel), un titre professionnel près d'un nom ou d'une adresse.

**Le verdict**, annoncé à Claude en tête de la lecture :

- *suffisant* : aucun suspect fort ;
- *suspects masqués* : quelques-uns, masqués, et la lecture continue ;
- *insuffisant* : plus de 20 % des cellules d'une colonne de noms en clair (au moins 3), ou plus de 40 suspects forts dans le document. La détection a manqué quelque chose de systématique : `lire`, `tableau` et `copier` **refusent le fichier**. Claude reçoit seulement le motif, sans aucune valeur.

Vous seul pouvez passer outre, dans un terminal :

```
aliasqc autoriser chemin/du/fichier.csv
```

La commande demande de taper « oui » et refuse de tourner sans terminal (une IA qui lance des commandes n'en a pas) ; l'installation ajoute aussi la règle de refus `Bash(aliasqc autoriser)`. L'autorisation vaut tant que le fichier ne change pas, et les suspects repérés restent masqués. Un mot pris à tort pour un suspect : ajoutez-le à `~/.aliasqc/jamais.txt`.

**Les rapports.** Chaque contrôle est noté dans `~/.aliasqc/rapports.jsonl` : la date, une empreinte du chemin (jamais le chemin, qui peut nommer un client), l'extension, le verdict et le nombre de signaux par raison et par colonne. Jamais une valeur. Pour les lire, ou les donner à une IA qui améliore aliasqc :

```
aliasqc rapports [--json]
```

Le contrôle repère une partie des trous, pas tous : ce qu'aucun signal ne trahit passe encore.

## Limites

- **Une adresse sans numéro civique ni type de voie** (« au coin de la Racine et Saint-Hubert ») n'est pas reconnue ; la ville et la région restent visibles, par choix.
- **L'OCR des PDF scannés** peut se tromper sur un chiffre ou un nom mal imprimé ; un nom mal lu peut alors échapper à la détection. Les tableaux scannés gardent leurs colonnes (une série d'espaces devient une tabulation), mais un scan flou reste imparfait. Un scan illisible donne une erreur claire, jamais une page vide.
- Aucun détecteur de noms n'est parfait : un nom rare, écrit en minuscules ou sans contexte peut passer. Vérifiez avec `aliasqc scan` avant de faire confiance à aliasqc pour un nouveau type de document.
- La pseudonymisation n'est pas de l'anonymisation. Au sens de la Loi 25, un texte masqué reste un renseignement personnel : `aliasqc` réduit le risque, il ne dispense pas d'une évaluation des facteurs relatifs à la vie privée.
- Les identifiants indirects (« la directrice d'une PME de 12 employés à Baie-Comeau ») passent.
- Une même valeur écrite de deux façons (`(418) 555-0142` et `418.555.0142`) reçoit un seul jeton, et `aliasqc leve` remet la première écriture rencontrée.
- D'un document à l'autre, un nom seul n'est pas relié au nom complet : « Tremblay » arrivé seul dans un nouveau document reçoit son propre jeton.
- Une suite de 9 chiffres qui respecte la somme de Luhn est considérée comme un NAS, même si c'est un numéro de commande.

## Utiliser le moteur dans du code

Le moteur n'utilise aucune API propre à Node : il fonctionne aussi dans Next.js (y compris Edge) et dans le navigateur.

```ts
import { pose, leve } from 'aliasqc/core';

const { texte, coffre } = pose('Mon NAS : 046 454 286');
// texte === 'Mon NAS : [NAS_1]'
const reponse = await appelerIA(texte);
console.log(leve(reponse, coffre));
```

## Développement

```
npm install
npm test
npm run check
npm run build
```

Mesurer la détection sur le corpus de documents fictifs annotés (`eval/corpus`) :

```
npm run eval -- --details
```

Le rappel (renseignements cachés en entier) et la précision (détections justes) s'affichent par type, avec chaque renseignement manqué et chaque faux positif ; `-- --modele` mesure aussi le modèle des noms. Un test fait échouer la suite si l'un ou l'autre passe sous 95 %. Pour un nouveau genre de document, ajoutez-en un exemple fictif au corpus : chaque renseignement à cacher s'y écrit `{{TYPE|valeur}}`, et tout le reste doit rester en clair.

Lancer la commande depuis les sources, sans compiler :

```
node src/cli/index.ts scan fixtures/courriel-client.txt
```

## English

`aliasqc` pseudonymizes personal data (names, SIN, RAMQ, emails, phones…) locally before text is sent to an AI model, then restores the real values in the answer. It focuses on Québec and Canada (SIN, RAMQ health card, postal codes, French text) and runs on Linux, Windows and macOS; the detection engine itself has no dependencies. See the commands above: `scan`, `pose` (mask), `leve` (restore), `oublie` (delete the vault).

## Licence et sources

Code : MIT.

- Municipalités : [Répertoire des municipalités du Québec](https://www.donneesquebec.ca/), MAMH, licence CC BY 4.0 (noms de municipalités, MRC et régions seulement). Régénérer avec `node scripts/generer-municipalites.ts MUN.csv`.
- Prénoms : [Banque de prénoms](https://www.donneesquebec.ca/), Retraite Québec, licence CC BY 4.0, via Données Québec. Régénérer avec `node scripts/generer-prenoms.ts filles.csv garcons.csv`.
- Modèle : [CamemBERT-NER](https://huggingface.co/Jean-Baptiste/camembert-ner) de Jean-Baptiste Polle (MIT), version ONNX [Xenova/camembert-ner](https://huggingface.co/Xenova/camembert-ner). Il est téléchargé, pas inclus dans le paquet.
