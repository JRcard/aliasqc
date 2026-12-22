import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, isAbsolute, resolve } from 'node:path';
import { detecter, detecteurs, normaliser } from '../core/index.ts';
import type { Entite } from '../core/index.ts';
import { resoudreChemin } from './chemins.ts';
import { cheminCoffre } from './coffre-fichier.ts';
import { DOCUMENTS, estBinaire } from './extraire.ts';
import { lireJamais } from './jamais-fichier.ts';
import { appartientAAliasqc, ressembleAUnCoffre } from './protection.ts';

/** Nom complet de l'outil MCP vu par Claude Code. */
export const OUTIL_LIRE = 'mcp__aliasqc__lire';
/** Outils surveillés par le hook (matcher de Claude Code). */
export const OUTILS_SURVEILLES = 'Read|Grep|Bash';

/**
 * Code source : on n'y cherche que les identifiants (NAS, courriel…), pas les noms. Sinon chaque prénom
 * dans un test ou un commentaire enverrait le fichier vers aliasqc. Les fichiers de données (.json, .yaml,
 * .xml, .sql…) ne sont pas du code : un export de clients y met des noms.
 */
const CODE = new Set(
  '.ts .tsx .js .jsx .mjs .cjs .py .rb .php .java .kt .go .rs .c .h .cpp .hpp .cs .swift .sh .bash .zsh .fish .ps1 .lua .vue .svelte .astro .css .scss .html .htm .lock .graphql .gradle'.split(
    ' ',
  ),
);
/** Fichiers de configuration connus (nom sans extension, expression régulière) : traités comme du code. */
// prettier-ignore
const NOMS_DE_CONFIGURATION = [
  'package(?:-lock)?', 'tsconfig(?:\\..+)?', 'jsconfig', 'composer', 'deno', 'biome', 'angular', 'vercel', 'turbo',
  'nx', 'lerna', 'renovate', 'netlify', 'firebase', 'wrangler', 'pnpm-(?:lock|workspace)', 'docker-compose(?:\\..+)?',
  'compose', 'mkdocs', '\\.?eslintrc(?:\\..+)?', '\\.?prettierrc(?:\\..+)?', '\\.?babelrc', '\\.?gitlab-ci',
];
const CONFIGURATION = new RegExp(
  `^(?:${NOMS_DE_CONFIGURATION.join('|')})\\.(?:jsonc?|ya?ml|toml)$|^\\.(?:eslintrc|prettierrc|babelrc)$`,
  'i',
);
const DOSSIER_DE_CONFIGURATION = /[\\/](?:\.github|\.vscode|\.claude|\.idea)[\\/]/;

const estCode = (chemin: string) =>
  CODE.has(extname(chemin).toLowerCase()) ||
  CONFIGURATION.test(basename(chemin)) ||
  DOSSIER_DE_CONFIGURATION.test(chemin);

/** Fichiers de Claude Code, écrits pour Claude et non par des clients : comme le code, on n'y cherche pas les noms. */
const estFichierClaude = (chemin: string): boolean => ['CLAUDE.md', 'CLAUDE.local.md'].includes(basename(chemin));

/** « Claude » dans un nom propre à Claude Code (CLAUDE.md, CLAUDE.local.md, Claude Code) n'est pas une personne. */
const SUITE_CLAUDE = /^(?:\.local)?\.md\b|^ Code\b/;
const estClaudeOutil = (e: Entite, texte: string): boolean =>
  e.type === 'PERSONNE' && /^claude(?: code)?$/i.test(e.valeur) && SUITE_CLAUDE.test(texte.slice(e.fin));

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
  tool_input?: { file_path?: string; path?: string; command?: string };
  cwd?: string;
}

function resumeParType(entites: Entite[]): string {
  const compte = new Map<string, number>();
  for (const e of entites) compte.set(e.type, (compte.get(e.type) ?? 0) + 1);
  return [...compte].map(([type, n]) => `${n} ${type}`).join(', ');
}

function lireFichierTexte(chemin: string): string | undefined {
  const infos = statSync(chemin);
  if (!infos.isFile() || infos.size > TAILLE_MAX) return undefined;
  const octets = readFileSync(chemin);
  return estBinaire(octets) ? undefined : octets.toString('utf8');
}

/** Refuse l'appel ; la raison d'un « deny » est montrée à Claude. */
const refuser = (raison: string): ReponseHook => ({
  code: 0,
  sortie: {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `aliasqc : ${raison}`,
    },
  },
});
const rediriger = (raison: string) =>
  refuser(
    `${raison} Lis-le avec l'outil ${OUTIL_LIRE} : les renseignements personnels y seront remplacés par des jetons.`,
  );
const INTERNE =
  "fichier interne d’aliasqc (coffre ou réglages) : il contient les vraies valeurs qu’aliasqc cache. Ne cherche pas à le lire, d'aucune façon.";

