import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { OUTIL_LIRE, OUTILS_SURVEILLES } from './hook.ts';

type Reglages = {
  hooks?: Record<string, GroupeHook[]>;
  permissions?: { allow?: string[]; deny?: string[] } & Record<string, unknown>;
} & Record<string, unknown>;

interface GroupeHook {
  matcher?: string;
  hooks: { type: string; command: string; timeout?: number }[];
}

export interface OptionsInstallation {
  /** settings.json de Claude Code. */
  reglages: string;
  /** Commande qui lance aliasqc (par défaut « aliasqc »). */
  commande: string;
  /** Faux dans les tests : n'appelle pas « claude mcp ». */
  mcp: boolean;
  /** Vrai : ajoute aussi le hook qui refuse Read sur les documents et les fichiers sensibles. Faux par défaut. */
  hook?: boolean;
  /** Faux : pas de hook SessionStart qui signale une nouvelle version. Vrai par défaut. */
  verification?: boolean;
}

export function cheminReglages(option: string | undefined): string {
  return option ?? join(process.env['CLAUDE_CONFIG_DIR'] ?? join(homedir(), '.claude'), 'settings.json');
}

function lireReglages(chemin: string): Reglages {
  if (!existsSync(chemin)) return {};
  const contenu = readFileSync(chemin, 'utf8');
  return contenu.trim() === '' ? {} : (JSON.parse(contenu) as Reglages);
}

/**
 * Règles de refus appliquées par Claude Code lui-même (même sans hook) : les fichiers internes d’aliasqc
 * (coffre, réglages) ne se lisent ni ne se modifient avec les outils de fichiers, et « aliasqc leve », qui
 * affiche les vraies valeurs, ne se lance pas depuis le shell de Claude.
 */
export const REGLES_REFUS = [
  'Read(~/.aliasqc/**)',
  'Edit(~/.aliasqc/**)',
  'Bash(aliasqc leve)',
  'Bash(aliasqc leve *)',
  'Bash(aliasqc autoriser)',
  'Bash(aliasqc autoriser *)',
  'Bash(aliasqc controle avertir)',
];

const estAliasqc = (commande: string) =>
  /(^|[\s/\\])aliasqc(\.js|\.ts)?["']?\s+(hook|verifier-mise-a-jour)\b|cli[/\\]index\.(js|ts)["']?\s+(hook|verifier-mise-a-jour)\b/.test(
    commande,
  );

/** Retire tout ce qu’aliasqc a ajouté (hooks, permission) ; supprime ce qui devient vide. */
function retirer(reglages: Reglages): number {
  let retires = 0;
  for (const [evenement, groupes] of Object.entries(reglages.hooks ?? {})) {
    const restants = groupes
      .map((g) => {
        const hooks = g.hooks.filter((h) => !estAliasqc(h.command));
        retires += g.hooks.length - hooks.length;
        return { ...g, hooks };
      })
      .filter((g) => g.hooks.length > 0);
    if (restants.length > 0) reglages.hooks![evenement] = restants;
    else delete reglages.hooks![evenement];
  }
  if (reglages.hooks && Object.keys(reglages.hooks).length === 0) delete reglages.hooks;

  const permissions = reglages.permissions;
  if (permissions) {
    const avant = (permissions.allow?.length ?? 0) + (permissions.deny?.length ?? 0);
    if (permissions.allow) permissions.allow = permissions.allow.filter((p) => p !== OUTIL_LIRE);
    if (permissions.deny) permissions.deny = permissions.deny.filter((p) => !REGLES_REFUS.includes(p));
    retires += avant - (permissions.allow?.length ?? 0) - (permissions.deny?.length ?? 0);
    if (permissions.allow?.length === 0) delete permissions.allow;
    if (permissions.deny?.length === 0) delete permissions.deny;
    if (Object.keys(permissions).length === 0) delete reglages.permissions;
  }
  return retires;
}

function ecrire(chemin: string, reglages: Reglages): void {
  if (existsSync(chemin) && !existsSync(chemin + '.aliasqc.bak')) {
    writeFileSync(chemin + '.aliasqc.bak', readFileSync(chemin));
  }
  writeFileSync(chemin, JSON.stringify(reglages, null, 2) + '\n');
}

