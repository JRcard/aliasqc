import { APRES, AVANT, parRegex } from './outils.ts';

/**
 * Numéro d'assurance maladie du Québec : AAAA AAMM JJNN.
 * 3 lettres du nom + 1 du prénom, année, mois (+50 pour les femmes), jour, 2 chiffres.
 */
function datePlausible(v: string): boolean {
  const n = v.replace(/[^0-9]/g, '');
  const mois = Number(n.slice(2, 4));
  const jour = Number(n.slice(4, 6));
  const moisOk = (mois >= 1 && mois <= 12) || (mois >= 51 && mois <= 62);
  return moisOk && jour >= 1 && jour <= 31;
}

export const ramq = parRegex({
  type: 'RAMQ',
  regex: new RegExp(`${AVANT}[A-Z]{4}([ \\-]?)\\d{4}\\1\\d{4}${APRES}`, 'gu'),
  valider: datePlausible,
  canonique: (v) => v.replace(/[^A-Z0-9]/g, ''),
});
