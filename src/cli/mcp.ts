import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname } from 'node:path';
import { createInterface } from 'node:readline';
import { Coffre, leve, pose } from '../core/index.ts';
import { analyser } from './analyse.ts';
import { lireJamais } from './jamais-fichier.ts';
import { resoudreChemin, resoudreDestination } from './chemins.ts';
import { cheminCoffre, lireCoffre, modifierCoffre } from './coffre-fichier.ts';
import { modeleActif } from './config.ts';
import { DOCUMENTS, extraireDocument } from './extraire.ts';
import { extraire } from './lecture.ts';
import { appartientAAliasqc } from './protection.ts';
import { valider, type Schema } from './schema.ts';
import { avecAnnulation, etape, verifier, type Suivi } from './suivi.ts';
import { interrogerTableau } from './tableau.ts';
import { estAutorise, lignesControle, messageRefus, noterRapport } from './verrou.ts';
import type { Controle } from '../core/index.ts';
import { normaliser } from '../core/index.ts';

const INSTRUCTIONS = `aliasqc protège les renseignements personnels et confidentiels (noms de personnes et d'entreprises, matricules, NAS, RAMQ, courriels, téléphones, codes postaux, cartes de crédit).
- Pour lire un document de client ou d'entreprise (PDF, Word, Excel, CSV, texte), utilise toujours l'outil « lire » d’aliasqc plutôt que Read ou une commande shell.
- Gros fichier : utilise les options feuille, pages, ligne_debut et ligne_fin de « lire » ; la réponse indique la suite si elle est coupée. Option coordonnees pour citer une cellule Excel.
- Pour des totaux, des comptes ou des filtres sur un tableau, utilise l'outil « tableau » plutôt que de tout lire.
- Pour produire des versions sans renseignements personnels de documents (par exemple pour les garder dans un dépôt git à la place des originaux), utilise l'outil « copier » : Excel et CSV gardent leur format (feuilles, formules, mise en forme), PDF et Word deviennent des .md masqués. Ne réécris pas les fichiers toi-même.
- Si « lire » échoue sur un PDF scanné, ne le lis pas autrement (pas de Read, pas d'image) : explique-le à l'utilisateur.
- Le texte reçu contient des jetons comme [PERSONNE_1], [ORGANISATION_2] ou [NAS_1] à la place des vraies valeurs. Garde-les exactement tels quels, ne les invente pas, ne les modifie pas.
- [NOM_PERSONNE_1] est le nom de famille seul de [PERSONNE_1], et [PRENOM_PERSONNE_1] son prénom seul : c'est la même personne. Deux jetons [PERSONNE_n] différents peuvent quand même désigner la même personne (nom écrit seul, ou dans un autre document).
- [SUSPECT_n] : un renseignement probable que le contrôle d’aliasqc a masqué en plus ; c'est un jeton comme les autres.
- Si « lire », « tableau » ou « copier » refuse un fichier pour masquage insuffisant, ne le lis jamais autrement (ni Read, ni shell, ni autre outil) : montre le motif à l'utilisateur ; lui seul peut le débloquer, dans un terminal.
- Pour produire un fichier à partir de ces données, utilise l'outil « ecrire » d’aliasqc : il remet les vraies valeurs sur le poste de l'utilisateur, sans que tu les voies.
- Ne cherche jamais à lire le coffre d’aliasqc ni le dossier ~/.aliasqc, et ne lance pas « aliasqc leve » : ils contiennent ou affichent les vraies valeurs.`;

/**
 * Annotations MCP : indices pour le client (Claude Code), qui s'en sert pour décider quoi faire confirmer.
 * « lire » et « tableau » ne modifient aucun fichier de l'utilisateur ; ils complètent seulement le coffre
 * interne d’aliasqc (attribution des jetons), ce qui ne change rien à ce que l'utilisateur voit.
 */
const LECTURE = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };
/** Écrit des fichiers, et peut en remplacer un qui existe déjà (même chemin). */
const ECRITURE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

