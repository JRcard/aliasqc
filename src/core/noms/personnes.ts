import { cellulesDeTableaux, estEntetePersonne, ENTETE_ORGANISATION } from '../tableaux.ts';
import type { Detecteur, Entite } from '../types.ts';
import { estAmbigu, estPrenom } from './dictionnaire.ts';
import { estJamais, estJamaisCourant } from './jamais.ts';
import { canoniqueNom } from './pli.ts';

/** Un mot qui commence par une majuscule : « Tremblay », « GAGNON », « O'Brien », « Marc-André ». */
export const MOT = "\\p{Lu}\\p{L}*(?:['’\\-]\\p{L}+)*";
const MOT_RE = new RegExp(`(?<![\\p{L}\\p{N}\\-'’])${MOT}(?![\\p{L}\\p{N}])`, 'gu');

const CIVILITES = 'M\\.|MM\\.|Mme|Mmes|Mlle|Mlles|Monsieur|Madame|Mademoiselle|Messieurs|Mesdames|Dr|Dre|Me|Maître';
const CIVILITE_RE = new RegExp(`(?<![\\p{L}])(?:${CIVILITES})\\.?[ \\u00A0]+(${MOT}(?:[ \\u00A0]+${MOT}){0,2})`, 'gu');

const nbMots = (v: string) => v.split(/[\s,]+/).filter(Boolean).length;

export const entitePersonne = (texte: string, debut: number, fin: number, fiable: boolean, source: string): Entite => {
  const valeur = texte.slice(debut, fin);
  return { type: 'PERSONNE', debut, fin, valeur, canonique: canoniqueNom(valeur), fiable, source };
};

interface Mot {
  debut: number;
  fin: number;
  texte: string;
}

/**
 * Un prénom collé à un code par des tirets : « TBLQ-L-MARC-ANDRÉ » → le mot « MARC-ANDRÉ ».
 * Seuls des segments de code (majuscules ou chiffres, 1 à 5 caractères) sont retirés devant.
 */
function sansCode(m: Mot): Mot {
  if (!m.texte.includes('-') || estPrenom(m.texte)) return m;
  let reste = m.texte;
  let decalage = 0;
  for (let seg = /^[\p{Lu}\p{N}]{1,5}-/u.exec(reste); seg; seg = /^[\p{Lu}\p{N}]{1,5}-/u.exec(reste)) {
    reste = reste.slice(seg[0].length);
    decalage += seg[0].length;
    if (estPrenom(reste)) return { debut: m.debut + decalage, fin: m.fin, texte: reste };
  }
  return m;
}

/** Texte tout en majuscules (catalogue, description d'article) : un prénom connu y est souvent un mot ordinaire. */
const enMajuscules = (v: string) => /\p{Lu}{2}/u.test(v) && v === v.toUpperCase();

/** Prénom connu suivi d'un ou deux mots à majuscule (« Julie Tremblay »), ou « GAGNON, Pierre ». */
function prenomsEtNoms(texte: string): Entite[] {
  const mots: Mot[] = [...texte.matchAll(MOT_RE)].map((m) =>
    sansCode({ debut: m.index, fin: m.index + m[0].length, texte: m[0] }),
  );
  const trouvees: Entite[] = [];
  const entre = (a: Mot, b: Mot) => texte.slice(a.fin, b.debut);

  for (let i = 0; i < mots.length; i++) {
    const m = mots[i]!;
    if (estJamais(m.texte) || !estPrenom(m.texte)) continue;

    let debut = m.debut;
    let fin = m.fin;
    let complet = false;

    let j = i + 1;
    while (
      j < mots.length &&
      j <= i + 2 &&
      /^[ \u00A0]$/.test(entre(mots[j - 1]!, mots[j]!)) &&
      !estJamais(mots[j]!.texte)
    ) {
      fin = mots[j]!.fin;
      complet = true;
      j++;
    }

    const avant = mots[i - 1];
    if (
      avant &&
      /^,[ \u00A0]?$/.test(entre(avant, m)) &&
      avant.texte === avant.texte.toUpperCase() &&
      avant.texte.length > 1 &&
      !estJamais(avant.texte)
    ) {
      debut = avant.debut;
      complet = true;
    }

    // Un prénom seul n'est masqué qu'ici (non fiable) : il ne contamine pas le reste. En majuscules
    // (« VERIN JACK PLAT »), « prénom + mot » non plus, sauf la forme « NOM, Prénom ».
    const virgule = debut < m.debut;
    const fiable = complet && (virgule || !enMajuscules(texte.slice(debut, fin)));
    if (complet || !estAmbigu(m.texte))
      trouvees.push(entitePersonne(texte, debut, fin, fiable, complet ? 'prenom-nom' : 'prenom'));
    i = Math.max(i, j - 1);
  }
  return trouvees;
}

/** « Mme Tremblay », « M. Jean Côté », « Dre Nadia Roy » : la civilité rend le nom fiable. */
function civilites(texte: string): Entite[] {
  const trouvees: Entite[] = [];
  for (const m of texte.matchAll(CIVILITE_RE)) {
    const nom = m[1]!;
    const debut = m.index + m[0].length - nom.length;
    if (!estJamaisCourant(nom)) trouvees.push(entitePersonne(texte, debut, debut + nom.length, true, 'civilite'));
  }
  return trouvees;
}

/** Colonnes « Nom », « Employé »… ; et dans une colonne « Client », les cellules qui ont l'air d'une personne. */
function colonnes(texte: string): Entite[] {
  const trouvees: Entite[] = [];
  for (const c of cellulesDeTableaux(texte)) {
    const valeur = texte.slice(c.debut, c.fin);
    if (!/\p{L}{2}/u.test(valeur) || /^\d/.test(valeur) || estJamaisCourant(valeur)) continue;
    const personne = estEntetePersonne(c.entete);
    const clientPersonne = ENTETE_ORGANISATION.test(c.entete) && ressembleAPersonne(valeur);
    if (personne || clientPersonne) trouvees.push(entitePersonne(texte, c.debut, c.fin, true, 'colonne'));
  }
  return trouvees;
}

const MOTS_ENTREPRISE =
  /\b(inc|ltee|ltd|enr|senc|corp|cie|coop|groupe|transports?|location|constructions?|entreprises?|services|distribution|industries|excavation)\b/i;

/** « Julie Tremblay » oui, « TRANSPORT ABC » non : un prénom connu et aucun mot d'entreprise. */
export function ressembleAPersonne(valeur: string): boolean {
  if (MOTS_ENTREPRISE.test(valeur.normalize('NFD').replace(/\p{M}/gu, ''))) return false;
  return nbMots(valeur) <= 4 && valeur.split(/[\s,]+/).some((m) => estPrenom(m));
}

/** Détection des noms de personnes sans modèle : dictionnaire de prénoms québécois et règles. */
export const personnes: Detecteur = {
  type: 'PERSONNE',
  detecter: (texte) => [...colonnes(texte), ...civilites(texte), ...prenomsEtNoms(texte)],
};

export { nbMots };
