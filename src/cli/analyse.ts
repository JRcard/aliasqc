import { analyserTableaux, Coffre, estColonneDeNoms, normaliser, pose } from '../core/index.ts';
import type { Entite, ResultatPose } from '../core/index.ts';
import { lireJamais } from './jamais-fichier.ts';

export interface Analyse {
  /** Texte normalisé (positions des entités). */
  source: string;
  /** Noms trouvés par le modèle (vide au niveau 1). */
  supplementaires: Entite[];
  /** Pourquoi le modèle n'a pas servi, s'il devait servir. */
  avertissement?: string;
}

/** Deux mots à majuscule de suite : une cellule de notes qui peut contenir un nom (« Approuvé par Julie Roy »). */
const PEUT_CONTENIR_UN_NOM = /\p{Lu}[\p{Ll}'’\-]+[ \u00A0]+\p{Lu}[\p{Ll}'’\-]+/u;

/**
 * Ce que le modèle a besoin de lire : le texte hors tableau, et les cellules de notes. Les en-têtes et les
 * autres cellules sont remplacés par des espaces (positions inchangées) : dans un tableau, les colonnes de
 * noms sont déjà masquées par leur en-tête, et les autres n'acceptent pas un mot deviné. Sur une grosse
 * feuille, c'est la différence entre une demi-minute et une fraction de seconde.
 */
export function pourLeModele(source: string): string {
  const { cellules, entetes } = analyserTableaux(source);
  if (cellules.length === 0) return source;
  const sortie = source.split('');
  const effacer = (debut: number, fin: number) => {
    for (let i = debut; i < fin; i++) if (sortie[i] !== '\n') sortie[i] = ' ';
  };
  for (const e of entetes) effacer(e.debut, e.fin);
  for (const c of cellules) {
    const garder = !estColonneDeNoms(c.entete) && PEUT_CONTENIR_UN_NOM.test(source.slice(c.debut, c.fin));
    if (!garder) effacer(c.debut, c.fin);
  }
  return sortie.join('');
}

/** Normalise le texte et, si demandé, lance le modèle. Ne lève jamais d'erreur : repli sur le niveau 1. */
export async function analyser(texte: string, avecModele: boolean): Promise<Analyse> {
  const source = normaliser(texte);
  if (!avecModele) return { source, supplementaires: [] };
  try {
    const { detecterPersonnes } = await import('../modele/index.ts');
    return { source, supplementaires: await detecterPersonnes(pourLeModele(source)) };
  } catch (err) {
    const raison = err instanceof Error ? err.message.split('\n')[0] : String(err);
    return { source, supplementaires: [], avertissement: `modèle de détection des noms indisponible (${raison}) ; dictionnaire et règles seulement` };
  }
}

export async function poseComplete(
  texte: string,
  coffre: Coffre,
  avecModele: boolean,
  jamais: readonly string[] = lireJamais(),
): Promise<ResultatPose & { avertissement?: string }> {
  const a = await analyser(texte, avecModele);
  const r = pose(a.source, { coffre, supplementaires: a.supplementaires, jamais });
  return a.avertissement ? { ...r, avertissement: a.avertissement } : r;
}
