// Suivi d'un travail long (OCR, modèle, copie d'un dossier) : avancement et annulation.

export interface Suivi {
  /** Annulation demandée par le client : le travail s'arrête à la prochaine étape. */
  signal?: AbortSignal;
  /** Une étape commence ou avance : message lisible (jamais une vraie valeur), et « fait sur total » si connu. */
  progres?: (message: string, fait?: number, total?: number) => void;
}

export class Annulation extends Error {
  constructor() {
    super('opération annulée');
    this.name = 'Annulation';
  }
}

/** Lève Annulation si le client a annulé. À appeler entre deux étapes. */
export function verifier(suivi: Suivi | undefined): void {
  if (suivi?.signal?.aborted) throw new Annulation();
}

/** Vérifie l'annulation, puis signale l'étape. */
export function signaler(suivi: Suivi | undefined, message: string, fait?: number, total?: number): void {
  verifier(suivi);
  suivi?.progres?.(message, fait, total);
}

/**
 * Étape d'un travail long : rend d'abord la main au processus, pour qu'une annulation arrivée entre-temps (un
 * message sur l'entrée standard) soit lue ; puis vérifie l'annulation et signale l'étape. Sans cette pause, une
 * boucle de fichiers lus et écrits de façon synchrone irait jusqu'au bout sans jamais voir l'annulation.
 */
export async function etape(suivi: Suivi | undefined, message: string, fait?: number, total?: number): Promise<void> {
  if (suivi?.signal) await new Promise<void>((ok) => setImmediate(ok));
  signaler(suivi, message, fait, total);
}

/** Attend la promesse, ou rejette avec Annulation dès que le signal est levé (le travail, lui, peut continuer). */
export function avecAnnulation<T>(promesse: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promesse;
  if (signal.aborted) return Promise.reject(new Annulation());
  return new Promise<T>((ok, ko) => {
    const surAnnulation = () => ko(new Annulation());
    signal.addEventListener('abort', surAnnulation, { once: true });
    promesse.then(ok, ko).finally(() => signal.removeEventListener('abort', surAnnulation));
  });
}
