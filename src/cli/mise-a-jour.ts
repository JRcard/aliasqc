import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dossierAliasqc } from './protection.ts';

/*
 * aliasqc s'installe depuis un clone Git (npm install -g .) : la commande pointe vers ce dossier. Une nouvelle
 * version, c'est un commit poussé sur GitHub. Le hook SessionStart fait un « git fetch » au plus une fois par
 * jour et compare la version de package.json sur la branche suivie à celle du poste. Il ne modifie jamais le
 * clone, se tait en cas d'erreur et ne bloque jamais Claude Code.
 */

const UN_JOUR = 24 * 60 * 60 * 1000;
const DELAI_FETCH = 8000;

/** Le dossier du clone : deux niveaux au-dessus de ce fichier (src/cli ou dist/cli). */
export const dossierSource = (): string => join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const cheminEtatMiseAJour = (): string =>
  process.env['ALIASQC_MISE_A_JOUR'] ?? join(dossierAliasqc(), 'mise-a-jour.json');

interface Etat {
  /** Date du dernier « git fetch » réussi ou tenté (ISO). */
  dernierFetch?: string;
}

function lireEtat(chemin: string): Etat {
  try {
    return JSON.parse(readFileSync(chemin, 'utf8')) as Etat;
  } catch {
    return {};
  }
}

function git(dossier: string, args: string[], timeout = 5000): { ok: boolean; sortie: string } {
  const r = spawnSync('git', ['-C', dossier, ...args], { encoding: 'utf8', timeout, windowsHide: true });
  return { ok: !r.error && r.status === 0, sortie: (r.stdout ?? '').trim() };
}

/** Compare deux versions « x.y.z » : positif si a est plus récente que b. */
export function comparerVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

const versionDe = (packageJson: string): string | undefined => {
  try {
    const v = (JSON.parse(packageJson) as { version?: unknown }).version;
    return typeof v === 'string' ? v : undefined;
  } catch {
    return undefined;
  }
};

export interface OptionsVerification {
  dossier?: string;
  etat?: string;
  maintenant?: Date;
}

export interface Disponible {
  locale: string;
  distante: string;
}

/** Une version plus récente sur la branche suivie, ou undefined (à jour, pas un clone, hors ligne…). */
export function verifierMiseAJour(o: OptionsVerification = {}): Disponible | undefined {
  const dossier = o.dossier ?? dossierSource();
  const cheminEtat = o.etat ?? cheminEtatMiseAJour();
  const maintenant = o.maintenant ?? new Date();
  if (!existsSync(join(dossier, '.git'))) return undefined;
  const locale = versionDe(readFileSync(join(dossier, 'package.json'), 'utf8'));
  if (!locale) return undefined;

  const etat = lireEtat(cheminEtat);
  const dernier = etat.dernierFetch ? Date.parse(etat.dernierFetch) : NaN;
  if (Number.isNaN(dernier) || maintenant.getTime() - dernier >= UN_JOUR) {
    git(dossier, ['fetch', '--quiet'], DELAI_FETCH);
    try {
      mkdirSync(dirname(cheminEtat), { recursive: true });
      writeFileSync(cheminEtat, JSON.stringify({ ...etat, dernierFetch: maintenant.toISOString() }) + '\n');
    } catch {
      // Sans état, on refera le fetch à la prochaine session : pas grave.
    }
  }

  const distant = git(dossier, ['show', '@{upstream}:package.json']);
  const distante = distant.ok ? versionDe(distant.sortie) : undefined;
  if (!distante || comparerVersions(distante, locale) <= 0) return undefined;
  return { locale, distante };
}

/** Sortie du hook SessionStart : un contexte pour Claude et un message pour l'utilisateur, ou rien. */
export function sortieHookMiseAJour(d: Disponible | undefined): string {
  if (!d) return '';
  const texte = `aliasqc ${d.distante} est disponible (installée : ${d.locale}). Pour mettre à jour : « aliasqc mettre-a-jour » dans un terminal, puis redémarrer Claude Code.`;
  return JSON.stringify({
    systemMessage: texte,
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: `${texte} Signale-le à l'utilisateur au début de ta première réponse, en une ligne.`,
    },
  });
}

/** Une étape de la mise à jour, affichée dans le terminal. */
function etape(dossier: string, commande: string, args: string[]): void {
  process.stderr.write(`> ${commande} ${args.join(' ')}\n`);
  const r = spawnSync(commande, args, {
    cwd: dossier,
    stdio: ['ignore', 'inherit', 'inherit'],
    shell: process.platform === 'win32',
  });
  if (r.error || r.status !== 0) throw new Error(`échec de « ${commande} ${args.join(' ')} »`);
}

/**
 * git pull (avance rapide seulement), npm install, npm run build, dans le clone. Refuse un clone qui a des
 * modifications non commitées : la mise à jour ne doit rien écraser.
 */
export function mettreAJour(o: { dossier?: string; etat?: string } = {}): { avant: string; apres: string } {
  const dossier = o.dossier ?? dossierSource();
  if (!existsSync(join(dossier, '.git')))
    throw new Error(`${dossier} n'est pas un clone Git : réinstallez aliasqc depuis son dépôt (voir le README).`);
  const lireVersion = () => versionDe(readFileSync(join(dossier, 'package.json'), 'utf8')) ?? '?';
  const avant = lireVersion();
  const statut = git(dossier, ['status', '--porcelain', '--untracked-files=no']);
  if (!statut.ok) throw new Error(`git ne répond pas dans ${dossier}.`);
  if (statut.sortie !== '')
    throw new Error(`${dossier} a des modifications non commitées : commitez-les ou annulez-les avant la mise à jour.`);
  etape(dossier, 'git', ['pull', '--ff-only']);
  etape(dossier, 'npm', ['install']);
  etape(dossier, 'npm', ['run', 'build']);
  try {
    writeFileSync(o.etat ?? cheminEtatMiseAJour(), JSON.stringify({ dernierFetch: new Date().toISOString() }) + '\n');
  } catch {
    // facultatif
  }
  return { avant, apres: lireVersion() };
}
