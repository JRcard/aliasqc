import { entiteAdresse } from './adresses.ts';
import { canoniqueMatricule, entiteMatricule } from './matricules.ts';
import { estAmbigu, estPrenom } from './noms/dictionnaire.ts';
import { estJamais, ressembleAuVocabulaire } from './noms/jamais.ts';
import { entiteOrganisation, LEGAL } from './noms/organisations.ts';
import { entitePersonne } from './noms/personnes.ts';
import { plier } from './noms/pli.ts';
import type { Entite, TypeEntite } from './types.ts';

export interface Connu {
  type: TypeEntite;
  valeur: string;
  /** D'où vient la valeur (voir Entite.source), pour le diagnostic. */
  source?: string;
}

/** « Xxxxxx Foreman » lu par l'OCR : un mot de métier et aucun prénom, ce n'est pas une personne. */
const metierSansPrenom = (v: string) => {
  const mots = v.split(/[\s,]+/).filter(Boolean);
  return mots.length >= 2 && mots.some(ressembleAuVocabulaire) && !mots.some(estPrenom);
};

/** Tous les mots sont du vocabulaire, même mal lus par l'OCR (« Pipefiter Foreman ») : jamais propagé. */
const vocabulaire = (v: string) => {
  const mots = v.split(/[\s,\/]+/).filter(Boolean);
  return mots.length > 0 && mots.every(ressembleAuVocabulaire);
};

/** Une forme à rechercher, prête pour la comparaison. */
interface Forme {
  type: TypeEntite;
  /** Forme d'origine (pour le matricule : comparaison de la forme canonique). */
  forme: string;
  /** Forme sans accents, en minuscules (sauf matricule), une espace entre les mots. */
  cible: string;
  /** Un mot seul ne se colle pas à un tiret ; un nom composé ou complet, oui. */
  compose: boolean;
  /** Ordre de la forme : garde l'ordre de sortie de l'ancienne recherche, forme par forme. */
  ordre: number;
  /** Fin de la dernière occurrence : une forme ne se chevauche pas elle-même (« Marc-André Marc-André Marc-André »). */
  reprise: number;
}

const LETTRE_CHIFFRE = /[\p{L}\p{N}]/u;
const AVANT_INTERDIT = /[\p{L}\p{N}'’]/u;
const LETTRE = /\p{L}/u;
const MAJUSCULE_OU_CHIFFRE = /[\p{Lu}\p{N}]/u;
const estEspace = (c: string | undefined) => c === ' ' || c === ' ';

/** Minuscules sans jamais changer la longueur du texte (les positions restent celles du texte d'origine). */
function minuscules(t: string): string {
  const bas = t.toLowerCase();
  if (bas.length === t.length) return bas;
  let s = '';
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!.toLowerCase();
    s += c.length === 1 ? c : t[i];
  }
  return s;
}

/** Caractère (point de code entier) juste avant ou à la position donnée. */
function avant(t: string, i: number): string {
  if (i <= 0) return '';
  const c = t.charCodeAt(i - 1);
  return c >= 0xdc00 && c <= 0xdfff && i >= 2 ? t.slice(i - 2, i) : t[i - 1]!;
}
const a = (t: string, i: number): string => (i < t.length ? String.fromCodePoint(t.codePointAt(i)!) : '');

/** Arbre des formes, caractère par caractère. Une espace de la forme accepte une suite d'espaces du texte. */
interface Noeud {
  suite: Map<string, Noeud>;
  /** Formes qui se terminent à ce nœud. */
  formes: Forme[];
}
const noeud = (): Noeud => ({ suite: new Map(), formes: [] });

function inserer(racine: Noeud, f: Forme): void {
  let n = racine;
  for (let k = 0; k < f.cible.length; k++) {
    const c = f.cible[k]!;
    let suivant = n.suite.get(c);
    if (!suivant) n.suite.set(c, (suivant = noeud()));
    n = suivant;
  }
  n.formes.push(f);
}

/** Appelle `trouve` pour chaque forme qui commence à la position i, avec la position de sa fin. */
function parcourir(racine: Noeud, t: string, i: number, trouve: (f: Forme, fin: number) => void): void {
  let n: Noeud | undefined = racine;
  let j = i;
  while (n) {
    for (const f of n.formes) trouve(f, j);
    if (j >= t.length) return;
    if (estEspace(t[j])) {
      n = n.suite.get(' ');
      while (estEspace(t[j])) j++;
    } else n = n.suite.get(t[j++]!);
  }
}

