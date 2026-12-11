import { analyserTableaux, estColonneDeNoms, normaliser } from '../core/index.ts';
import type { Entite } from '../core/index.ts';
import { Annulation, signaler, type Suivi } from './suivi.ts';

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

/** Normalise le texte et, si demandé, lance le modèle. Sauf annulation, ne lève jamais d'erreur : repli sur le niveau 1. */
export async function analyser(texte: string, avecModele: boolean, suivi?: Suivi): Promise<Analyse> {
  const source = normaliser(texte);
  if (!avecModele) return { source, supplementaires: [] };
  try {
    const { detecterPersonnes } = await import('../modele/index.ts');
    const supplementaires = await detecterPersonnes(pourLeModele(source), {
      ...(suivi?.signal ? { signal: suivi.signal } : {}),
      progres: (fait, total) => signaler(suivi, 'Détection des noms par le modèle', fait, total),
    });
    return { source, supplementaires };
  } catch (err) {
    if (suivi?.signal?.aborted) throw new Annulation(); // une annulation n'est pas une panne du modèle
    const raison = err instanceof Error ? err.message.split('\n')[0] : String(err);
    return {
      source,
      supplementaires: [],
      avertissement: `modèle de détection des noms indisponible (${raison}) ; dictionnaire et règles seulement`,
    };
  }
}
