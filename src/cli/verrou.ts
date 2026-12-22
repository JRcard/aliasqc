// Le verrou du masquage : un fichier jugé « insuffisant » par le contrôle est livré avec un avertissement (mode
// « avertir », par défaut) ; en mode « refuser », il n'est ni lu ni copié, sauf si l'utilisateur l'a autorisé
// lui-même (le fichier ou son dossier), dans un terminal. Et les rapports du contrôle, sans aucune valeur.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { decrireRapport, type Controle, type LigneRapport, type Verdict } from '../core/index.ts';
import { lireConfig } from './config.ts';

export const cheminAutorisations = (): string =>
  process.env['ALIASQC_AUTORISATIONS'] ?? join(homedir(), '.aliasqc', 'autorisations.json');
export const cheminRapports = (): string =>
  process.env['ALIASQC_RAPPORTS'] ?? join(homedir(), '.aliasqc', 'rapports.jsonl');

const cleChemin = (chemin: string): string => {
  const absolu = resolve(chemin);
  return process.platform === 'win32' ? absolu.toLowerCase() : absolu;
};

/** Taille et date de modification : un fichier modifié après son autorisation est contrôlé de nouveau. */
export const empreinteFichier = (chemin: string): string => {
  const s = statSync(chemin);
  return `${s.size}:${s.mtimeMs}`;
};

/** Clé d'un fichier autorisé : l'empreinte de son chemin, jamais le chemin en clair (il peut nommer un client). */
const cleAutorisation = (chemin: string): string => createHash('sha256').update(cleChemin(chemin)).digest('hex');
const EMPREINTE_CHEMIN = /^[0-9a-f]{64}$/;

/** Un fichier (tant qu'il ne change pas) ou un dossier (tout ce qu'il contient, même modifié ou ajouté). */
type Autorisation = { empreinte: string; date: string } | { dossier: true; date: string };
type Autorisations = Record<string, Autorisation>;

function ecrireAutorisations(autorisations: Autorisations): void {
  const fichier = cheminAutorisations();
  mkdirSync(dirname(fichier), { recursive: true });
  writeFileSync(fichier, JSON.stringify(autorisations, null, 2) + '\n');
}

/** Les autorisations ; celles d'avant 0.4.1, rangées sous le chemin en clair, sont converties et réécrites. */
function lireAutorisations(): Autorisations {
  const chemin = cheminAutorisations();
  if (!existsSync(chemin)) return {};
  let donnees: unknown;
  try {
    donnees = JSON.parse(readFileSync(chemin, 'utf8'));
  } catch {
    return {};
  }
  if (typeof donnees !== 'object' || donnees === null || Array.isArray(donnees)) return {};
  const autorisations: Autorisations = {};
  let enClair = false;
  for (const [cle, valeur] of Object.entries(donnees as Autorisations)) {
    if (EMPREINTE_CHEMIN.test(cle)) autorisations[cle] = valeur;
    else {
      enClair = true;
      autorisations[cleAutorisation(cle)] = valeur;
    }
  }
  if (enClair) {
    try {
      ecrireAutorisations(autorisations);
    } catch {
      // Lecture seule ou disque plein : l'autorisation reste valable, la conversion se refera plus tard.
    }
  }
  return autorisations;
}

/** Autorisé par l'utilisateur : le fichier, pas modifié depuis, ou l'un des dossiers qui le contiennent. */
export function estAutorise(chemin: string): boolean {
  try {
    const autorisations = lireAutorisations();
    const a = autorisations[cleAutorisation(chemin)];
    if (a && 'empreinte' in a && a.empreinte === empreinteFichier(chemin)) return true;
    for (let d = dirname(resolve(chemin)); ; d = dirname(d)) {
      const ad = autorisations[cleAutorisation(d)];
      if (ad && 'dossier' in ad) return true;
      if (dirname(d) === d) return false;
    }
  } catch {
    return false;
  }
}

/** Autorise un fichier (jusqu'à sa prochaine modification) ou un dossier entier. */
export function autoriser(chemin: string): void {
  const autorisations = lireAutorisations();
  const date = new Date().toISOString();
  autorisations[cleAutorisation(chemin)] = statSync(chemin).isDirectory()
    ? { dossier: true, date }
    : { empreinte: empreinteFichier(chemin), date };
  ecrireAutorisations(autorisations);
}

