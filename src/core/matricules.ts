import { cellulesDeTableaux, ENTETE_MATRICULE } from './tableaux.ts';
import type { Detecteur, Entite } from './types.ts';

export const canoniqueMatricule = (v: string): string => v.toUpperCase().replace(/[\s\-]/g, '');

export const entiteMatricule = (texte: string, debut: number, fin: number, source = 'colonne'): Entite => {
  const valeur = texte.slice(debut, fin);
  return { type: 'MATRICULE', debut, fin, valeur, canonique: canoniqueMatricule(valeur), fiable: true, source };
};

/** Colonnes « Matricule », « Code employé », « # Employé »… */
export const matricules: Detecteur = {
  type: 'MATRICULE',
  detecter(texte) {
    return cellulesDeTableaux(texte)
      .filter((c) => ENTETE_MATRICULE.test(c.entete))
      .filter(
        (c) =>
          /^[\p{L}\p{N}][\p{L}\p{N}\-]{1,19}$/u.test(texte.slice(c.debut, c.fin)) &&
          /\d/.test(texte.slice(c.debut, c.fin)),
      )
      .map((c) => entiteMatricule(texte, c.debut, c.fin));
  },
};

/** Forme d'un matricule : « BAR017 » → « LLLDDD ». */
const forme = (v: string) => v.replace(/\p{L}/gu, 'L').replace(/\p{N}/gu, 'D');

/**
 * Apprend la forme des matricules connus (au moins 3 du même modèle, lettres et chiffres)
 * et trouve les autres matricules de cette forme ailleurs dans le texte, sans colonne.
 */
export function matriculesParForme(texte: string, connus: Iterable<string>): Entite[] {
  const parForme = new Map<string, number>();
  for (const v of connus) {
    const f = forme(v);
    if (/L/.test(f) && /D/.test(f) && f.length >= 4 && f.length <= 12) parForme.set(f, (parForme.get(f) ?? 0) + 1);
  }
  const trouvees: Entite[] = [];
  for (const [f, n] of parForme) {
    if (n < 3) continue;
    const motif = [...f]
      .map((c) => (c === 'L' ? '\\p{Lu}' : c === 'D' ? '\\d' : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      .join('');
    for (const m of texte.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${motif}(?![\\p{L}\\p{N}])`, 'gu'))) {
      trouvees.push(entiteMatricule(texte, m.index, m.index + m[0].length, 'forme'));
    }
  }
  return trouvees;
}