/** Un outil MCP d’aliasqc, tel qu'annoncé par tools/list. */
interface Outil {
  name: string;
  title: string;
  annotations: Record<string, unknown>;
  description: string;
  inputSchema: Schema & { properties: Record<string, Schema> };
}

export const OUTILS: Outil[] = [
  {
    name: 'lire',
    title: 'Lire un document (masqué)',
    annotations: { title: 'Lire un document (masqué)', ...LECTURE },
    description:
      "Lit un fichier (PDF, y compris scanné grâce à l'OCR local ; Word .docx .docm ; Excel .xlsx .xlsm ; CSV ; texte) et renvoie son contenu avec les renseignements personnels et confidentiels remplacés par des jetons comme [PERSONNE_1]. Les gros fichiers se lisent par morceaux.",
    inputSchema: {
      type: 'object',
      properties: {
        chemin: { type: 'string', description: 'Chemin du fichier, absolu de préférence.' },
        feuille: { type: 'string', description: "Excel : nom d'une seule feuille à lire (tel qu'affiché)." },
        ligne_debut: { type: 'integer', minimum: 1, description: 'Première ligne à lire (1 = début).' },
        ligne_fin: { type: 'integer', minimum: 1, description: 'Dernière ligne à lire (incluse).' },
        pages: {
          type: ['string', 'integer'],
          description: 'PDF : pages à lire, par exemple « 5 », « 10-20 » ou « 1,3,7-9 ».',
        },
        coordonnees: {
          type: 'boolean',
          description:
            'Excel : numéro de ligne Excel devant chaque ligne et lettre de chaque colonne (pour citer une cellule, ex. G12).',
        },
        inclure_vides: {
          type: 'boolean',
          description: 'Excel : montrer aussi les lignes vides ou à zéro (omises par défaut).',
        },
      },
      required: ['chemin'],
      additionalProperties: false,
    },
  },
  {
    name: 'tableau',
    title: 'Calculer sur un tableau (masqué)',
    annotations: { title: 'Calculer sur un tableau (masqué)', ...LECTURE },
    description:
      'Calcule sur un tableau (Excel, CSV) sans tout lire : filtres, totaux, comptes, moyennes, regroupements. Le calcul se fait sur le poste avec les vraies valeurs ; tu ne reçois que le résultat, libellés masqués. Sans « calculs », renvoie les lignes filtrées. Dans une colonne de noms (jetons), on ne filtre que par jeton.',
    inputSchema: {
      type: 'object',
      properties: {
        chemin: { type: 'string' },
        feuille: { type: 'string', description: 'Excel : nom de la feuille (obligatoire s’il y en a plusieurs).' },
        filtres: {
          type: 'array',
          description: 'Toutes les conditions doivent être vraies.',
          items: {
            type: 'object',
            properties: {
              colonne: { type: 'string', description: 'En-tête ou lettre de colonne (A, B…).' },
              op: { type: 'string', enum: ['=', '!=', 'contient', '>', '>=', '<', '<=', 'vide', 'non_vide'] },
              valeur: { type: ['string', 'number'], description: 'Valeur, ou un jeton comme [PERSONNE_12].' },
            },
            required: ['colonne', 'op'],
            additionalProperties: false,
          },
        },
        grouper_par: { type: 'array', items: { type: 'string' }, description: 'Colonnes de regroupement.' },
        calculs: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              op: { type: 'string', enum: ['somme', 'nombre', 'moyenne', 'min', 'max'] },
              colonne: { type: 'string', description: 'Sauf pour « nombre » de lignes.' },
            },
            required: ['op'],
            additionalProperties: false,
          },
        },
        colonnes: { type: 'array', items: { type: 'string' }, description: 'Sans calcul : colonnes à afficher.' },
        ligne_entete: {
          type: 'integer',
          minimum: 1,
          description: 'Ligne d’en-tête dans la feuille, si la détection se trompe.',
        },
        limite: {
          type: 'integer',
          minimum: 1,
          maximum: 500,
          description: 'Lignes ou groupes renvoyés (100 par défaut, 500 au plus).',
        },
      },
      required: ['chemin'],
      additionalProperties: false,
    },
  },
  {
    name: 'copier',
    title: 'Faire des copies masquées',
    annotations: { title: 'Faire des copies masquées', ...ECRITURE },
    description:
      "Produit des copies masquées d'un fichier ou d'un dossier, dans un autre dossier : Excel (.xlsx, .xlsm) et CSV gardent leur format (feuilles, nombres, dates, formules, mise en forme ; seules les cellules sensibles changent), PDF et Word deviennent des .md masqués, les noms de fichiers sont masqués aussi. Les originaux ne sont jamais modifiés. À utiliser pour remplacer des documents par des versions sans renseignements personnels (dépôt git, partage). Renvoie un rapport (noms masqués seulement).",
    inputSchema: {
      type: 'object',
      properties: {
        chemin: { type: 'string', description: 'Fichier ou dossier source.' },
        vers: {
          type: 'string',
          description: 'Dossier de sortie (différent du dossier source). Par défaut : <source>-masque.',
        },
        substituts: {
          type: 'boolean',
          description: 'Valeurs fictives de même format au lieu des jetons (pour tester un analyseur).',
        },
      },
      required: ['chemin'],
      additionalProperties: false,
    },
  },
  {
    name: 'ecrire',
    title: 'Écrire un fichier avec les vraies valeurs',
    annotations: { title: 'Écrire un fichier avec les vraies valeurs', ...ECRITURE },
    description:
      'Écrit un fichier texte (.txt, .md, .csv, .html, .json…) en remplaçant les jetons comme [NAS_1] par les vraies valeurs. Les vraies valeurs ne te sont jamais montrées.',
    inputSchema: {
      type: 'object',
      properties: {
        chemin: { type: 'string', description: 'Chemin du fichier à créer ou remplacer.' },
        contenu: { type: 'string', description: 'Contenu avec les jetons aliasqc.' },
      },
      required: ['chemin', 'contenu'],
      additionalProperties: false,
    },
  },
];