/**
 * Masque toutes les autres occurrences des valeurs fiables :
 * - une personne de deux mots ou plus, et chacune de ses parties (« Julie Tremblay » → « Tremblay » seul) ;
 * - une organisation ou un matricule, tel quel.
 * Sans accents, majuscule obligatoire pour les noms, jamais collé à un tiret (« Lac-Saint-Jean » reste intact).
 *
 * Une seule lecture du texte, quel que soit le nombre de valeurs connues : les formes sont rangées dans un arbre
 * de caractères, et chaque début de mot du texte ne suit que les branches qui commencent exactement pareil.
 */
export function propager(texte: string, connus: Iterable<Connu>, jamais?: ReadonlySet<string>): Entite[] {
  const formes = new Map<string, TypeEntite>();
  for (const { type, valeur } of connus) {
    const v = valeur.replace(/[  ]+/g, ' ').trim();
    if (v.length < 3 || estJamais(v, jamais)) continue;
    if ((type === 'PERSONNE' || type === 'ORGANISATION') && vocabulaire(v)) continue;
    if (type === 'PERSONNE' && metierSansPrenom(v)) continue;
    formes.set(v, type);
    if (type === 'ORGANISATION') {
      const court = v.replace(LEGAL, '').trim(); // « Vexo-T inc. » → aussi « Vexo-T »
      if (court.length >= 3 && court !== v && !estJamais(court, jamais)) formes.set(court, type);
    }
    if (type !== 'PERSONNE') continue;
    for (const partie of v.split(/[ ,]+/)) {
      if (
        partie.length >= 3 &&
        /^\p{Lu}/u.test(partie) &&
        !estJamais(partie, jamais) &&
        !estAmbigu(partie) &&
        !ressembleAuVocabulaire(partie)
      )
        formes.set(partie, type);
    }
  }
  if (formes.size === 0) return [];

  // Deux arbres : sans tenir compte des majuscules (noms, entreprises, adresses) et en les respectant (matricules).
  const arbres = { bas: noeud(), casse: noeud() };
  let ordre = 0;
  for (const [forme, type] of formes) {
    const casse = type === 'MATRICULE';
    const plie = plier(forme);
    const f: Forme = {
      type,
      forme,
      cible: casse ? plie : minuscules(plie),
      compose: /[\-\s]/.test(forme),
      ordre: ordre++,
      reprise: 0,
    };
    inserer(casse ? arbres.casse : arbres.bas, f);
  }

  const plie = plier(texte);
  const bas = minuscules(plie);
  const trouvees: { e: Entite; ordre: number }[] = [];
  for (let i = 0; i < plie.length; i++) {
    if (!LETTRE_CHIFFRE.test(a(plie, i))) continue;
    const precedent = avant(plie, i);
    if (precedent && AVANT_INTERDIT.test(precedent)) continue;
    const trouve = (f: Forme, fin: number) => {
      if (i < f.reprise || (!f.compose && precedent === '-')) return;
      const suivant = a(plie, fin);
      if (suivant && LETTRE_CHIFFRE.test(suivant)) return;
      if (!f.compose && suivant === '-' && LETTRE.test(a(plie, fin + 1))) return;
      f.reprise = fin;
      if (f.type === 'MATRICULE') {
        if (canoniqueMatricule(texte.slice(i, fin)) === canoniqueMatricule(f.forme))
          trouvees.push({ e: entiteMatricule(texte, i, fin, 'propagation'), ordre: f.ordre });
      } else if (MAJUSCULE_OU_CHIFFRE.test(texte[i]!)) {
        const e =
          f.type === 'ORGANISATION'
            ? entiteOrganisation(texte, i, fin, true, 'propagation')
            : f.type === 'ADRESSE'
              ? entiteAdresse(texte, i, fin, 'propagation')
              : entitePersonne(texte, i, fin, true, 'propagation');
        trouvees.push({ e, ordre: f.ordre });
      }
    };
    if (arbres.bas.suite.size > 0) parcourir(arbres.bas, bas, i, trouve);
    if (arbres.casse.suite.size > 0) parcourir(arbres.casse, plie, i, trouve);
  }
  // Même ordre que forme par forme, puis dans l'ordre du texte : à égalité, la résolution garde le même gagnant.
  return trouvees.sort((x, y) => x.ordre - y.ordre || x.e.debut - y.e.debut).map((x) => x.e);
}
