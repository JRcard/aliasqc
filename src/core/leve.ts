import type { Coffre } from './coffre.ts';

const JETON = /\[[A-Z][A-Z0-9_]*_\d+\]/g;

/** Remet les vraies valeurs à la place des jetons. Un jeton inconnu du coffre reste tel quel. */
export function leve(texte: string, coffre: Coffre): string {
  return texte.replace(JETON, (jeton) => coffre.valeur(jeton) ?? jeton);
}