type Message = { jsonrpc?: string; id?: number | string | null; method?: string; params?: Record<string, unknown> };
type Resultat = { content: { type: 'text'; text: string }[]; isError?: boolean };

const texte = (t: string, isError = false): Resultat => ({
  content: [{ type: 'text', text: t }],
  ...(isError ? { isError } : {}),
});
const JETON = /\[[A-Z][A-Z0-9_]*_\d+\]/g;

export interface OptionsServeur {
  coffre?: string;
  version: string;
  /** Faux : pas de modèle (niveau 1). Par défaut : selon la configuration. */
  modele?: boolean;
}

interface Lecture {
  /** Texte d'origine normalisé (reste sur le poste ; sert aux calculs de l'outil tableau). */
  source: string;
  texte: string;
  nbEntites: number;
  pagesOcr: number[];
  rangees?: (number | undefined)[];
  avertissement?: string;
  /** Contrôle du masquage (verdict et rapport sans valeur). */
  controle?: Controle;
}

/**
 * Un même fichier relu par morceaux n'est analysé qu'une fois (modèle, OCR) : on garde le résultat
 * tant que le fichier ne change pas et que ses jetons sont encore dans le coffre.
 */
const cache = new Map<string, { cle: string; lecture: Lecture }>();

/**
 * Limites du cache (texte d'origine et texte masqué de chaque document, en mémoire seulement) : au-delà, le
 * document lu le moins récemment en sort. Le dernier lu reste toujours, même gros : on le lit par morceaux.
 */
export const LIMITES_CACHE = { documents: 32, caracteres: 40_000_000 };

const taille = (l: Lecture) => l.source.length + l.texte.length;

function mettreEnCache(chemin: string, entree: { cle: string; lecture: Lecture }): void {
  cache.delete(chemin); // remis à la fin : le plus récent
  cache.set(chemin, entree);
  let total = 0;
  for (const e of cache.values()) total += taille(e.lecture);
  for (const [autre, e] of cache) {
    if (cache.size <= LIMITES_CACHE.documents && total <= LIMITES_CACHE.caracteres) break;
    if (autre === chemin) continue;
    cache.delete(autre);
    total -= taille(e.lecture);
  }
}

