import { APRES, AVANT, parRegex } from './outils.ts';

// Pas de D, F, I, O, Q, U ; pas de W ni de Z en première position.
const PREMIERE = '[ABCEGHJ-NPRSTVXY]';
const LETTRE = '[ABCEGHJ-NPRSTV-Z]';

export const codePostal = parRegex({
  type: 'CODE_POSTAL',
  regex: new RegExp(`${AVANT}${PREMIERE}\\d${LETTRE}[ \\-]?\\d${LETTRE}\\d${APRES}`, 'giu'),
  canonique: (v) => v.toUpperCase().replace(/[^A-Z0-9]/g, ''),
});
