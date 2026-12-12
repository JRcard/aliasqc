/**
 * Au-delà, la réponse est coupée : Claude Code limite une réponse d'outil (environ 25 000 jetons de modèle),
 * et les jetons aliasqc et les nombres en consomment beaucoup.
 */
export const LIMITE_CARACTERES = 40_000;

export interface OptionsExtrait {
  /** Nom d'une feuille Excel (tel qu'affiché, jetons compris). */
  feuille?: string;
  /** PDF : pages à lire, par exemple « 5 », « 10-20 » ou « 1,3,7-9 ». */
  pages?: string;
  /** Première et dernière ligne à afficher (1 = début), dans la feuille ou les pages choisies. */
  ligneDebut?: number;
  ligneFin?: number;
  /** Faux par défaut : les lignes vides ou à zéro d'une feuille Excel sont omises (avec une note). */
  inclureVides?: boolean;
  /** Excel : préfixe chaque ligne par son numéro de ligne Excel et donne la lettre de chaque colonne. */
  coordonnees?: boolean;
  /** Numéro de ligne Excel de chaque ligne du texte complet. */
  rangees?: readonly (number | undefined)[];
  limite?: number;
}

export interface Extrait {
  texte: string;
  /** Lignes d'information pour Claude (taille, feuilles, suite). */
  notes: string[];
  erreur?: string;
}

const ENTETE_FEUILLE = /^## Feuille : (.*)$/;
const ENTETE_PAGE = /^--- page (\d+)/;
/** Une ligne de feuille sans contenu utile : cellules vides, zéros, tirets. */
const VIDE_OU_ZERO = /^(?:[ \t]*(?:0+(?:[.,]0+)?|[-–—]|\$|0[.,]00 ?\$)?[ \t]*)*$/;

export function lettreColonne(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function pagesVoulues(spec: string): Set<number> | undefined {
  const res = new Set<number>();
  for (const morceau of spec.split(',')) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(morceau);
    if (!m) return undefined;
    const a = Number(m[1]);
    const b = Number(m[2] ?? m[1]);
    for (let p = Math.min(a, b); p <= Math.max(a, b); p++) res.add(p);
  }
  return res;
}

/** Plages compactes : [3,4,5,9] → « 3 à 5, 9 ». */
function plages(nums: number[]): string {
  const res: string[] = [];
  for (let i = 0; i < nums.length;) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j]! + 1) j++;
    res.push(i === j ? `${nums[i]}` : `${nums[i]} à ${nums[j]}`);
    i = j + 1;
  }
  return res.join(', ');
}