/** Documents en cache, du moins récent au plus récent, et taille totale (pour les tests et le diagnostic). */
export const etatCache = () => ({
  documents: [...cache.keys()],
  caracteres: [...cache.values()].reduce((s, e) => s + taille(e.lecture), 0),
});

/**
 * Lectures en cours : deux demandes simultanées sur le même fichier partagent le même calcul. Chacune reçoit
 * la progression ; le calcul n'est arrêté que si toutes celles qui l'attendent ont été annulées.
 */
interface LectureEnCours {
  promesse: Promise<Lecture>;
  controleur: AbortController;
  abonnes: Set<NonNullable<Suivi['progres']>>;
  attentes: number;
}
const enCours = new Map<string, LectureEnCours>();

async function lireMasque(
  chemin: string,
  cheminC: string,
  options: OptionsServeur,
  suivi: Suivi = {},
): Promise<Lecture> {
  verifier(suivi);
  const infos = statSync(chemin);
  const cle = `${infos.size}:${infos.mtimeMs}`;
  const enCache = cache.get(chemin);
  if (enCache?.cle === cle) {
    const coffre = lireCoffre(cheminC) ?? new Coffre();
    if ((enCache.lecture.texte.match(JETON) ?? []).every((j) => coffre.valeur(j) !== undefined)) {
      mettreEnCache(chemin, enCache); // lu à l'instant : devient le plus récent
      return enCache.lecture;
    }
  }

  let travail = enCours.get(chemin);
  if (!travail) {
    const controleur = new AbortController();
    const abonnes = new Set<NonNullable<Suivi['progres']>>();
    const interne: Suivi = {
      signal: controleur.signal,
      progres: (message, fait, total) => abonnes.forEach((p) => p(message, fait, total)),
    };
    const promesse = (async () => {
      await etape(interne, 'Lecture du document'); // rend la main : le premier demandeur s'abonne d'abord
      const doc = await extraireDocument(chemin, interne);
      await etape(interne, 'Détection des renseignements personnels');
      const a = await analyser(doc.texte, options.modele ?? modeleActif(), interne);
      await etape(interne, 'Attribution des jetons');
      // L'extraction, l'OCR et le modèle tournent en parallèle ; seule l'attribution des jetons se fait sous le
      // verrou du coffre (partagé avec les autres processus aliasqc), sur le coffre relu du disque.
      const jamais = lireJamais();
      const r = modifierCoffre(cheminC, (coffre) =>
        pose(a.source, { coffre, supplementaires: a.supplementaires, jamais }),
      );
      const lecture: Lecture = {
        source: a.source,
        texte: r.texte,
        nbEntites: r.entites.length,
        pagesOcr: doc.pagesOcr,
        ...(doc.rangees ? { rangees: doc.rangees } : {}),
        ...(a.avertissement ? { avertissement: a.avertissement } : {}),
        ...(r.controle ? { controle: r.controle } : {}),
      };
      if (r.controle) noterRapport(chemin, r.controle, a.source.length);
      mettreEnCache(chemin, { cle, lecture });
      return lecture;
    })();
    const nouveau: LectureEnCours = { promesse, controleur, abonnes, attentes: 0 };
    travail = nouveau;
    enCours.set(chemin, nouveau);
    promesse
      .catch(() => {}) // l'erreur est rendue à ceux qui attendent ; personne n'attend : rien à signaler
      .finally(() => enCours.get(chemin) === nouveau && enCours.delete(chemin));
  }

  const t = travail;
  t.attentes++;
  if (suivi.progres) t.abonnes.add(suivi.progres);
  try {
    return await avecAnnulation(t.promesse, suivi.signal);
  } finally {
    t.attentes--;
    if (suivi.progres) t.abonnes.delete(suivi.progres);
    if (t.attentes === 0 && suivi.signal?.aborted) t.controleur.abort(); // plus personne n'attend : on arrête
  }
}

