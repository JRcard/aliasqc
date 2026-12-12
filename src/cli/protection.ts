// Ce que Claude ne doit jamais lire : les fichiers internes d’aliasqc, qui contiennent les vraies valeurs.
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { cheminCoffre } from './coffre-fichier.ts';

/** Dossier des données d’aliasqc : coffre, coffres de projets, réglages, liste « jamais », modèles. */
export const dossierAliasqc = (): string => join(homedir(), '.aliasqc');

const pourComparer = (chemin: string): string => {
  const absolu = resolve(chemin);
  return process.platform === 'win32' ? absolu.toLowerCase() : absolu;
};

const dedans = (chemin: string, dossier: string): boolean => {
  const rel = relative(dossier, chemin);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

/**
 * Fichier interne d’aliasqc : tout ~/.aliasqc, et le coffre où qu'il soit (avec ses fichiers de verrou et
 * temporaires). `coffres` : d'autres coffres en usage (option --coffre).
 */
export function appartientAAliasqc(chemin: string, coffres: readonly string[] = []): boolean {
  const c = pourComparer(chemin);
  if (dedans(c, pourComparer(dossierAliasqc()))) return true;
  return [cheminCoffre(), ...coffres].map(pourComparer).some((coffre) => c === coffre || c.startsWith(coffre + '.'));
}

/** Contenu d'un coffre (table jeton ↔ vraie valeur), même rangé ailleurs ou renommé. */
export const ressembleAUnCoffre = (texte: string): boolean =>
  /"entrees"\s*:\s*\[/.test(texte) && /"jeton"\s*:\s*"\[[A-Z][A-Z0-9_]*_\d+\]"/.test(texte);
