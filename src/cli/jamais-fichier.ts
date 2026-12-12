import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** Liste personnelle de mots à ne jamais masquer comme nom ou entreprise : un par ligne, # pour un commentaire. */
export const cheminJamais = (): string => process.env['ALIASQC_JAMAIS'] ?? join(homedir(), '.aliasqc', 'jamais.txt');

export function lireJamais(): string[] {
  const chemin = cheminJamais();
  if (!existsSync(chemin)) return [];
  return readFileSync(chemin, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*/, '').trim())
    .filter(Boolean);
}

export function ajouterJamais(mot: string): void {
  const chemin = cheminJamais();
  mkdirSync(dirname(chemin), { recursive: true });
  if (!lireJamais().some((m) => m.toLowerCase() === mot.toLowerCase())) appendFileSync(chemin, mot + '\n');
}