/** Choisit une feuille, des pages et une plage de lignes dans le texte déjà masqué, puis coupe à la limite. */
export function extraire(texte: string, o: OptionsExtrait = {}): Extrait {
  const limite = o.limite ?? LIMITE_CARACTERES;
  const toutes = texte.split('\n');
  // Indices des lignes retenues dans le texte complet (pour garder la numérotation Excel).
  let indices = toutes.map((_, i) => i);
  const notes: string[] = [];

  const feuilles = toutes.map((l) => ENTETE_FEUILLE.exec(l)?.[1]).filter((f): f is string => f !== undefined);
  if (o.feuille !== undefined) {
    const debut = toutes.findIndex(
      (l) => ENTETE_FEUILLE.exec(l)?.[1]?.trim().toLowerCase() === o.feuille!.trim().toLowerCase(),
    );
    if (debut === -1)
      return {
        texte: '',
        notes,
        erreur: `Feuille introuvable : « ${o.feuille} ». Feuilles : ${feuilles.join(', ') || '(aucune)'}.`,
      };
    const suivante = toutes.findIndex((l, i) => i > debut && ENTETE_FEUILLE.test(l));
    indices = indices.slice(debut, suivante === -1 ? undefined : suivante);
    while (indices.length > 0 && toutes[indices.at(-1)!]!.trim() === '') indices.pop();
  } else if (feuilles.length > 1) {
    notes.push(`Feuilles : ${feuilles.join(', ')}. Option « feuille » pour n'en lire qu'une.`);
  }

  const nbPages = toutes.filter((l) => ENTETE_PAGE.test(l)).length;
  if (o.pages !== undefined) {
    const voulues = pagesVoulues(o.pages);
    if (!voulues)
      return { texte: '', notes, erreur: `Pages illisibles : « ${o.pages} ». Exemples : 5, 10-20, 1,3,7-9.` };
    let page = 0;
    indices = indices.filter((i) => {
      const m = ENTETE_PAGE.exec(toutes[i]!);
      if (m) page = Number(m[1]);
      return voulues.has(page);
    });
    if (indices.length === 0) return { texte: '', notes, erreur: `Aucune de ces pages : le document en a ${nbPages}.` };
  } else if (nbPages > 10) {
    notes.push(`${nbPages} pages. Option « pages » (par exemple 10-20) pour n'en lire qu'une partie.`);
  }

  // Lignes vides ou à zéro des feuilles Excel : omises, numérotation conservée.
  if (!o.inclureVides && feuilles.length > 0) {
    let dansFeuille = false;
    const omises: number[] = [];
    indices = indices.filter((i) => {
      const l = toutes[i]!;
      if (ENTETE_FEUILLE.test(l)) dansFeuille = true;
      else if (dansFeuille && l !== '' && l.includes('\t') && VIDE_OU_ZERO.test(l)) {
        omises.push(i + 1);
        return false;
      }
      return true;
    });
    if (omises.length > 0)
      notes.push(
        `${omises.length} ligne(s) vide(s) ou à zéro omise(s) (lignes ${plages(omises)}). Option « inclure_vides » pour les voir.`,
      );
  }

  const total = indices.length;
  const debut = Math.max(1, Math.floor(o.ligneDebut ?? 1));
  const fin = Math.min(total, Math.floor(o.ligneFin ?? total));
  if (total === 0) return { texte: '', notes };
  if (debut > total) return { texte: '', notes, erreur: `Ligne ${debut} au-delà de la fin (${total} lignes).` };

  const prefixe = (i: number) => {
    if (!o.coordonnees) return '';
    const r = o.rangees?.[i];
    return r === undefined ? '' : `${r}│`;
  };
  if (o.coordonnees && o.rangees) {
    // Lettres de colonnes, d'après la première ligne d'en-tête (après le titre de feuille).
    const premiere = indices.find((i) => o.rangees![i] !== undefined && toutes[i]!.includes('\t'));
    if (premiere !== undefined) {
      const cellules = toutes[premiere]!.split('\t')
        .map((c, j) => (c.trim() ? `${lettreColonne(j)}=${c.trim()}` : ''))
        .filter(Boolean);
      notes.push(
        `Coordonnées : chaque ligne commence par son numéro de ligne Excel (« 12│ »). Colonnes : ${cellules.join(', ')}.`,
      );
    }
  }

  const choisies: string[] = [];
  let taille = 0;
  let derniere = debut - 1;
  for (let k = debut - 1; k < fin; k++) {
    const i = indices[k]!;
    let l = prefixe(i) + toutes[i]!;
    if (l.length > limite) {
      notes.push(`Ligne ${k + 1} très longue : coupée à ${limite} caractères.`);
      l = l.slice(0, limite);
    }
    if (taille + l.length + 1 > limite && choisies.length > 0) break;
    choisies.push(l);
    taille += l.length + 1;
    derniere = k + 1;
  }

  if (debut > 1 || derniere < total) notes.push(`Lignes ${debut} à ${derniere} sur ${total}.`);
  if (derniere < fin) {
    const memes = [o.feuille !== undefined ? 'la même feuille' : '', o.pages !== undefined ? 'les mêmes pages' : '']
      .filter(Boolean)
      .join(' et ');
    notes.push(
      `Réponse coupée (limite de taille). Suite : rappelle « lire » avec ligne_debut=${derniere + 1}${memes ? ` et ${memes}` : ''}.`,
    );
  }
  return { texte: choisies.join('\n'), notes };
}
