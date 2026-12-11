import { estJamais, estLieu } from './noms/jamais.ts';
import { plier } from './noms/pli.ts';
import { cellulesDeTableaux, estEnteteAdresse } from './tableaux.ts';
import type { Detecteur, Entite } from './types.ts';

/** « rue », « Rue », « RUE » ; « av. », « Av. »… (pas de drapeau i, pour garder le contrôle des majuscules). */
const variantes = (mots: string[]) =>
  mots
    .flatMap((m) => [m, m[0]!.toUpperCase() + m.slice(1), m.toUpperCase()])
    .map((m) => m.replace(/\./g, '\\.?'))
    .join('|');

const VOIES = variantes([
  'rue',
  'avenue',
  'av.',
  'ave.',
  'boulevard',
  'boul.',
  'bd.',
  'chemin',
  'ch.',
  'route',
  'rte.',
  'rang',
  'montée',
  'place',
  'pl.',
  'croissant',
  'côte',
  'allée',
  'impasse',
  'promenade',
  'terrasse',
  'carré',
  'ruelle',
  'sentier',
  'voie',
  'cours',
  'parc',
  'quai',
  'square',
]);
const VOIES_ANGLAISES = variantes([
  'street',
  'st.',
  'road',
  'rd.',
  'drive',
  'dr.',
  'lane',
  'ln.',
  'court',
  'ct.',
  'crescent',
  'cres.',
  'way',
  'blvd.',
]);
const DIRECTION = variantes(['est', 'ouest', 'nord', 'sud', 'e.', 'o.', 'n.', 's.', 'east', 'west', 'north', 'south']);
const UNITE = `(?:,?[ \\u00A0]*(?:${variantes(['app.', 'appartement', 'apt.', 'bureau', 'local', 'suite', 'unité', 'unit', 'porte'])}|#)[ \\u00A0]*[\\p{L}\\p{N}\\-]{1,6})?`;

const NUMERO = '\\d{1,6}(?:[\\-–]\\d{1,6})?(?:[A-Za-z](?![\\p{L}]))?';
const ORDINAL = '\\d{1,2}(?:e|er|re|ème|eme|E)';
/** Mot d'un nom de rue : « Érables », « Saint-Jean-Baptiste », « 3e » ; pas les petits mots de phrase. */
const ARRET = '(?:et|ou|à|au|aux|pour|avec|dans|sur|est|sont|qui|que|en|puis|mais|depuis|près|entre)';
const MOT_RUE = `(?!${ARRET}(?![\\p{L}]))[\\p{L}\\p{N}][\\p{L}\\p{N}'’.\\-]*`;
const LIAISON = "(?:de|du|des|la|le|les|de la|de l'|d'|l')";
const NOM_RUE = `(?:${LIAISON}[ \\u00A0]*)?${MOT_RUE}(?:[ \\u00A0]+(?:${LIAISON}[ \\u00A0]*)?${MOT_RUE}){0,4}`;
const AVANT = '(?<![\\p{L}\\p{N}])(?<!\\p{N}[.,])';
const SUITE = `(?:,?[ \\u00A0]+(?:${DIRECTION})(?![\\p{L}]))?${UNITE}`;

const FRANCAISE = `${NUMERO},?[ \\u00A0]+(?:${ORDINAL}[ \\u00A0]+)?(?:${VOIES})(?![\\p{L}])[ \\u00A0]+${NOM_RUE}${SUITE}`;
const RANG = `${NUMERO},?[ \\u00A0]+${ORDINAL}[ \\u00A0]+(?:${variantes(['rang', 'avenue', 'rue', 'chemin'])})(?![\\p{L}])${SUITE}`;
const ANGLAISE = `${NUMERO},?[ \\u00A0]+(?:\\p{Lu}[\\p{L}'’.\\-]*[ \\u00A0]+){1,3}(?:${VOIES_ANGLAISES})(?![\\p{L}])${SUITE}`;
const CASIER = `(?:C\\.P\\.|CP|[Cc]ase postale|[Cc]asier postal|P\\.?O\\.? Box)[ \\u00A0]*\\d{1,6}`;

const ADRESSE_RE = new RegExp(`${AVANT}(?:${FRANCAISE}|${RANG}|${ANGLAISE}|${CASIER})(?![\\p{L}\\p{N}])`, 'gu');

