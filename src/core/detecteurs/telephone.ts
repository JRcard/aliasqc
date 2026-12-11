import { chiffres, parRegex } from './outils.ts';

// Plan de numérotation nord-américain : indicatif et central commencent par 2 à 9.
const SEP = '[ .\\-]?';
const POSTE = '(?:[ \\u00A0]*,?[ \\u00A0]*(?:poste|p\\.|ext\\.?|x)[ \\u00A0]*\\d{1,6})?'; // jamais à travers une tabulation
const NUMERO = `(?:\\+?1${SEP})?(?:\\([2-9]\\d{2}\\)\\s?|[2-9]\\d{2}${SEP})[2-9]\\d{2}${SEP}\\d{4}`;

export const telephone = parRegex({
  type: 'TELEPHONE',
  regex: new RegExp(`(?<![\\p{L}\\p{N}+])(?<!\\p{N}[.,])${NUMERO}${POSTE}(?!\\p{N})(?![.,]\\p{N})`, 'giu'),
  canonique: (v) => {
    const [principal = '', poste] = v.split(/poste|p\.|ext\.?|x/i);
    let n = chiffres(principal);
    if (n.length === 11 && n.startsWith('1')) n = n.slice(1);
    return poste ? `${n}x${chiffres(poste)}` : n;
  },
});
