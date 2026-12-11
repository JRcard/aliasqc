import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { detecter, detecteurs, normaliser } from '../core/index.ts';
import type { Entite } from '../core/index.ts';
import { resoudreChemin } from './chemins.ts';
import { DOCUMENTS, estBinaire } from './extraire.ts';

/** Nom complet de l'outil MCP vu par Claude Code. */
export const OUTIL_LIRE = 'mcp__voile__lire';

/**
 * Code source et configuration : on n'y cherche que les identifiants (NAS, courriel…), pas les noms.
 * Sinon chaque prénom dans un test ou un commentaire enverrait le fichier vers voile.
 */
const CODE = new Set(
  '.ts .tsx .js .jsx .mjs .cjs .py .rb .php .java .kt .go .rs .c .h .cpp .hpp .cs .swift .sh .bash .zsh .fish .ps1 .lua .vue .svelte .astro .css .scss .html .htm .xml .yaml .yml .toml .ini .conf .json .lock .sql .graphql .gradle'.split(' '),
);

/** Au-delà, on ne lit pas le fichier : le hook doit rester rapide. */
const TAILLE_MAX = 5 * 1024 * 1024;

export interface ReponseHook {
  /** JSON à écrire sur la sortie standard, s'il y a une décision. */
  sortie?: object;
  /** Message pour la sortie d'erreur (avertissement non bloquant). */
  erreur?: string;
  code: number;
}

interface EvenementHook {
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: { file_path?: string };
}

function resumeParType(entites: Entite[]): string {
  const compte = new Map<string, number>();
  for (const e of entites) compte.set(e.type, (compte.get(e.type) ?? 0) + 1);
  return [...compte].map(([type, n]) => `${n} ${type}`).join(', ');
}

function lireFichierTexte(chemin: string): string | undefined {
  if (!existsSync(chemin)) return undefined;
  const infos = statSync(chemin);
  if (!infos.isFile() || infos.size > TAILLE_MAX) return undefined;
  const octets = readFileSync(chemin);
  return estBinaire(octets) ? undefined : octets.toString('utf8');
}

/** Refuse la lecture et dit à Claude de passer par l'outil voile (la raison d'un « deny » est montrée à Claude). */
const rediriger = (raison: string): ReponseHook => ({
  code: 0,
  sortie: {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `voile : ${raison} Lis-le avec l'outil ${OUTIL_LIRE} : les renseignements personnels y seront remplacés par des jetons.`,
    },
  },
});

/**
 * Hook PreToolUse sur Read : aiguille vers voile les documents et les fichiers sensibles.
 * Tout le reste (votre code, un fichier propre) est lu normalement.
 */
export function traiterEvenement(brut: string): ReponseHook {
  let ev: EvenementHook;
  try {
    ev = JSON.parse(brut) as EvenementHook;
  } catch {
    return { code: 1, erreur: 'voile hook : entrée JSON illisible, rien n’a été vérifié.' };
  }
  if (ev.hook_event_name !== 'PreToolUse' || ev.tool_name !== 'Read') return { code: 0 };

  const demande = ev.tool_input?.file_path;
  if (!demande) return { code: 0 };
  const chemin = resoudreChemin(demande); // même résolution des accents que l'outil voile
  if (!existsSync(chemin)) return { code: 0 };

  if (DOCUMENTS.has(extname(chemin).toLowerCase())) {
    return rediriger(`« ${basename(chemin)} » est un document (PDF, Word ou Excel).`);
  }

  const texte = lireFichierTexte(chemin);
  if (texte === undefined) return { code: 0 };
  const estCode = CODE.has(extname(chemin).toLowerCase());
  const entites = detecter(normaliser(texte), estCode ? { detecteurs: detecteurs.IDENTIFIANTS } : {}).filter(
    (e) => !estCode || e.type !== 'PERSONNE', // dans le code, un nom tiré d'un courriel de test ne compte pas
  );
  if (entites.length === 0) return { code: 0 };
  return rediriger(`« ${basename(chemin)} » contient des renseignements personnels (${resumeParType(entites)}).`);
}
