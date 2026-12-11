import type { Detecteur, Entite } from '../types.ts';
import { chiffres } from './outils.ts';

/**
 * Détection tolérante quand un mot-clé ne laisse aucun doute : après « Tél : », toute suite 3-3-4 est
 * un téléphone (même un central en 1xx, souvent une erreur d'OCR) ; après « NAS : », neuf chiffres sont
 * un NAS même si la somme de contrôle échoue (un chiffre mal lu par l'OCR).
 */
const MOT_TELEPHONE = '(?:t[ée]l[ée]?(?:phone)?|tél|cell(?:ulaire)?|mobile|fax|t[ée]l[ée]copieur|phone|t\\.)';
const MOT_NAS = '(?:NAS|N\\.A\\.S\\.?|SIN|assurance[ -]sociale|social insurance)';
const LIEN = '[\\s.:#°nNoO]{0,6}';

const TEL_RE = new RegExp(
  `(?<![\\p{L}])${MOT_TELEPHONE}${LIEN}(?<v>(?:\\+?1[ .\\-]?)?\\(?\\d{3}\\)?[ .\\-]?\\d{3}[ .\\-]?\\d{4}(?:[ \\u00A0]*,?[ \\u00A0]*(?:poste|p\\.|ext\\.?|x)[ \\u00A0]*\\d{1,6})?)(?!\\d)`,
  'giud',
);
const NAS_RE = new RegExp(
  `(?<![\\p{L}])${MOT_NAS}[^\\d\\n]{0,25}(?<v>\\d{3}[ \\-]?\\d{3}[ \\-]?\\d{3})(?!\\d)`,
  'giud',
);

function parMotCle(type: string, re: RegExp, canonique: (v: string) => string): Detecteur {
  return {
    type,
    detecter(texte) {
      const res: Entite[] = [];
      for (const m of texte.matchAll(re)) {
        const [debut, fin] = m.indices!.groups!['v']!;
        const valeur = texte.slice(debut, fin);
        res.push({ type, debut, fin, valeur, canonique: canonique(valeur), source: 'mot-cle' });
      }
      return res;
    },
  };
}

export const telephoneAvecMotCle = parMotCle('TELEPHONE', TEL_RE, (v) => {
  const [principal = '', poste] = v.split(/poste|p\.|ext\.?|x/i);
  let n = chiffres(principal);
  if (n.length === 11 && n.startsWith('1')) n = n.slice(1);
  return poste ? `${n}x${chiffres(poste)}` : n;
});

export const nasAvecMotCle = parMotCle('NAS', NAS_RE, chiffres);
