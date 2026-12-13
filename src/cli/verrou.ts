// Le verrou du masquage : un fichier jugé « insuffisant » par le contrôle n'est ni lu ni copié, sauf si
// l'utilisateur l'a autorisé lui-même, dans un terminal. Et les rapports du contrôle, sans aucune valeur.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { decrireRapport, type Controle, type LigneRapport, type Verdict } from '../core/index.ts';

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

type Autorisations = Record<string, { empreinte: string; date: string }>;

function lireAutorisations(): Autorisations {
  const chemin = cheminAutorisations();
  if (!existsSync(chemin)) return {};
  try {
    const donnees = JSON.parse(readFileSync(chemin, 'utf8')) as unknown;
    return typeof donnees === 'object' && donnees !== null && !Array.isArray(donnees) ? (donnees as Autorisations) : {};
  } catch {
    return {};
  }
}

/** Autorisé par l'utilisateur, et pas modifié depuis. */
export function estAutorise(chemin: string): boolean {
  try {
    const a = lireAutorisations()[cleChemin(chemin)];
    return a !== undefined && a.empreinte === empreinteFichier(chemin);
  } catch {
    return false;
  }
}

export function autoriser(chemin: string): void {
  const autorisations = lireAutorisations();
  autorisations[cleChemin(chemin)] = { empreinte: empreinteFichier(chemin), date: new Date().toISOString() };
  const fichier = cheminAutorisations();
  mkdirSync(dirname(fichier), { recursive: true });
  writeFileSync(fichier, JSON.stringify(autorisations, null, 2) + '\n');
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
  const forts = decrireRapport(controle.rapport, 'fort');
  return (
    `aliasqc : masquage insuffisant, fichier non lu. ${controle.motif ?? ''}.\n` +
    (forts ? `Suspects repérés : ${forts}.\n` : '') +
    'Ne lis pas ce fichier autrement (ni Read, ni commande shell, ni autre outil, ni copie). ' +
    `Dis-le à l'utilisateur : lui seul peut le débloquer, dans un terminal, avec « aliasqc autoriser "${chemin}" » ` +
    "(les suspects repérés restent masqués), ou ajouter les mots en trop à sa liste « jamais ». Un correctif d'aliasqc est aussi une réponse."
  );
}

/** Lignes d'en-tête de « lire » sur le contrôle (aucune valeur). */
export function lignesControle(controle: Controle, autorise: boolean): string[] {
  const lignes: string[] = [];
  const forts = decrireRapport(controle.rapport, 'fort');
  const faibles = decrireRapport(controle.rapport, 'faible');
  if (controle.verdict === 'insuffisant' && autorise)
    lignes.push(`[aliasqc] Masquage jugé insuffisant (${controle.motif}) ; lecture autorisée par l'utilisateur.`);
  if (forts)
    lignes.push(
      `[aliasqc] Contrôle du masquage : ${controle.forts.length} renseignement(s) suspect(s) masqué(s) en plus ([SUSPECT_n]) : ${forts}.`,
    );
  else lignes.push('[aliasqc] Contrôle du masquage : suffisant.');
  if (faibles) lignes.push(`[aliasqc] Restés en clair, à surveiller : ${faibles}.`);
  return lignes;
}