/**
 * Ce qui laisse passer un fichier au masquage insuffisant : l'autorisation de l'utilisateur, ou le mode
 * « avertir » (par défaut ; config.json, « aliasqc controle ») ; sinon undefined, et le fichier est refusé.
 */
export type PasseOutre = 'autorise' | 'avertir';
export function passeOutre(chemin: string): PasseOutre | undefined {
  if (estAutorise(chemin)) return 'autorise';
  return lireConfig().controle === 'refuser' ? undefined : 'avertir';
}

/** Ligne d'avertissement d'un fichier insuffisant qu'on laisse passer (aucune valeur). */
export function lignePasseOutre(controle: Controle, passe: PasseOutre): string {
  return passe === 'autorise'
    ? `[aliasqc] Masquage jugé insuffisant (${controle.motif}) ; lecture autorisée par l'utilisateur.`
    : `[aliasqc] Attention : masquage jugé insuffisant (${controle.motif}). Mode « avertir » : le fichier est livré quand même, les suspects repérés sont masqués, mais d'autres renseignements peuvent rester visibles. Signale-le à l'utilisateur en une ligne.`;
}

/** Une entrée du journal des rapports. Jamais de valeur, jamais de chemin en clair (il peut nommer un client). */
export interface EntreeRapport {
  date: string;
  /** Empreinte du chemin (12 caractères) : reconnaît le même fichier d'un rapport à l'autre. */
  fichier: string;
  extension: string;
  caracteres: number;
  verdict: Verdict;
  motif?: string;
  signaux: LigneRapport[];
}

export function noterRapport(chemin: string, controle: Controle, caracteres: number): void {
  try {
    const entree: EntreeRapport = {
      date: new Date().toISOString(),
      fichier: createHash('sha256').update(cleChemin(chemin)).digest('hex').slice(0, 12),
      extension: extname(chemin).toLowerCase(),
      caracteres,
      verdict: controle.verdict,
      ...(controle.motif ? { motif: controle.motif } : {}),
      signaux: controle.rapport,
    };
    const fichier = cheminRapports();
    mkdirSync(dirname(fichier), { recursive: true });
    appendFileSync(fichier, JSON.stringify(entree) + '\n');
  } catch {
    // Un rapport qui ne s'écrit pas n'empêche jamais la lecture.
  }
}

export function lireRapports(): EntreeRapport[] {
  const chemin = cheminRapports();
  if (!existsSync(chemin)) return [];
  return readFileSync(chemin, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as EntreeRapport];
      } catch {
        return [];
      }
    });
}

/** Message de refus d'un fichier au masquage insuffisant (pour Claude : aucune valeur). */
export function messageRefus(chemin: string, controle: Controle): string {
  const forts = decrireRapport(controle.rapport);
  return (
    `aliasqc : masquage insuffisant, fichier non lu. ${controle.motif ?? ''}.\n` +
    (forts ? `Suspects repérés : ${forts}.\n` : '') +
    'Ne lis pas ce fichier autrement (ni Read, ni commande shell, ni autre outil, ni copie). ' +
    `Dis-le à l'utilisateur : lui seul peut le débloquer, dans un terminal, avec « aliasqc autoriser "${chemin}" » ` +
    '(ou son dossier ; les suspects repérés restent masqués), ou choisir le mode « aliasqc controle avertir », ' +
    "ou ajouter les mots en trop à sa liste « jamais ». Un correctif d'aliasqc est aussi une réponse."
  );
}

/** Lignes d'en-tête de « lire » sur le contrôle (aucune valeur). */
export function lignesControle(controle: Controle, passe: PasseOutre | undefined): string[] {
  const lignes: string[] = [];
  const forts = decrireRapport(controle.rapport);
  if (controle.verdict === 'insuffisant' && passe) lignes.push(lignePasseOutre(controle, passe));
  if (forts)
    lignes.push(
      `[aliasqc] Contrôle du masquage : ${controle.forts.length} renseignement(s) suspect(s) masqué(s) en plus ([SUSPECT_n]) : ${forts}.`,
    );
  else lignes.push('[aliasqc] Contrôle du masquage : suffisant.');
  return lignes;
}
