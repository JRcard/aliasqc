import { DETECTEURS } from './detecteurs/index.ts';
import { matriculesParForme } from './matricules.ts';
import { estPrenom } from './noms/dictionnaire.ts';
import { cleJamais, estJamais, estJamaisCourant, proches, ressembleAuVocabulaire } from './noms/jamais.ts';
import { entitePersonne } from './noms/personnes.ts';
import { canoniqueOrganisation, entiteOrganisation, LEGAL } from './noms/organisations.ts';
import { canoniqueNom, plier } from './noms/pli.ts';
import { propager, type Connu } from './propagation.ts';
import {
  analyserTableaux,
  ENTETE_IDENTIFIANT,
  ENTETE_TELEPHONE,
  estColonneDeNoms,
  LIBELLE_TECHNIQUE,
  type CelluleTableau,
} from './tableaux.ts';
import type { Detecteur, Entite } from './types.ts';

export type { Connu } from './propagation.ts';

export interface OptionsDetection {
  detecteurs?: readonly Detecteur[];
  /** Entités trouvées ailleurs (par exemple par un modèle), positions dans le même texte. */
  supplementaires?: readonly Entite[];
  /** Valeurs fiables déjà connues (par exemple celles du coffre) : masquées partout où elles apparaissent. */
  connus?: Iterable<Connu | string>;
  /**
   * À ne jamais masquer, en plus de la liste intégrée. Un mot (« Boilermaker ») ne sera jamais un nom ;
   * une expression (« Vexo-T inc., 1250 boul. Talbot ») est laissée telle quelle partout où elle apparaît.
   */
  jamais?: Iterable<string>;
}

type Candidate = { e: Entite; rang: number };
type Plage = { debut: number; fin: number };

/**
 * Garde les entités qui ne se chevauchent pas : la plus longue gagne, puis la première, puis le rang.
 * Une carte des caractères déjà pris évite de comparer chaque entité à toutes les autres.
 */
function resoudre(candidates: Candidate[], longueur: number): Entite[] {
  const triees = [...candidates].sort(
    (a, b) => b.e.fin - b.e.debut - (a.e.fin - a.e.debut) || a.e.debut - b.e.debut || a.rang - b.rang,
  );
  const pris = new Uint8Array(longueur + 1);
  const gardees: Entite[] = [];
  for (const { e } of triees) {
    let libre = true;
    for (let i = e.debut; i < e.fin && libre; i++) if (pris[i]) libre = false;
    if (!libre) continue;
    pris.fill(1, e.debut, e.fin);
    gardees.push(e);
  }
  return gardees.sort((a, b) => a.debut - b.debut);
}

/** Plage (cellule, en-tête) qui contient l'entité, par recherche dichotomique dans une liste triée. */
function contenant<T extends Plage>(plages: readonly T[], e: Entite): T | undefined {
  let bas = 0;
  let haut = plages.length - 1;
  while (bas <= haut) {
    const milieu = (bas + haut) >> 1;
    const p = plages[milieu]!;
    if (p.fin <= e.debut) bas = milieu + 1;
    else if (p.debut > e.debut) haut = milieu - 1;
    else return e.fin <= p.fin ? p : undefined;
  }
  return undefined;
}

/** « julie.levesque@… » → « Julie Levesque » (seulement si une partie est un prénom connu). */
function nomDuCourriel(courriel: string): string | undefined {
  const parties = (courriel.split('@')[0] ?? '').split(/[._-]+/).filter((p) => /^\p{L}{3,}$/u.test(p));
  if (parties.length < 2 || !parties.some(estPrenom)) return undefined;
  return parties.map((p) => p[0]!.toUpperCase() + p.slice(1)).join(' ');
}

const MOT_CLE_TELEPHONE =
  /(t[ée]l[ée]?(phone)?|cell(ulaire)?|mobile|phone|fax|t[ée]l[ée]copieur|joindre|appel(er|ez)?|rappel(er|ez)?)\W{0,12}$/i;
const NOMS = new Set(['PERSONNE', 'ORGANISATION']);
const STRUCTURE = new Set(['PERSONNE', 'ORGANISATION', 'ADRESSE', 'MATRICULE']);
/** Dans une colonne qui n'est pas une colonne de noms, seules ces détections sont assez sûres. */
const SURES_EN_CELLULE = new Set(['civilite', 'prenom-nom', 'propagation', 'suffixe', 'ocr-approx']);

