import type { Detecteur, Entite, TypeEntite } from '../types.ts';

/** Pas de lettre ni de chiffre juste avant / juste après : évite de couper un mot ou un nombre. */
export const AVANT = '(?<![\\p{L}\\p{N}])';
export const APRES = '(?![\\p{L}\\p{N}])';

/** Pour un nombre : pas non plus juste après ou juste avant une décimale (« 55.4111111111111111 »). */
export const AVANT_NOMBRE = '(?<![\\p{L}\\p{N}])(?<!\\p{N}[.,])';
export const APRES_NOMBRE = '(?![\\p{L}\\p{N}])(?![.,]\\p{N})';

export const chiffres = (v: string): string => v.replace(/\D/g, '');

interface OptionsRegex {
  type: TypeEntite;
  regex: RegExp;
  valider?: (valeur: string) => boolean;
  canonique: (valeur: string) => string;
}

/** Fabrique un détecteur à partir d'une expression régulière (drapeau g obligatoire). */
export function parRegex({ type, regex, valider, canonique }: OptionsRegex): Detecteur {
  if (!regex.global) throw new Error(`Le détecteur ${type} doit utiliser le drapeau g.`);
  return {
    type,
    detecter(texte: string): Entite[] {
      const trouvees: Entite[] = [];
      for (const m of texte.matchAll(regex)) {
        const valeur = m[0];
        if (valider && !valider(valeur)) continue;
        trouvees.push({ type, debut: m.index, fin: m.index + valeur.length, valeur, canonique: canonique(valeur) });
      }
      return trouvees;
    },
  };
}
