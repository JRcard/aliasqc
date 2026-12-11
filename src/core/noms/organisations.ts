import { cellulesDeTableaux, ENTETE_ORGANISATION } from '../tableaux.ts';
import type { Detecteur, Entite } from '../types.ts';
import { estJamaisCourant } from './jamais.ts';
import { plier } from './pli.ts';
import { ressembleAPersonne } from './personnes.ts';

/** Mot d'un nom d'entreprise : « Vexo-T », « 9123-4567 », « A&B », « TRANSPORT ». */
const MOT_ORG = "[\\p{Lu}\\p{N}][\\p{L}\\p{N}&'’.\\-]*";
/** Petits mots permis à l'intérieur d'un nom : « Transport des Monts inc. ». */
const LIAISON = '(?:de|du|des|la|le|les|et|&)';
const SUITE_ORG = `${MOT_ORG}(?:[ \\u00A0]+(?:${LIAISON}[ \\u00A0]+)?${MOT_ORG}){0,4}`;

/** « Inc », « INC » et « inc » ; « Groupe » et « GROUPE » (pas de drapeau i : il rendrait \p{Lu} inutile). */
const variantes = (mots: string[], minuscule: boolean) =>
  mots.map((m) => [m, m.toUpperCase(), ...(minuscule ? [m.toLowerCase()] : [])].join('|')).join('|');

/** Formes juridiques en fin de nom : « inc. », « ltée », « S.E.N.C. »… */
// prettier-ignore
const FORMES_JURIDIQUES = [
  'Inc', 'Ltée', 'Ltee', 'Ltd', 'Limitée', 'Limitee', 'Enr', 'S.E.N.C', 'SENC', 'Senc', 'Corp', 'Corporation',
  'Cie', 'Coop', 'Coopérative',
];
const SUFFIXE = `(?:${variantes(FORMES_JURIDIQUES, true).replace(/\./g, '\\.?')})\\.?`;
const SUFFIXE_RE = new RegExp(`(?<![\\p{L}\\p{N}])(${SUITE_ORG}),?[ \\u00A0]+${SUFFIXE}(?![\\p{L}])`, 'gu');

const DEBUTS = variantes(
  [
    'Groupe',
    'Transport',
    'Transports',
    'Construction',
    'Constructions',
    'Location',
    'Excavation',
    'Les Entreprises',
    'Entreprises',
    'Entreprise',
    'Services',
    'Distribution',
    'Industries',
    'Pavage',
    'Déneigement',
    'Plomberie',
    'Électricité',
    'Toiture',
    'Toitures',
    'Camionnage',
    'Équipement',
    'Équipements',
    'Machinerie',
    'Matériaux',
    'Béton',
    'Scierie',
    'Usinage',
    'Soudure',
    'Mécanique',
    'Garage',
    'Clinique',
    'Pharmacie',
    'Boulangerie',
    'Restaurant',
    'Atelier',
    'Ferme',
  ],
  false,
);
/** Sans « et » : « Location Gagnon et TRANSPORT ABC » sont deux entreprises (sauf « et Fils »). */
const LIAISON_COURTE = '(?:de|du|des|la|le|les)';
const DEBUT_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${DEBUTS})(?:[ \\u00A0]+(?:${LIAISON_COURTE}[ \\u00A0]+)?${MOT_ORG}){1,3}(?:[ \\u00A0]+(?:et|&)[ \\u00A0]+(?:Fils|Filles|FILS|FILLES))?`,
  'gu',
);

export const LEGAL = /[,\s]+(inc|ltee|ltd|limitee|enr|s\.?e\.?n\.?c|corp|corporation|cie|coop|cooperative)\.?$/i;

/** « Vexo-T inc. » et « VEXO-T » donnent la même forme : sans accents, ponctuation ni forme juridique. */
export function canoniqueOrganisation(v: string): string {
  return plier(v)
    .toLowerCase()
    .replace(LEGAL, '')
    .replace(/[^\p{L}\p{N}&]+/gu, ' ')
    .trim();
}

export const entiteOrganisation = (
  texte: string,
  debut: number,
  fin: number,
  fiable: boolean,
  source: string,
): Entite => {
  const valeur = texte.slice(debut, fin);
  return { type: 'ORGANISATION', debut, fin, valeur, canonique: canoniqueOrganisation(valeur), fiable, source };
};

export const organisations: Detecteur = {
  type: 'ORGANISATION',
  detecter(texte) {
    const trouvees: Entite[] = [];
    for (const m of texte.matchAll(SUFFIXE_RE)) {
      if (!estJamaisCourant(m[1]!))
        trouvees.push(entiteOrganisation(texte, m.index, m.index + m[0].length, true, 'suffixe'));
    }
    for (const m of texte.matchAll(DEBUT_RE)) {
      // « LOCATION ÉQUIPEMENT » en majuscules est souvent une catégorie de dépense : pas propagé.
      const majuscules = m[0] === m[0].toUpperCase();
      if (!estJamaisCourant(m[0]))
        trouvees.push(entiteOrganisation(texte, m.index, m.index + m[0].length, !majuscules, 'debut'));
    }
    for (const c of cellulesDeTableaux(texte)) {
      if (!ENTETE_ORGANISATION.test(c.entete)) continue;
      const valeur = texte.slice(c.debut, c.fin);
      if (/\p{L}{2}/u.test(valeur) && !estJamaisCourant(valeur) && !ressembleAPersonne(valeur)) {
        trouvees.push(entiteOrganisation(texte, c.debut, c.fin, true, 'colonne'));
      }
    }
    return trouvees;
  },
};
