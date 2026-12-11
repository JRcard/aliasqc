import type { Detecteur } from '../types.ts';
import { carteCredit } from './carte-credit.ts';
import { codePostal } from './code-postal.ts';
import { courriel } from './courriel.ts';
import { nas } from './nas.ts';
import { ramq } from './ramq.ts';
import { telephone } from './telephone.ts';
import { personnes } from '../noms/personnes.ts';
import { nasAvecMotCle, telephoneAvecMotCle } from './contexte.ts';
import { organisations } from '../noms/organisations.ts';
import { matricules } from '../matricules.ts';
import { adresses } from '../adresses.ts';

export { adresses, carteCredit, codePostal, courriel, matricules, nas, organisations, personnes, ramq, telephone };
export { luhn } from './luhn.ts';
export { parRegex } from './outils.ts';

/** Identifiants à format fixe (sans les noms) : rapides et presque sans faux positifs. */
export const IDENTIFIANTS: readonly Detecteur[] = [
  courriel,
  carteCredit,
  ramq,
  nas,
  nasAvecMotCle,
  telephone,
  telephoneAvecMotCle,
  codePostal,
  adresses,
];

/** L'ordre sert à départager deux entités de même longueur au même endroit. */
export const DETECTEURS: readonly Detecteur[] = [...IDENTIFIANTS, matricules, organisations, personnes];