/**
 * Un nom ne commence ni ne finit par un nombre : « chantier 99 » → « chantier » ; « 99,95 » n'est jamais avalé.
 * Exception : une entreprise numérotée à forme juridique (« 9123-4567 Québec inc. »).
 */
function sansChiffresAuxBords(texte: string, e: Entite): Entite | undefined {
  if (!NOMS.has(e.type)) return e;
  let { debut, fin } = e;
  const nombre = /^[\d.,$%\-–]+$/;
  for (;;) {
    const m = /[  ,]+(\S+)$/u.exec(texte.slice(debut, fin));
    if (!m || !nombre.test(m[1]!)) break;
    fin -= m[0].length;
  }
  if (e.source !== 'suffixe') {
    for (;;) {
      const m = /^(\S+)[  ,]+/u.exec(texte.slice(debut, fin));
      if (!m || !nombre.test(m[1]!)) break;
      debut += m[0].length;
    }
  }
  // Jamais collé à un chiffre : « Ordre99 » ou un jeton qui s'arrêterait au milieu de « 99,95 ».
  if (/\p{N}/u.test(texte[fin - 1] ?? '') && /[\p{N}.,]/u.test(texte[fin] ?? '')) return undefined;
  if (fin <= debut || !/\p{L}{2}/u.test(texte.slice(debut, fin))) return undefined;
  if (debut === e.debut && fin === e.fin) return e;
  const valeur = texte.slice(debut, fin);
  return {
    ...e,
    debut,
    fin,
    valeur,
    canonique:
      e.type === 'ORGANISATION'
        ? canoniqueOrganisation(valeur)
        : plier(valeur)
            .toLowerCase()
            .replace(/[\s\-–]+/g, ' ')
            .trim(),
  };
}

interface Contexte {
  texte: string;
  /** Pages lues par OCR (« --- page N (OCR) --- » jusqu'à la page suivante) : texte bruité. */
  ocr: Plage[];
  cellules: CelluleTableau[];
  entetes: Plage[];
  proteges: Uint8Array;
  jamais: ReadonlySet<string>;
}

/** Carte des caractères protégés : une case à 1 par caractère couvert. */
function carte(plages: readonly Plage[], longueur: number): Uint8Array {
  const m = new Uint8Array(longueur + 1);
  for (const p of plages) m.fill(1, p.debut, p.fin);
  return m;
}

/** Le morceau de texte qui entoure l'entité : sa cellule, sinon sa ligne. */
function zone(c: Contexte, e: Entite, cellule: CelluleTableau | undefined): Plage {
  if (cellule) return cellule;
  const debut = c.texte.lastIndexOf('\n', e.debut - 1) + 1;
  const fin = c.texte.indexOf('\n', e.fin);
  return { debut, fin: fin === -1 ? c.texte.length : fin };
}

/** Texte entre le début de la zone et l'entité, sans accents, en minuscules (au plus 40 caractères). */
const avantDans = (c: Contexte, e: Entite, z: Plage) =>
  plier(c.texte.slice(Math.max(z.debut, e.debut - 40), e.debut)).toLowerCase();

/**
 * Ligne d'article de catalogue : quantité et unité (« 2.00 UN »), libellé bilingue « FR / EN » en majuscules,
 * ou libellé « Matériel : », « Longueur : »… Un mot y est un adjectif ou une marque, pas un nom.
 */
const QUANTITE_UNITE =
  /(?<![\p{L}\p{N}])\d+(?:[.,]\d+)?[ \u00A0]*(?:un|unite|unites|ea|pc|pcs|pce|pces|pi|pied|pieds|ft|lb|lbs|kg|bte|bt|rl|rlx|pqt|pkg|cs|cse|cai|gal|mm|po|lin|ens|set|pr|paire)\.?(?![\p{L}\p{N}])/iu;
const LIBELLE_ARTICLE =
  /(?:^|[^\p{L}])(?:materiel|materiaux|longueur|largeur|hauteur|diametre|grandeur|format|modele|cedule|epaisseur|couleur|marque|capacite|dimension|dimensions|type)[ \u00A0]*:/iu;
