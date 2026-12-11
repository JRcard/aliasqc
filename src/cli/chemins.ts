import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, parse, resolve, sep } from 'node:path';

/**
 * Retrouve un fichier dont le nom a des accents écrits autrement : « é » en un caractère (NFC, Linux,
 * Windows) ou en deux (NFD, fichiers venus d'un Mac). Essaie les deux formes, puis compare chaque
 * dossier du chemin, un à un. Renvoie le chemin réel, ou le chemin d'origine s'il est introuvable.
 */
export function resoudreChemin(chemin: string): string {
  const absolu = resolve(chemin);
  if (existsSync(absolu)) return absolu;
  for (const forme of ['NFC', 'NFD'] as const) {
    const essai = absolu.normalize(forme);
    if (existsSync(essai)) return essai;
  }

  const { root } = parse(absolu);
  let courant = root;
  for (const segment of absolu.slice(root.length).split(sep).filter(Boolean)) {
    const direct = join(courant, segment);
    if (existsSync(direct)) {
      courant = direct;
      continue;
    }
    let entrees: string[];
    try {
      entrees = readdirSync(courant);
    } catch {
      return absolu;
    }
    const trouve = entrees.find((e) => e.normalize('NFC') === segment.normalize('NFC'));
    if (!trouve) return absolu;
    courant = join(courant, trouve);
  }
  return courant;
}

/** Pour un fichier à créer : le dossier parent est résolu, le nom de fichier garde sa forme. */
export const resoudreDestination = (chemin: string): string => {
  const absolu = resolve(chemin);
  return join(resoudreChemin(dirname(absolu)), absolu.slice(dirname(absolu).length + 1));
};
