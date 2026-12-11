import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { Coffre } from '../core/index.ts';

export function cheminCoffre(option?: string): string {
  return option ?? process.env['VOILE_COFFRE'] ?? join(homedir(), '.voile', 'coffre.json');
}

export function lireCoffre(chemin: string): Coffre | undefined {
  if (!existsSync(chemin)) return undefined;
  return Coffre.depuisJSON(JSON.parse(readFileSync(chemin, 'utf8')));
}

export function ecrireCoffre(chemin: string, coffre: Coffre): void {
  mkdirSync(dirname(chemin), { recursive: true, mode: 0o700 });
  writeFileSync(chemin, JSON.stringify(coffre, null, 2) + '\n', { mode: 0o600 });
  chmodSync(chemin, 0o600); // sans effet sous Windows
}
