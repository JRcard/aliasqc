import { luhn } from './luhn.ts';
import { APRES_NOMBRE, AVANT_NOMBRE, chiffres, parRegex } from './outils.ts';

// Formes usuelles seulement : collée (13 à 19 chiffres), 4-4-4-4(-3) ou 4-6-5 (Amex).
const FORMES = [
  '\\d{13,19}',
  '\\d{4}([ \\-])\\d{4}\\1\\d{4}\\1\\d{4}(?:\\1\\d{3})?',
  '\\d{4}([ \\-])\\d{6}\\2\\d{5}',
].join('|');

export const carteCredit = parRegex({
  type: 'CARTE_CREDIT',
  regex: new RegExp(`${AVANT_NOMBRE}(?:${FORMES})${APRES_NOMBRE}`, 'gu'),
  valider: (v) => luhn(chiffres(v)),
  canonique: chiffres,
});