/** Même adresse, même jeton : « 1250, rue des Érables » = « 1250 rue des Erables ». */
export function canoniqueAdresse(v: string): string {
  return plier(v)
    .toLowerCase()
    .replace(/\bav(e)?\b\.?/g, 'avenue')
    .replace(/\b(boul|bd)\b\.?/g, 'boulevard')
    .replace(/\bch\b\.?/g, 'chemin')
    .replace(/\brte\b\.?/g, 'route')
    .replace(/\b(app|apt)\b\.?/g, 'appartement')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export const entiteAdresse = (texte: string, debut: number, fin: number, source = 'format'): Entite => {
  const valeur = texte.slice(debut, fin);
  return { type: 'ADRESSE', debut, fin, valeur, canonique: canoniqueAdresse(valeur), fiable: true, source };
};

/** Abréviations qui gardent leur point en fin d'adresse. */
const ABREVIATION_FINALE = /(?:^|[\s,])(?:blvd|boul|bd|av|ave|st|rd|dr|ln|ct|cres|ch|rte|pl|app|apt)\.$/iu;

const FIN_PAR_VOIE = new RegExp(`(?:^|[ \\u00A0,])(?:${VOIES}|${VOIES_ANGLAISES}|${ORDINAL})$`, 'u');

/**
 * Une adresse s'arrête avant la ville : « 1250 rue des Érables Saguenay » → sans « Saguenay ».
 * Mais « 88 rang Saint-Paul » garde « Saint-Paul » : c'est le nom de la voie (il n'en resterait aucun).
 */
function sansVille(texte: string, debut: number, fin: number): number {
  for (;;) {
    const m = /[ \u00A0,]+([\p{L}'’\-]+)$/u.exec(texte.slice(debut, fin));
    if (!m || !estLieu(m[1]!)) return fin;
    const reste = texte.slice(debut, fin - m[0].length);
    if (FIN_PAR_VOIE.test(reste)) return fin;
    fin -= m[0].length;
  }
}

/**
 * Sans mot de voie (« 4536, L-F Tremblay, Saguenay ») : un numéro civique suivi d'une virgule, de 1 à 4 mots,
 * puis d'une ville connue, d'une province ou d'un code postal sur la même ligne. Fréquent en OCR, où le mot
 * « boul. » ou « rue » est souvent mal lu ou perdu.
 */
const SANS_VOIE_RE = new RegExp(
  `${AVANT}\\d{1,6}[A-Za-z]?,[ \\u00A0]+(?:${MOT_RUE})(?:[ \\u00A0]+(?:${MOT_RUE})){0,3}`,
  'gu',
);
const PROVINCE = /^(?:qc|québec|quebec|on|ontario|nb)(?![\p{L}])/iu;
const CODE_POSTAL = /^[A-Za-z]\d[A-Za-z][ \u00A0-]?\d[A-Za-z]\d(?![\p{L}\p{N}])/u;

/** Ce qui suit l'adresse : une ville (un à trois mots), une province ou un code postal ? */
function suiviDUnLieu(apres: string): boolean {
  const reste = apres.replace(/^[ \u00A0,(]+/, '');
  if (reste === apres && !/^\s/.test(apres)) return false;
  if (PROVINCE.test(reste) || CODE_POSTAL.test(reste)) return true;
  const mots = reste.split(/[ \u00A0,()]+/).slice(0, 3);
  for (let n = mots.length; n >= 1; n--) if (estLieu(mots.slice(0, n).join(' '))) return true;
  return false;
}

/** Initiales d'un nom de voie : « L-F », « J.-B. », « L.-P. » (boulevard Louis-Fréchette…). */
const INITIALES = /^\d{1,6}[A-Za-z]?,[ \u00A0]+\p{Lu}\.?-\p{Lu}\.?(?![\p{L}])/u;

function sansVoie(texte: string): Entite[] {
  const trouvees: Entite[] = [];
  for (const m of texte.matchAll(SANS_VOIE_RE)) {
    // « 4536, L-F Tremblay » : des initiales suffisent, avec le mot suivant comme nom de voie.
    if (INITIALES.test(m[0])) {
      const deux = /^\S+,[ \u00A0]+\S+(?:[ \u00A0]+[\p{L}'’\-]+)?/u.exec(m[0])![0];
      trouvees.push(entiteAdresse(texte, m.index, m.index + deux.length, 'sans-voie'));
      continue;
    }
    // Plus court au plus long : l'adresse s'arrête juste avant le lieu.
    const mots = [...m[0].matchAll(/[ \u00A0]+/g)].map((x) => m.index + x.index).slice(1);
    const fins = [...mots, m.index + m[0].length];
    for (const fin of fins) {
      // Le lieu peut aussi commencer la ligne suivante (adresse sur deux lignes).
      const finLigne = texte.indexOf('\n', fin);
      const ligneSuivante =
        finLigne === -1
          ? ''
          : texte.slice(
              finLigne + 1,
              texte.indexOf('\n', finLigne + 1) === -1 ? texte.length : texte.indexOf('\n', finLigne + 1),
            );
      const reste = texte.slice(fin, finLigne === -1 ? texte.length : finLigne);
      const apres = reste.trim() === '' && ligneSuivante ? ` ${ligneSuivante}` : reste;
      const rue = texte.slice(m.index, fin).replace(/^[^,]*,[ \u00A0]+/, '');
      if (estJamais(rue) || !/\p{L}{2}|\p{L}-\p{L}/u.test(rue)) break;
      if (suiviDUnLieu(apres)) {
        trouvees.push(entiteAdresse(texte, m.index, fin, 'sans-voie'));
        break;
      }
    }
  }
  return trouvees;
}

export const adresses: Detecteur = {
  type: 'ADRESSE',
  detecter(texte) {
    const trouvees: Entite[] = [];
    for (const m of texte.matchAll(ADRESSE_RE)) {
      let fin = sansVille(texte, m.index, m.index + m[0].length);
      // Point final de phrase, sauf après une abréviation de voie ou d'unité (« Blvd. », « app. ») ou une initiale (« E. »).
      const valeur = texte.slice(m.index, fin);
      if (/\p{L}{2}\.$/u.test(valeur) && !ABREVIATION_FINALE.test(valeur)) fin--;
      if (fin > m.index) trouvees.push(entiteAdresse(texte, m.index, fin));
    }
    trouvees.push(...sansVoie(texte));
    for (const c of cellulesDeTableaux(texte)) {
      const valeur = texte.slice(c.debut, c.fin);
      if (estEnteteAdresse(c.entete) && /[\p{L}\p{N}]/u.test(valeur) && !estJamais(valeur))
        trouvees.push(entiteAdresse(texte, c.debut, c.fin, 'colonne'));
    }
    return trouvees;
  },
};
