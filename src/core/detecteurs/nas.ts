import { luhn } from './luhn.ts';
import { APRES_NOMBRE, AVANT_NOMBRE, chiffres, parRegex } from './outils.ts';

/** Numéro d'assurance sociale : 9 chiffres (souvent 3-3-3), validé par Luhn. */
export const nas = parRegex({
  type: 'NAS',
  regex: new RegExp(`${AVANT_NOMBRE}\\d{3}([ \\-]?)\\d{3}\\1\\d{3}${APRES_NOMBRE}`, 'gu'),
  valider: (v) => luhn(chiffres(v)),
  canonique: chiffres,
});
