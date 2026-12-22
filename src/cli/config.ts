import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface Config {
  /** Faux : pas de modèle, détection des noms par dictionnaire et règles seulement (niveau 1). */
  modele?: boolean;
  /**
   * Fichier au masquage jugé insuffisant : « avertir » (défaut : livré avec ses suspects masqués, et un
   * avertissement) ou « refuser » (l'utilisateur seul l'autorise). Se change par « aliasqc controle ».
   */
  controle?: 'refuser' | 'avertir';
}

export const cheminConfig = (): string => process.env['ALIASQC_CONFIG'] ?? join(homedir(), '.aliasqc', 'config.json');

export function lireConfig(): Config {
  const chemin = cheminConfig();
  if (!existsSync(chemin)) return {};
  try {
    return JSON.parse(readFileSync(chemin, 'utf8')) as Config;
  } catch {
    return {};
  }
}

export function ecrireConfig(config: Config): void {
  const chemin = cheminConfig();
  mkdirSync(dirname(chemin), { recursive: true });
  writeFileSync(chemin, JSON.stringify({ ...lireConfig(), ...config }, null, 2) + '\n');
}

/** Le modèle est actif sauf si l'option, la variable ALIASQC_MODELE=0 ou la configuration le coupe. */
export function modeleActif(sansModele?: boolean): boolean {
  if (sansModele) return false;
  if (process.env['ALIASQC_MODELE'] === '0') return false;
  return lireConfig().modele !== false;
}