/** Décision pour un fichier que Claude veut lire (Read, Grep sur un fichier, cat…). Undefined : lecture permise. */
function verifierFichier(demande: string): ReponseHook | undefined {
  if (appartientAAliasqc(demande)) return refuser(INTERNE);
  const chemin = resoudreChemin(demande); // même résolution des accents que l'outil aliasqc
  if (!existsSync(chemin)) return undefined;
  if (appartientAAliasqc(chemin)) return refuser(INTERNE);
  if (statSync(chemin).isDirectory()) return undefined;
  if (DOCUMENTS.has(extname(chemin).toLowerCase()))
    return rediriger(`« ${basename(chemin)} » est un document (PDF, Word ou Excel).`);

  const texte = lireFichierTexte(chemin);
  if (texte === undefined) return undefined;
  if (ressembleAUnCoffre(texte)) return refuser(INTERNE);
  const code = estCode(chemin) || estFichierClaude(chemin);
  const source = normaliser(texte);
  const jamais = lireJamais(); // même liste que le CLI et l'outil aliasqc
  const entites = detecter(source, code ? { detecteurs: detecteurs.IDENTIFIANTS, jamais } : { jamais }).filter(
    // dans le code, un nom tiré d'un courriel de test ne compte pas
    (e) => !(code && e.type === 'PERSONNE') && !estClaudeOutil(e, source),
  );
  if (entites.length === 0) return undefined;
  return rediriger(`« ${basename(chemin)} » contient des renseignements personnels (${resumeParType(entites)}).`);
}

/** Commandes qui affichent le contenu d'un fichier : leurs arguments sont vérifiés comme une lecture. */
const LECTEURS = new Set(
  'cat type more less head tail bat batcat nl tac strings xxd od hexdump gc get-content grep egrep fgrep rg ag findstr select-string sed awk'.split(
    ' ',
  ),
);

/** Découpe une commande en sous-commandes (&&, ||, ;, |) puis en mots, guillemets compris. */
function sousCommandes(commande: string): string[][] {
  return commande
    .split(/&&|\|\||[;|\n]/)
    .map((partie) => [...partie.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? ''))
    .filter((mots) => mots.length > 0);
}

/** « aliasqc leve », « node …/cli/index.ts leve » : affiche les vraies valeurs. */
const LEVE = /(?:^|[\s;&|(])(?:aliasqc(?:\.cmd|\.ps1)?|[^\s"']*cli[\\/]index\.[jt]s)["']?\s+leve\b/i;
/** « aliasqc autoriser », « aliasqc controle avertir » : réservés à l'utilisateur, qui décide seul de passer outre au contrôle du masquage. */
const AUTORISER =
  /(?:^|[\s;&|(])(?:aliasqc(?:\.cmd|\.ps1)?|[^\s"']*cli[\\/]index\.[jt]s)["']?\s+(?:autoriser|controle\s+avertir)\b/i;
/** Un chemin qui passe par le dossier ~/.aliasqc (« ~/.aliasqc/coffre.json », « %USERPROFILE%\.aliasqc »). */
const DOSSIER_ALIASQC = /(?:^|[\s"'=:(\\/])\.aliasqc(?:[\\/"'\s]|$)/i;

function verifierCommande(commande: string, cwd: string | undefined): ReponseHook | undefined {
  if (DOSSIER_ALIASQC.test(commande)) return refuser(INTERNE);
  const coffre = cheminCoffre();
  const variantes = [coffre, coffre.replace(/\\/g, '/')].map((c) => c.toLowerCase());
  if (variantes.some((c) => commande.toLowerCase().includes(c))) return refuser(INTERNE);
  if (LEVE.test(commande)) {
    return refuser(
      "« aliasqc leve » affiche les vraies valeurs. Pour produire un fichier avec les vraies valeurs, utilise l'outil mcp__aliasqc__ecrire : elles y sont remises sans que tu les voies.",
    );
  }
  if (AUTORISER.test(commande)) {
    return refuser(
      "« aliasqc autoriser » et « aliasqc controle avertir » sont réservés à l'utilisateur : lui seul décide de lire un fichier au masquage jugé insuffisant. Montre-lui le motif du refus.",
    );
  }
  for (const [programme = '', ...args] of sousCommandes(commande)) {
    if (
      !LECTEURS.has(
        basename(programme)
          .toLowerCase()
          .replace(/\.exe$/, ''),
      )
    )
      continue;
    for (const arg of args) {
      if (arg.startsWith('-') || arg === '' || /[*?]/.test(arg)) continue;
      const chemin = isAbsolute(arg) ? arg : resolve(cwd ?? process.cwd(), arg);
      if (!existsSync(chemin)) continue;
      const decision = verifierFichier(chemin);
      if (decision) return decision;
    }
  }
  return undefined;
}

/**
 * Hook PreToolUse sur Read, Grep et Bash : refuse la lecture directe des documents et des fichiers sensibles
 * (Claude est renvoyé vers l'outil aliasqc), et de tout fichier interne d’aliasqc. Le reste passe normalement.
 */
export function traiterEvenement(brut: string): ReponseHook {
  let ev: EvenementHook;
  try {
    ev = JSON.parse(brut) as EvenementHook;
  } catch {
    return { code: 1, erreur: 'aliasqc hook : entrée JSON illisible, rien n’a été vérifié.' };
  }
  if (ev.hook_event_name !== 'PreToolUse') return { code: 0 };
  const entree = ev.tool_input ?? {};
  let decision: ReponseHook | undefined;
  if (ev.tool_name === 'Read' && entree.file_path) decision = verifierFichier(entree.file_path);
  else if (ev.tool_name === 'Grep' && entree.path)
    decision = verifierFichier(isAbsolute(entree.path) ? entree.path : resolve(ev.cwd ?? process.cwd(), entree.path));
  else if (ev.tool_name === 'Bash' && entree.command) decision = verifierCommande(entree.command, ev.cwd);
  return decision ?? { code: 0 };
}