async function appelerOutil(
  nom: string,
  args: Record<string, unknown>,
  options: OptionsServeur,
  suivi: Suivi = {},
): Promise<Resultat> {
  const cheminC = cheminCoffre(options.coffre);
  const brut = typeof args['chemin'] === 'string' ? args['chemin'] : undefined;
  const chemin = brut === undefined ? undefined : nom === 'ecrire' ? resoudreDestination(brut) : resoudreChemin(brut);
  if (!chemin) return texte('Paramètre « chemin » manquant.', true);
  // Le coffre et les réglages contiennent les vraies valeurs : aucun outil ne les lit ni ne les écrit.
  if (appartientAAliasqc(chemin, [cheminC]))
    return texte('aliasqc : fichier interne d’aliasqc (coffre ou réglages), ni lu ni écrit par ces outils.', true);

  if (nom === 'lire') {
    const r = await lireMasque(chemin, cheminC, options, suivi);
    const autorise = r.controle?.verdict === 'insuffisant' && estAutorise(chemin);
    if (r.controle?.verdict === 'insuffisant' && !autorise) return texte(messageRefus(chemin, r.controle), true);
    const morceau = extraire(r.texte, {
      ...(typeof args['feuille'] === 'string' ? { feuille: args['feuille'] } : {}),
      ...(typeof args['ligne_debut'] === 'number' ? { ligneDebut: args['ligne_debut'] } : {}),
      ...(typeof args['ligne_fin'] === 'number' ? { ligneFin: args['ligne_fin'] } : {}),
      ...(typeof args['pages'] === 'string' || typeof args['pages'] === 'number'
        ? { pages: String(args['pages']) }
        : {}),
      ...(args['coordonnees'] === true ? { coordonnees: true } : {}),
      ...(args['inclure_vides'] === true ? { inclureVides: true } : {}),
      ...(r.rangees ? { rangees: r.rangees } : {}),
    });
    if (morceau.erreur) return texte(`aliasqc : ${morceau.erreur}`, true);
    const entete = [
      r.nbEntites > 0
        ? `[aliasqc] ${r.nbEntites} renseignement(s) remplacé(s) par des jetons dans le document. Garde les jetons tels quels ; utilise l'outil ecrire d’aliasqc pour produire un fichier avec les vraies valeurs.`
        : '[aliasqc] Aucun renseignement personnel détecté.',
      ...(r.pagesOcr.length > 0
        ? [`[aliasqc] Page(s) ${r.pagesOcr.join(', ')} lue(s) par OCR : vérifie les chiffres, l'OCR peut se tromper.`]
        : []),
      ...(r.avertissement ? [`[aliasqc] Attention : ${r.avertissement}. Des noms peuvent rester visibles.`] : []),
      ...(r.controle ? lignesControle(r.controle, autorise) : []),
      ...morceau.notes.map((n) => `[aliasqc] ${n}`),
    ].join('\n');
    return texte(`${entete}\n\n${morceau.texte}`);
  }

  if (nom === 'tableau') {
    const r = await lireMasque(chemin, cheminC, options, suivi);
    if (r.controle?.verdict === 'insuffisant' && !estAutorise(chemin))
      return texte(messageRefus(chemin, r.controle), true);
    const liste = <T>(v: unknown) => (Array.isArray(v) ? (v as T[]) : undefined);
    const resultat = interrogerTableau(r.source, r.texte, lireCoffre(cheminC) ?? new Coffre(), {
      ...(typeof args['feuille'] === 'string' ? { feuille: args['feuille'] } : {}),
      ...(liste(args['filtres']) ? { filtres: liste(args['filtres'])! } : {}),
      ...(liste(args['grouper_par']) ? { grouperPar: liste<string>(args['grouper_par'])! } : {}),
      ...(liste(args['calculs']) ? { calculs: liste(args['calculs'])! } : {}),
      ...(liste(args['colonnes']) ? { colonnes: liste<string>(args['colonnes'])! } : {}),
      ...(typeof args['ligne_entete'] === 'number' ? { ligneEntete: args['ligne_entete'] } : {}),
      ...(typeof args['limite'] === 'number' ? { limite: args['limite'] } : {}),
    });
    return resultat.erreur ? texte(`aliasqc : ${resultat.erreur}`, true) : texte(resultat.texte);
  }

  if (nom === 'copier') {
    const { copier } = await import('./copie.ts');
    const vers =
      typeof args['vers'] === 'string' ? resoudreDestination(args['vers']) : `${chemin.replace(/[\\/]+$/, '')}-masque`;
    if (appartientAAliasqc(vers, [cheminC]))
      return texte('aliasqc : le dossier de sortie ne peut pas être dans le dossier interne d’aliasqc.', true);
    const rapports = await copier(chemin, {
      vers,
      avecCoffre: (travail) => modifierCoffre(cheminC, travail),
      substituts: args['substituts'] === true,
      modele: options.modele ?? modeleActif(),
      jamais: lireJamais(),
      suivi,
    });
    const lignes = rapports.map((r) => {
      const types = Object.entries(r.parType)
        .map(([t, n]) => `${n} ${t}`)
        .join(', ');
      const etat =
        r.statut === 'copie'
          ? `copié${types ? ` (${types})` : ' (rien à masquer)'}`
          : r.statut === 'ignore'
            ? 'ignoré'
            : 'REFUSÉ';
      return `${r.nom} : ${etat}${r.notes.length ? ` — ${r.notes.join(' ; ')}` : ''}`;
    });
    const refuses = rapports.filter((r) => r.statut === 'refuse').length;
    return texte(
      `[aliasqc] Copies masquées dans ${vers}\n${lignes.join('\n')}\n\n` +
        `${rapports.filter((r) => r.statut === 'copie').length} copié(s), ${rapports.filter((r) => r.statut === 'ignore').length} ignoré(s), ${refuses} refusé(s). ` +
        "Les originaux n'ont pas été modifiés. Rappelle à l'utilisateur de relire les copies avant de les commiter, et que les originaux déjà commités restent dans l'historique git.",
      refuses > 0 && refuses === rapports.length,
    );
  }

  if (nom === 'ecrire') {
    if (typeof args['contenu'] !== 'string') return texte('Paramètre « contenu » manquant.', true);
    if (DOCUMENTS.has(extname(chemin).toLowerCase())) {
      return texte(
        'ecrire produit des fichiers texte seulement (.txt, .md, .csv, .html, .json…), pas de PDF, Word ou Excel.',
        true,
      );
    }
    const coffre = lireCoffre(cheminC) ?? new Coffre();
    const jetons = args['contenu'].match(JETON) ?? [];
    const inconnus = jetons.filter((j) => coffre.valeur(j) === undefined).length;
    mkdirSync(dirname(chemin), { recursive: true });
    writeFileSync(chemin, leve(args['contenu'], coffre));
    const suite = inconnus > 0 ? ` ${inconnus} jeton(s) inconnu(s) laissé(s) tels quels.` : '';
    return texte(
      `Fichier écrit : ${chemin} (${jetons.length - inconnus} jeton(s) remplacé(s) par les vraies valeurs).${suite}`,
    );
  }

  return texte(`Outil inconnu : ${nom}`, true);
}

