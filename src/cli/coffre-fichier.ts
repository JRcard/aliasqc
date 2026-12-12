import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { Coffre } from '../core/index.ts';

export function cheminCoffre(option?: string): string {
  return option ?? process.env['ALIASQC_COFFRE'] ?? join(homedir(), '.aliasqc', 'coffre.json');
}

/** Lecture seule. Le fichier est toujours complet : il n'est jamais écrit sur place (voir ecrireCoffre). */
export function lireCoffre(chemin: string): Coffre | undefined {
  if (!existsSync(chemin)) return undefined;
  return Coffre.depuisJSON(JSON.parse(readFileSync(chemin, 'utf8')));
}

/** Pause synchrone : le verrou protège du code synchrone (l'attribution des jetons). */
const pause = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const code = (err: unknown): string => (err as NodeJS.ErrnoException)?.code ?? '';
const effacer = (chemin: string): void => {
  try {
    unlinkSync(chemin);
  } catch {
    // déjà parti
  }
};

/**
 * Écriture atomique : un fichier temporaire, vidé sur le disque, puis renommé à la place du coffre.
 * Un plantage en cours d'écriture laisse l'ancien coffre intact, jamais un fichier à moitié écrit
 * (qui rendrait tous les jetons impossibles à lever).
 */
export function ecrireCoffre(chemin: string, coffre: Coffre): void {
  mkdirSync(dirname(chemin), { recursive: true, mode: 0o700 });
  const temporaire = `${chemin}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  const fd = openSync(temporaire, 'w', 0o600);
  try {
    writeSync(fd, JSON.stringify(coffre, null, 2) + '\n');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  for (let essai = 0; ; essai++) {
    try {
      renameSync(temporaire, chemin);
      break;
    } catch (err) {
      // Windows : un antivirus ou l'indexation peut tenir le fichier un instant.
      if (essai < 10 && ['EPERM', 'EBUSY', 'EACCES'].includes(code(err))) {
        pause(50 * (essai + 1));
        continue;
      }
      effacer(temporaire);
      throw err;
    }
  }
  try {
    chmodSync(chemin, 0o600); // sans effet sous Windows, où le dossier personnel est déjà réservé à l'utilisateur
  } catch {
    // système de fichiers sans droits Unix
  }
}

/** Au-delà, l'attente d'un autre processus devient une erreur claire. */
const ATTENTE_MAX = 15_000;
/** Un verrou plus vieux que ça a été abandonné (processus tué pendant l'écriture). */
const VERROU_PERIME = 60_000;
/** Verrous déjà tenus par ce processus : un appel imbriqué ne s'attend pas lui-même. */
const tenus = new Set<string>();

/** Le processus qui tient le verrou n'existe plus (même poste), ou le verrou est trop vieux. */
function verrouAbandonne(verrou: string): boolean {
  try {
    if (Date.now() - statSync(verrou).mtimeMs > VERROU_PERIME) return true;
    const { pid, hote } = JSON.parse(readFileSync(verrou, 'utf8')) as { pid?: unknown; hote?: unknown };
    if (hote !== hostname() || typeof pid !== 'number') return false;
    try {
      process.kill(pid, 0); // signal 0 : vérifie seulement que le processus existe
      return false;
    } catch (err) {
      return code(err) === 'ESRCH';
    }
  } catch {
    return false; // verrou en train d'être écrit ou déjà libéré : on réessaie
  }
}

/**
 * Exécute `travail` en tenant le verrou du coffre (fichier « coffre.json.verrou », créé de façon exclusive).
 * Partagé entre processus : deux sessions Claude Code, ou la commande aliasqc pendant que le serveur MCP tourne.
 */
export function avecVerrou<T>(chemin: string, travail: () => T): T {
  const verrou = `${chemin}.verrou`;
  if (tenus.has(verrou)) return travail();
  mkdirSync(dirname(chemin), { recursive: true, mode: 0o700 });
  const debut = Date.now();
  for (let essai = 0; ; essai++) {
    try {
      const fd = openSync(verrou, 'wx', 0o600);
      try {
        writeSync(fd, JSON.stringify({ pid: process.pid, hote: hostname(), depuis: new Date().toISOString() }));
      } finally {
        closeSync(fd);
      }
      break;
    } catch (err) {
      // Windows : un verrou qu'un autre processus vient d'effacer reste « en cours de suppression » un instant,
      // et le recréer échoue alors avec EPERM au lieu de EEXIST. On attend, comme pour un verrou tenu.
      const occupe =
        code(err) === 'EEXIST' || (process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(code(err)));
      if (!occupe) throw err;
      if (code(err) === 'EEXIST' && verrouAbandonne(verrou)) {
        effacer(verrou);
        continue;
      }
      if (Date.now() - debut > ATTENTE_MAX) {
        throw new Error(
          `coffre occupé par un autre processus depuis plus de ${ATTENTE_MAX / 1000} s (${verrou}, ${code(err)}). Si aucune commande aliasqc ne tourne, supprimez ce fichier.`,
        );
      }
      pause(Math.min(10 * (essai + 1), 200));
    }
  }
  tenus.add(verrou);
  try {
    return travail();
  } finally {
    tenus.delete(verrou);
    effacer(verrou);
  }
}

/**
 * Relit le coffre sur le disque, le modifie et l'enregistre, le tout sous verrou. C'est la seule façon
 * d'attribuer des jetons : deux processus ne donnent jamais le même jeton à deux valeurs, et aucun
 * n'efface les entrées ajoutées par l'autre entre sa lecture et son écriture.
 */
export function modifierCoffre<T>(chemin: string, travail: (coffre: Coffre) => T): T {
  return avecVerrou(chemin, () => {
    const coffre = lireCoffre(chemin) ?? new Coffre();
    const avant = coffre.revision;
    const resultat = travail(coffre);
    if (coffre.revision !== avant) ecrireCoffre(chemin, coffre);
    return resultat;
  });
}

/** Supprime le coffre (sous verrou : pas pendant qu'un autre processus l'écrit). */
export function oublierCoffre(chemin: string): void {
  avecVerrou(chemin, () => rmSync(chemin, { force: true }));
}