/** Pouces et fractions : « 1 1/2" », « 3/4 po ». */
const POUCES =
  /(?<![\p{L}\p{N}])\d+(?:[ \u00A0]+\d+\/\d+)?[ \u00A0]*(?:"|''|”|po\.?(?![\p{L}])|pouces?)|(?<![\p{L}\p{N}\/])\d{1,2}\/\d{1,2}(?![\p{N}\/])/iu;
function estLigneArticle(zoneTexte: string): boolean {
  if (QUANTITE_UNITE.test(zoneTexte) || POUCES.test(zoneTexte)) return true;
  const plie = plier(zoneTexte);
  if (LIBELLE_ARTICLE.test(plie)) return true;
  // « VERIN PLAT / FLAT BODY JACK » : deux libellés en majuscules séparés par une barre.
  const lettres = zoneTexte.replace(/[^\p{L}]/gu, '');
  return / \/ |\/ /.test(zoneTexte) && lettres.length >= 6 && lettres === lettres.toUpperCase();
}

/** « LA TUQUE 160 KM » : un mot suivi d'une distance est un lieu. */
const DISTANCE = /^[ \u00A0]*\d+(?:[.,]\d+)?[ \u00A0]*(?:km|kms|kilometres?|kilomètres?)(?![\p{L}])/iu;
/** Détections qui disent elles-mêmes que c'est une personne (colonne de noms, civilité). */
const SOURCES_NOMMEES = new Set(['colonne', 'civilite']);

/** Retire les faux positifs qui dépendent du contexte. */
function plausible(c: Contexte, e: Entite): boolean {
  if (c.proteges.subarray(e.debut, e.fin).includes(1)) return false;
  if (STRUCTURE.has(e.type) && contenant(c.entetes, e)) return false; // un en-tête n'est jamais masqué

  if (NOMS.has(e.type)) {
    if (e.fiable ? estJamaisCourant(e.valeur, c.jamais) : estJamais(e.valeur, c.jamais)) return false;
    // Texte d'OCR : le modèle y devine des noms dans le bruit. Pas de mot isolé, et rien qui ressemble,
    // même déformé, à un métier ou à un mot courant (« Pipefiter Foreman »).
    if (e.source === 'modele' && contenant(c.ocr, e)) {
      const mots = e.valeur.split(/[\s,]+/).filter(Boolean);
      if (mots.length < 2 || mots.some(ressembleAuVocabulaire)) return false;
    }
    const cellule = contenant(c.cellules, e);
    if (e.type === 'PERSONNE' && !SOURCES_NOMMEES.has(e.source ?? '')) {
      if (DISTANCE.test(c.texte.slice(e.fin, e.fin + 30))) return false;
      const z = zone(c, e, cellule);
      // Ligne d'article : aucun mot seul (même propagé d'un autre document), ni « prénom + mot » deviné.
      const motSeul = !/[\s,]/.test(e.valeur.trim());
      if (
        (motSeul || ['prenom', 'prenom-nom', 'modele'].includes(e.source ?? '')) &&
        estLigneArticle(c.texte.slice(z.debut, z.fin))
      )
        return false;
    }
    if (cellule && !estColonneDeNoms(cellule.entete)) {
      // Colonne de métiers, de lieux, de libellés… : on ne devine pas, on ne garde que le sûr.
      const sure = SURES_EN_CELLULE.has(e.source ?? '') || (e.source === 'modele' && e.fiable === true);
      if (!sure) return false;
    }
  }

  // Neuf chiffres qui passent Luhn, ou un code de la forme des matricules : pas après « # Fact », « Cédule : »…
  if (
    (e.type === 'NAS' && e.source !== 'mot-cle') ||
    (e.type === 'MATRICULE' && (e.source === 'forme' || e.source === 'propagation'))
  ) {
    const cellule = contenant(c.cellules, e);
    if (e.type === 'NAS' && cellule && ENTETE_IDENTIFIANT.test(cellule.entete)) return false;
    if (LIBELLE_TECHNIQUE.test(avantDans(c, e, zone(c, e, cellule)))) return false;
  }

  if (e.type === 'TELEPHONE' || e.type === 'CARTE_CREDIT') {
    const cellule = contenant(c.cellules, e);
    if (cellule && ENTETE_IDENTIFIANT.test(cellule.entete) && !ENTETE_TELEPHONE.test(cellule.entete)) return false;
    if (e.type === 'TELEPHONE' && /^\+?\d+$/.test(e.valeur)) {
      const avant = c.texte.slice(Math.max(0, e.debut - 30), e.debut);
      return MOT_CLE_TELEPHONE.test(avant) || (cellule !== undefined && ENTETE_TELEPHONE.test(cellule.entete));
    }
  }
  return true;
}

const FORME_JURIDIQUE =
  /^[  ,]*(inc|ltée|ltee|ltd|limitée|limitee|enr|s\.?e\.?n\.?c|senc|corp|corporation|cie|coop)\.?(?![\p{L}])/iu;

/**
 * Une même entreprise garde un seul jeton : « Gagnon Inc » est une entreprise même si « Gagnon » ressemble
 * à une personne ; et une valeur qui correspond à une entreprise connue est classée comme entreprise.
 */
function reclasser(texte: string, entites: Entite[], organisations: ReadonlySet<string>): Entite[] {
  return entites.map((e) => {
    if (e.type !== 'PERSONNE') return e;
    const suffixe = FORME_JURIDIQUE.exec(texte.slice(e.fin));
    if (suffixe) return entiteOrganisation(texte, e.debut, e.fin + suffixe[0].length, true, 'suffixe');
    if (organisations.has(canoniqueOrganisation(e.valeur)))
      return { ...entiteOrganisation(texte, e.debut, e.fin, true, e.source ?? 'propagation') };
    return e;
  });
}

/** Plages des pages lues par OCR, repérées par leur titre « --- page N (OCR) --- ». */
function pagesOcr(texte: string): Plage[] {
  const res: Plage[] = [];
  const titres = [...texte.matchAll(/^--- page \d+( \(OCR\))? ---$/gm)];
  titres.forEach((m, i) => {
    if (m[1]) res.push({ debut: m.index, fin: titres[i + 1]?.index ?? texte.length });
  });
  return res;
}

/** Jetons déjà posés (« [PERSONNE_2] ») et en-tête des copies (aliasqc, et voile avant lui) : un texte masqué ne l'est pas deux fois. */
const DEJA_MASQUE = /\[[A-Z][A-Z0-9_]*_\d+\]|<!-- Copie (?:masquée par aliasqc|voilée par voile)[^\n]*?-->/g;
const dejaMasque = (texte: string): Plage[] =>
  [...texte.matchAll(DEJA_MASQUE)].map((m) => ({ debut: m.index, fin: m.index + m[0].length }));

/**
 * Trajets : les mots juste avant une distance (« TR - RIO TINTO 491 KM », « SHERBROOKE KRUGER 157 KM ») sont
 * des lieux, laissés en entier en clair. Ces mêmes mots restent en clair ailleurs dans la même colonne
 * (« ENTRE LEVIS ET KRUGER »), ou, hors tableau, sur les lignes qui donnent une distance.
 */
const MOT_LIEU = "\\p{Lu}[\\p{L}'’.\\-]*";
const KM = '(?:km|KM|Km|kms|KMS|Kms|kilom[eè]tres?|KILOM[EÈ]TRES?)';
const TRAJET_RE = new RegExp(
  `(?<![\\p{L}\\p{N}'’])${MOT_LIEU}(?:[ \\u00A0]+${MOT_LIEU}){0,3}(?=[ \\u00A0]*\\d+(?:[.,]\\d+)?[ \\u00A0]*${KM}(?![\\p{L}]))`,
  'gu',
);
const UNE_DISTANCE = new RegExp(`\\d[ \\u00A0]*${KM}(?![\\p{L}])`, 'u');

function lieuxDeTrajet(texte: string, cellules: readonly CelluleTableau[], personnes: ReadonlySet<string>): Plage[] {
  const plages: Plage[] = [];
  const appris = new Map<string, Set<string>>(); // colonne (ou « » hors tableau) → mots de lieux
  for (const m of texte.matchAll(TRAJET_RE)) {
    // Une vraie personne (colonne de noms, civilité, coffre) avant une distance reste une personne.
    if (m[0].split(/[ \u00A0]+/).some((mot) => personnes.has(plier(mot).toLowerCase()))) continue;
    const p = { debut: m.index, fin: m.index + m[0].length };
    plages.push(p);
    const colonne = contenant(cellules, { debut: p.debut, fin: p.fin } as Entite)?.entete ?? '\u0000';
    const mots = appris.get(colonne) ?? new Set<string>();
    for (const mot of m[0].split(/[ \u00A0]+/)) if (mot.length >= 3) mots.add(plier(mot).toLowerCase());
    appris.set(colonne, mots);
  }
  if (appris.size === 0) return plages;

  const motsDans = (z: Plage, mots: Set<string>) => {
    for (const m of texte.slice(z.debut, z.fin).matchAll(/\p{L}[\p{L}'’.\-]*/gu)) {
      if (mots.has(plier(m[0]).toLowerCase()))
        plages.push({ debut: z.debut + m.index, fin: z.debut + m.index + m[0].length });
    }
  };
  for (const cellule of cellules) {
    const mots = appris.get(cellule.entete);
    if (mots) motsDans(cellule, mots);
  }
  const horsTableau = appris.get('\u0000');
  if (horsTableau) {
    for (let debut = 0; debut < texte.length;) {
      const fin = texte.indexOf('\n', debut) === -1 ? texte.length : texte.indexOf('\n', debut);
      if (UNE_DISTANCE.test(texte.slice(debut, fin))) motsDans({ debut, fin }, horsTableau);
      debut = fin + 1;
    }
  }
  return plages;
}

/** Expressions à laisser telles quelles : toutes leurs occurrences, sans tenir compte des accents ni des majuscules. */
function plagesProtegees(texte: string, expressions: string[]): Plage[] {
  if (expressions.length === 0) return [];
  const plie = plier(texte).toLowerCase();
  const res: Plage[] = [];
  for (const x of expressions) {
    const cible = plier(x).toLowerCase();
    for (let i = plie.indexOf(cible); i !== -1; i = plie.indexOf(cible, i + 1))
      res.push({ debut: i, fin: i + cible.length });
  }
  return res;
}

/**
 * Pages d'OCR : un nom ou une entreprise déjà connu, mal lu à une lettre près par mot (« Groune Vexo-T »
 * pour « Groupe Vexo-T »), reçoit le même jeton. Au moins deux mots, dont un lu sans erreur.
 */
function approximatifsOcr(texte: string, ocr: readonly Plage[], connus: readonly Connu[]): Entite[] {
  if (ocr.length === 0) return [];
  const cle = (m: string) => plier(m).toLowerCase().replace(/\.+$/, '');
  // Index : mot exact → (forme connue, position du mot dans la forme).
  type Forme = { connu: Connu; mots: string[] };
  const index = new Map<string, { forme: Forme; k: number }[]>();
  for (const connu of connus) {
    if (connu.type !== 'PERSONNE' && connu.type !== 'ORGANISATION') continue;
    // « Groupe Vexo-T inc. » se cherche aussi sans sa forme juridique.
    const valeurs = new Set([
      connu.valeur,
      connu.type === 'ORGANISATION' ? connu.valeur.replace(LEGAL, '').trim() : connu.valeur,
    ]);
    for (const v of valeurs) {
      const mots = v
        .split(/[\s,]+/)
        .filter(Boolean)
        .map(cle);
      if (mots.length < 2 || mots.length > 5) continue;
      const forme = { connu, mots };
      mots.forEach((m, k) => {
        if (m.length >= 3) index.set(m, [...(index.get(m) ?? []), { forme, k }]);
      });
    }
  }
  if (index.size === 0) return [];

  const trouvees: Entite[] = [];
  for (const page of ocr) {
    const mots = [...texte.slice(page.debut, page.fin).matchAll(/[\p{L}\p{N}][\p{L}\p{N}&'’.\-]*/gu)].map((m) => ({
      debut: page.debut + m.index,
      fin: page.debut + m.index + m[0].length,
      cle: cle(m[0]),
    }));
    mots.forEach((mot, i) => {
      for (const { forme, k } of index.get(mot.cle) ?? []) {
        const premier = i - k;
        const dernier = premier + forme.mots.length - 1;
        if (premier < 0 || dernier >= mots.length) continue;
        const fenetre = mots.slice(premier, dernier + 1);
        // Mots voisins sur la même ligne, séparés par des espaces seulement.
        if (fenetre.some((m, j) => j > 0 && !/^[ \u00A0]+$/.test(texte.slice(fenetre[j - 1]!.fin, m.debut)))) continue;
        let erreurs = 0;
        const ok = fenetre.every((m, j) => {
          const attendu = forme.mots[j]!;
          if (m.cle === attendu) return true;
          erreurs++;
          return attendu.length >= 4 && proches(m.cle, attendu, 1);
        });
        if (!ok || erreurs === 0) continue; // sans erreur, la propagation ordinaire s'en charge
        const debut = fenetre[0]!.debut;
        const fin = fenetre.at(-1)!.fin;
        const base =
          forme.connu.type === 'ORGANISATION'
            ? {
                ...entiteOrganisation(texte, debut, fin, false, 'ocr-approx'),
                canonique: canoniqueOrganisation(forme.connu.valeur),
              }
            : {
                ...entitePersonne(texte, debut, fin, false, 'ocr-approx'),
                canonique: canoniqueNom(forme.connu.valeur),
              };
        trouvees.push(base);
      }
    });
  }
  return trouvees;
}

/**
 * Lance les détecteurs, ajoute les entités supplémentaires, retire les faux positifs, propage les
 * valeurs fiables à toutes leurs occurrences, puis résout les chevauchements.
 * Le texte devrait déjà être normalisé (voir `normaliser`).
 */
export function detecter(texte: string, options: OptionsDetection | readonly Detecteur[] = {}): Entite[] {
  const o: OptionsDetection = Array.isArray(options)
    ? { detecteurs: options as readonly Detecteur[] }
    : (options as OptionsDetection);
  const detecteurs = o.detecteurs ?? DETECTEURS;
  const listeJamais = [...(o.jamais ?? [])].map((j) => j.trim()).filter(Boolean);
  const { cellules, entetes } = analyserTableaux(texte);
  const candidates: Candidate[] = detecteurs.flatMap((d, rang) => d.detecter(texte).map((e) => ({ e, rang })));
  for (const e of o.supplementaires ?? []) candidates.push({ e, rang: detecteurs.length });
  const connus: Connu[] = [...(o.connus ?? [])].map((x) =>
    typeof x === 'string' ? { type: 'PERSONNE', valeur: x } : x,
  );

  // Mots des personnes sûres : jamais pris pour un lieu de trajet.
  const personnes = new Set<string>();
  const ajouterPersonne = (v: string) =>
    v.split(/[\s,]+/).forEach((m) => m.length >= 3 && personnes.add(plier(m).toLowerCase()));
  for (const { e } of candidates)
    if (e.type === 'PERSONNE' && SOURCES_NOMMEES.has(e.source ?? '')) ajouterPersonne(e.valeur);
  for (const x of connus)
    if (x.type === 'PERSONNE' && (x.source === undefined || SOURCES_NOMMEES.has(x.source))) ajouterPersonne(x.valeur);

  const c: Contexte = {
    texte,
    ocr: pagesOcr(texte),
    cellules,
    entetes,
    jamais: new Set(listeJamais.filter((j) => !/[\s,]/.test(j)).map(cleJamais)),
    proteges: carte(
      [
        ...plagesProtegees(
          texte,
          listeJamais.filter((j) => /[\s,]/.test(j)),
        ),
        ...dejaMasque(texte),
        ...lieuxDeTrajet(texte, cellules, personnes),
      ],
      texte.length,
    ),
  };
  const nettoyer = (cs: Candidate[]): Candidate[] =>
    cs.flatMap(({ e, rang }) => {
      const propre = sansChiffresAuxBords(texte, e);
      return propre && plausible(c, propre) ? [{ e: propre, rang }] : [];
    });

  const organisations = () =>
    new Set(connus.filter((x) => x.type === 'ORGANISATION').map((x) => canoniqueOrganisation(x.valeur)));
  const premiers = reclasser(texte, resoudre(nettoyer(candidates), texte.length), organisations());

  // Valeurs à propager : celles du coffre, puis les fiables de ce texte.
  for (const e of premiers) {
    if (e.fiable === true) connus.push({ type: e.type, valeur: e.valeur, ...(e.source ? { source: e.source } : {}) });
    if (e.type === 'COURRIEL') {
      const nom = nomDuCourriel(e.valeur);
      if (nom) connus.push({ type: 'PERSONNE', valeur: nom });
    }
  }
  const rang = detecteurs.length + 1;
  const ajouts = [
    ...premiers.map((e) => ({ e, rang: -1 })), // les reclassements gagnent à longueur égale
    ...propager(texte, connus, c.jamais).map((e) => ({ e, rang })),
    ...approximatifsOcr(texte, c.ocr, connus).map((e) => ({ e, rang })),
    ...matriculesParForme(
      texte,
      connus.filter((x) => x.type === 'MATRICULE').map((x) => x.valeur),
    ).map((e) => ({ e, rang })),
  ];
  return reclasser(texte, resoudre(nettoyer([...candidates, ...ajouts]), texte.length), organisations());
}