// ── Protocole ─────────────────────────────────────────────────────────────────
//
// aliasqc parle les deux époques de MCP (serveur « dual-era » au sens de la spécification) :
// - moderne (2026-07-28 et après) : sans état, chaque requête porte sa version et les capacités du client
//   dans _meta ; server/discover annonce les versions prises en charge ;
// - ancienne (2025-11-25 et avant) : poignée de main initialize, puis requêtes sans _meta.

/** Versions modernes : version et capacités dans le _meta de chaque requête. */
export const VERSIONS_MODERNES = ['2026-07-28'];
/** Versions anciennes, négociées par initialize (la plus récente d'abord). */
export const VERSIONS_ANCIENNES = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const VERSIONS = [...VERSIONS_MODERNES, ...VERSIONS_ANCIENNES];

const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CAPACITES = 'io.modelcontextprotocol/clientCapabilities';
const META_SERVEUR = 'io.modelcontextprotocol/serverInfo';
/** Erreur MCP « UnsupportedProtocolVersion ». */
const VERSION_NON_PRISE_EN_CHARGE = -32022;
/** La liste des outils ne change jamais pendant la vie du processus : le client peut la garder une heure. */
const CACHE_LISTE = { ttlMs: 3_600_000, cacheScope: 'public' };

const estObjet = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Appels d'outils en cours, par identifiant de requête : notifications/cancelled les arrête. */
const appelsEnCours = new Map<string, AbortController>();
const cleRequete = (id: string | number) => `${typeof id}:${id}`;

