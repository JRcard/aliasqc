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

const echapper = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Masque toutes les autres occurrences des valeurs fiables :
 * - une personne de deux mots ou plus, et chacune de ses parties (« Julie Tremblay » → « Tremblay » seul) ;
 * - une organisation ou un matricule, tel quel.
 * Sans accents, majuscule obligatoire pour les noms, jamais collé à un tiret (« Lac-Saint-Jean » reste intact).
 */
export function propager(texte: string, connus: Iterable<Connu>, jamais?: ReadonlySet<string>): Entite[] {
  const formes = new Map<string, TypeEntite>();
  for (const { type, valeur } of connus) {
    const v = valeur.replace(/[ \u00A0]+/g, ' ').trim();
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
      if (partie.length >= 3 && /^\p{Lu}/u.test(partie) && !estJamais(partie, jamais) && !estAmbigu(partie) && !ressembleAuVocabulaire(partie)) formes.set(partie, type);
    }
  }
  if (formes.size === 0) return [];

  const plie = plier(texte);
  const trouvees: Entite[] = [];
  for (const [forme, type] of formes) {
    const motif = echapper(plier(forme)).replace(/ /g, '[ \\u00A0]+'); // jamais à travers une tabulation ou une ligne
    // Un mot seul ne se colle pas à un tiret (« Jean » dans « Lac-Saint-Jean ») ; un prénom composé ou un nom
    // complet, oui : « TBLQ-L-MARC-ANDRÉ » contient bien « Marc-André ».
    const compose = /[\-\s]/.test(forme);
    const re = compose
      ? new RegExp(`(?<![\\p{L}\\p{N}'’])${motif}(?![\\p{L}\\p{N}])`, type === 'MATRICULE' ? 'gu' : 'giu')
      : new RegExp(`(?<![\\p{L}\\p{N}\\-'’])${motif}(?![\\p{L}\\p{N}]|-\\p{L})`, type === 'MATRICULE' ? 'gu' : 'giu');
    for (const m of plie.matchAll(re)) {
      const debut = m.index;
      const fin = debut + m[0].length;
      if (type === 'MATRICULE') {
        if (canoniqueMatricule(texte.slice(debut, fin)) === canoniqueMatricule(forme)) trouvees.push(entiteMatricule(texte, debut, fin, 'propagation'));
      } else if (/[\p{Lu}\p{N}]/u.test(texte[debut]!)) {
        trouvees.push(
          type === 'ORGANISATION'
            ? entiteOrganisation(texte, debut, fin, true, 'propagation')
            : type === 'ADRESSE'
              ? entiteAdresse(texte, debut, fin, 'propagation')
              : entitePersonne(texte, debut, fin, true, 'propagation'),
        );
      }
    }
  }
  return trouvees;
}