/** Lance « claude mcp … ». Renvoie un message d'erreur, ou undefined si tout va bien. */
function claudeMcp(args: string[]): string | undefined {
  const r = spawnSync('claude', ['mcp', ...args], { encoding: 'utf8', shell: process.platform === 'win32' });
  if (r.error) return `commande « claude » introuvable (${r.error.message})`;
  if (r.status !== 0) return (r.stderr || r.stdout).trim();
  return undefined;
}

export interface Rapport {
  lignes: string[];
  /** Commande à lancer à la main si l'enregistrement MCP a échoué. */
  aFaire?: string;
}

/**
 * Installe aliasqc dans Claude Code :
 * - le serveur MCP « aliasqc » (portée utilisateur) ;
 * - sur demande seulement (option hook), le hook PreToolUse sur Read qui aiguille les documents vers aliasqc ;
 * - la permission de lire avec aliasqc sans confirmation (la lecture masquée ne montre rien de sensible).
 */
export function installer(o: OptionsInstallation): Rapport {
  const reglages = lireReglages(o.reglages);
  retirer(reglages); // une réinstallation sans hook retire aussi celui d'avant
  if (o.hook) {
    reglages.hooks ??= {};
    (reglages.hooks['PreToolUse'] ??= []).push({
      matcher: OUTILS_SURVEILLES,
      hooks: [{ type: 'command', command: `${o.commande} hook`, timeout: 10 }],
    });
  }
  if (o.verification ?? true) {
    reglages.hooks ??= {};
    (reglages.hooks['SessionStart'] ??= []).push({
      matcher: 'startup',
      hooks: [{ type: 'command', command: `${o.commande} verifier-mise-a-jour`, timeout: 15 }],
    });
  }
  reglages.permissions ??= {};
  (reglages.permissions.allow ??= []).push(OUTIL_LIRE);
  (reglages.permissions.deny ??= []).push(...REGLES_REFUS);
  ecrire(o.reglages, reglages);

  const rapport: Rapport = {
    lignes: [
      `${o.hook ? 'Hook, permission et règles de refus ajoutés' : 'Permission et règles de refus ajoutées (sans hook de lecture)'} dans ${o.reglages}`,
      (o.verification ?? true)
        ? 'Nouvelle version signalée au début d’une session (un « git fetch » par jour au plus).'
        : 'Sans vérification des nouvelles versions.',
      `Claude ne peut pas lire ~/.aliasqc (coffre, réglages) avec ses outils de fichiers, ni lancer « aliasqc leve ».`,
    ],
  };
  if (!o.mcp) return rapport;

  const morceaux = o.commande.split(/\s+/).filter(Boolean);
  claudeMcp(['remove', '--scope', 'user', 'aliasqc']); // réinstallation : on ignore l'erreur si absent
  const erreur = claudeMcp(['add', '--scope', 'user', 'aliasqc', '--', ...morceaux, 'mcp']);
  if (erreur) {
    rapport.lignes.push(`Serveur MCP non enregistré : ${erreur}`);
    rapport.aFaire = `claude mcp add --scope user aliasqc -- ${o.commande} mcp`;
  } else {
    rapport.lignes.push('Serveur MCP « aliasqc » enregistré (portée utilisateur).');
  }
  return rapport;
}

export function desinstaller(o: Omit<OptionsInstallation, 'commande'>): Rapport {
  const rapport: Rapport = { lignes: [] };
  if (existsSync(o.reglages)) {
    const reglages = lireReglages(o.reglages);
    const n = retirer(reglages);
    if (n > 0) ecrire(o.reglages, reglages);
    rapport.lignes.push(
      n > 0 ? `${n} réglage(s) aliasqc retiré(s) de ${o.reglages}` : `Rien d’aliasqc dans ${o.reglages}`,
    );
  }
  if (o.mcp) {
    const erreur = claudeMcp(['remove', '--scope', 'user', 'aliasqc']);
    rapport.lignes.push(erreur ? `Serveur MCP : ${erreur}` : 'Serveur MCP « aliasqc » retiré.');
  }
  return rapport;
}