/**
 * Traite un message JSON-RPC du protocole MCP. Renvoie la réponse, ou undefined pour une notification ou une
 * requête annulée (aucun message n'est envoyé pour elle). `envoyer` : notifications de progression.
 */
export async function traiterMessage(
  msg: Message,
  options: OptionsServeur,
  envoyer: (notification: object) => void = () => {},
): Promise<object | undefined> {
  if (msg.id === undefined || msg.id === null) {
    // Notification. Annulation : le travail s'arrête à la prochaine étape (page d'OCR, bloc du modèle, fichier).
    const id = msg.params?.['requestId'];
    if (msg.method === 'notifications/cancelled' && (typeof id === 'string' || typeof id === 'number')) {
      appelsEnCours.get(cleRequete(id))?.abort();
    }
    return undefined;
  }
  const identite = { name: 'aliasqc', version: options.version };
  const meta = estObjet(msg.params?.['_meta']) ? msg.params['_meta'] : undefined;
  const version = meta?.[META_VERSION];
  const moderne = version !== undefined;

  const echouer = (code: number, message: string, data?: unknown) => ({
    jsonrpc: '2.0',
    id: msg.id,
    error: { code, message, ...(data === undefined ? {} : { data }) },
  });
  // Réponse moderne : resultType obligatoire, identité du serveur dans _meta. Une réponse ancienne reste telle quelle.
  const repondre = (result: Record<string, unknown>) => ({
    jsonrpc: '2.0',
    id: msg.id,
    result: moderne ? { resultType: 'complete', ...result, _meta: { [META_SERVEUR]: identite } } : result,
  });

  if (moderne) {
    if (typeof version !== 'string' || !VERSIONS.includes(version)) {
      return echouer(VERSION_NON_PRISE_EN_CHARGE, 'Unsupported protocol version', {
        supported: VERSIONS,
        requested: version,
      });
    }
    if (!estObjet(meta?.[META_CAPACITES])) {
      return echouer(
        -32602,
        `Requête mal formée : _meta["${META_CAPACITES}"] manque (obligatoire avec la version ${version}).`,
      );
    }
  }

  switch (msg.method) {
    case 'server/discover':
      return {
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          resultType: 'complete',
          supportedVersions: VERSIONS,
          capabilities: { tools: {} },
          instructions: INSTRUCTIONS,
          ...CACHE_LISTE,
          _meta: { [META_SERVEUR]: identite },
        },
      };
    case 'initialize': {
      // Époque ancienne : on renvoie la version demandée si on la connaît, sinon la plus récente qu'on connaisse.
      const demandee = msg.params?.['protocolVersion'];
      const choisie =
        typeof demandee === 'string' && VERSIONS_ANCIENNES.includes(demandee) ? demandee : VERSIONS_ANCIENNES[0]!;
      return repondre({
        protocolVersion: choisie,
        capabilities: { tools: {} },
        serverInfo: identite,
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return repondre({});
    case 'tools/list':
      return repondre({ tools: OUTILS, ...(moderne ? CACHE_LISTE : {}) });
    case 'tools/call': {
      const nom = msg.params?.['name'];
      const args = msg.params?.['arguments'] ?? {};
      // Erreurs de protocole : requête mal formée, outil inconnu.
      if (typeof nom !== 'string' || !estObjet(args)) {
        return echouer(-32602, 'Requête tools/call mal formée : « name » (texte) et « arguments » (objet) attendus.');
      }
      const outil = OUTILS.find((o) => o.name === nom);
      if (!outil) return echouer(-32602, `Outil inconnu : ${nom}`);
      // Erreur d'outil (que Claude voit et peut corriger) : paramètres qui ne respectent pas le schéma.
      const erreurs = valider(outil.inputSchema, args);
      if (erreurs.length > 0) {
        const acceptes = Object.keys(outil.inputSchema.properties).join(', ');
        return repondre(
          texte(
            `aliasqc : paramètres invalides pour « ${nom} » : ${erreurs.join(' ; ')}. Paramètres acceptés : ${acceptes}.`,
            true,
          ),
        );
      }
      const controleur = new AbortController();
      const cle = cleRequete(msg.id);
      appelsEnCours.set(cle, controleur);
      // Progression, si le client l'a demandée : une valeur qui augmente à chaque étape, et un message lisible.
      const jeton = meta?.['progressToken'];
      let etape = 0;
      let fini = false;
      const progres =
        typeof jeton === 'string' || typeof jeton === 'number'
          ? (message: string, fait?: number, total?: number) => {
              if (fini || controleur.signal.aborted) return;
              const detail = fait !== undefined && total !== undefined ? ` (${fait}/${total})` : '';
              envoyer({
                jsonrpc: '2.0',
                method: 'notifications/progress',
                params: { progressToken: jeton, progress: ++etape, message: `${message}${detail}` },
              });
            }
          : undefined;
      try {
        const resultat = await appelerOutil(nom, args, options, {
          signal: controleur.signal,
          ...(progres ? { progres } : {}),
        });
        return controleur.signal.aborted ? undefined : repondre(resultat);
      } catch (err) {
        if (controleur.signal.aborted) return undefined; // annulée : plus aucun message pour cette requête
        return repondre(texte(`aliasqc : ${err instanceof Error ? err.message : String(err)}`, true));
      } finally {
        fini = true;
        appelsEnCours.delete(cle);
      }
    }
    default:
      return echouer(-32601, `Méthode inconnue : ${msg.method}`);
  }
}

/** Après la fermeture de l'entrée, délai laissé aux demandes en cours avant de les annuler. */
const DELAI_FERMETURE = 5000;

/** Serveur MCP sur l'entrée et la sortie standard (un message JSON par ligne). */
export function lancerServeurMcp(options: OptionsServeur): Promise<void> {
  // La sortie standard appartient au protocole : tout message de bibliothèque va sur la sortie d'erreur.
  console.log = console.error;
  console.info = console.error;
  const lignes = createInterface({ input: process.stdin });
  // Un message JSON par ligne, sans saut de ligne à l'intérieur (JSON.stringify n'en met pas).
  const ecrire = (message: object) => process.stdout.write(JSON.stringify(message) + '\n');
  // Chaque demande est traitée dès son arrivée : quatre lectures lancées ensemble avancent ensemble.
  const enVol = new Set<Promise<void>>();
  lignes.on('line', (ligne) => {
    if (ligne.trim() === '') return;
    const tache = (async () => {
      let msg: Message;
      try {
        msg = JSON.parse(ligne) as Message;
      } catch {
        ecrire({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON illisible' } });
        return;
      }
      const reponse = await traiterMessage(msg, options, ecrire);
      if (reponse) ecrire(reponse);
    })();
    enVol.add(tache);
    void tache.finally(() => enVol.delete(tache));
  });
  // Entrée fermée : le client s'en va. Les demandes en cours ont quelques secondes pour finir (un script qui envoie
  // ses requêtes puis ferme l'entrée attend ses réponses) ; ensuite on annule le reste (OCR, modèle, copie).
  return new Promise((fin) =>
    lignes.on('close', () => {
      setTimeout(() => appelsEnCours.forEach((controleur) => controleur.abort()), DELAI_FERMETURE).unref();
      void Promise.allSettled([...enVol]).then(() => fin());
    }),
  );
}
