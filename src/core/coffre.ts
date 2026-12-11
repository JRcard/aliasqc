import type { TypeEntite } from './types.ts';

export interface EntreeCoffre {
  jeton: string;
  type: TypeEntite;
  /** Valeur d'origine (première écriture rencontrée). */
  valeur: string;
  canonique: string;
  /** Assez sûr pour être masqué dans les documents suivants (voir Entite.fiable). */
  fiable?: boolean;
  /** D'où vient la détection (colonne, civilite, prenom-nom, modele…), pour comprendre un faux positif. */
  source?: string;
  /** Jeton lié : le nom complet dont cette valeur est une partie (« [PERSONNE_1] »). */
  lien?: string;
  /** Partie du nom complet : nom de famille ou prénom. */
  role?: RoleLie;
}

/** « Tremblay » seul est le NOM de [PERSONNE_1] (« Julie Tremblay ») : jeton [NOM_PERSONNE_1]. */
export type RoleLie = 'NOM' | 'PRENOM';

export interface CoffreJSON {
  version: 1;
  entrees: EntreeCoffre[];
  /**
   * Dernier numéro attribué par type. Un jeton retiré n'est jamais redonné à une autre valeur : une IA qui
   * l'a déjà vu le relierait à la mauvaise personne. Absent des coffres plus anciens (déduit des entrées).
   */
  compteurs?: Record<string, number>;
}

/**
 * Table jeton ↔ valeur. Elle contient les vraies données : elle ne doit jamais quitter le poste.
 * Une même valeur (même forme canonique) reçoit toujours le même jeton.
 */
export class Coffre {
  #parJeton = new Map<string, EntreeCoffre>();
  #parCle = new Map<string, string>();
  #compteurs = new Map<string, number>();
  #revision = 0;

  jetonPour(type: TypeEntite, valeur: string, canonique: string, fiable = false, source?: string): string {
    const existant = this.#parCle.get(cleDe({ type, canonique }));
    if (existant) {
      const entree = this.#parJeton.get(existant)!;
      if (fiable && !entree.fiable) {
        entree.fiable = true;
        this.#revision++;
      }
      return existant;
    }

    const n = (this.#compteurs.get(type) ?? 0) + 1;
    this.#compteurs.set(type, n);
    const jeton = `[${type}_${n}]`;
    this.#ajouter({ jeton, type, valeur, canonique, ...(fiable ? { fiable } : {}), ...(source ? { source } : {}) });
    return jeton;
  }

  /**
   * Jeton d'une partie d'un nom complet déjà dans le coffre : « Tremblay » seul, nom de [PERSONNE_1], devient
   * [NOM_PERSONNE_1]. L'IA voit ainsi qu'il s'agit de la même personne. Renvoie undefined si ce rôle est déjà
   * pris par une autre valeur (on garde alors un jeton ordinaire : un jeton ne désigne jamais deux valeurs).
   */
  jetonLie(parent: string, role: RoleLie, valeur: string, canonique: string, source?: string): string | undefined {
    const entreeParent = this.#parJeton.get(parent);
    if (!entreeParent || entreeParent.lien) return undefined;
    const jeton = `[${role}_${parent.slice(1, -1)}]`;
    const existant = this.#parJeton.get(jeton);
    if (existant) return existant.canonique === canonique ? jeton : undefined;
    this.#ajouter({
      jeton,
      type: entreeParent.type,
      valeur,
      canonique,
      lien: parent,
      role,
      ...(source ? { source } : {}),
    });
    return jeton;
  }

  /** Valeurs fiables à reconnaître dans les documents suivants (noms, organisations, matricules). */
  connus(): { type: TypeEntite; valeur: string }[] {
    return [...this.#parJeton.values()]
      .filter((e) => e.fiable)
      .map(({ type, valeur, source }) => ({ type, valeur, ...(source ? { source } : {}) }));
  }

  /** Toutes les entrées (vraies valeurs comprises : à ne jamais afficher à une IA). */
  entrees(): readonly EntreeCoffre[] {
    return [...this.#parJeton.values()];
  }

  /**
   * Retire une entrée par son jeton (« [PERSONNE_2] ») ou sa valeur (« Date », sans tenir compte
   * des majuscules), avec les jetons liés à un nom complet retiré. Renvoie les entrées retirées.
   */
  retirer(jetonOuValeur: string): EntreeCoffre[] {
    const cible = jetonOuValeur.trim().toLowerCase();
    const visees = [...this.#parJeton.values()].filter(
      (e) => e.jeton.toLowerCase() === cible || e.valeur.toLowerCase() === cible,
    );
    const parents = new Set(visees.map((e) => e.jeton));
    const retirees = [...this.#parJeton.values()].filter(
      (e) => parents.has(e.jeton) || (e.lien !== undefined && parents.has(e.lien)),
    );
    for (const e of retirees) {
      this.#parJeton.delete(e.jeton);
      if (this.#parCle.get(cleDe(e)) === e.jeton) this.#parCle.delete(cleDe(e));
    }
    if (retirees.length > 0) this.#revision++;
    return retirees;
  }

  valeur(jeton: string): string | undefined {
    return this.#parJeton.get(jeton)?.valeur;
  }

  /** Valeurs d'origine d'un type (par exemple tous les noms déjà vus). */
  valeursDuType(type: TypeEntite): string[] {
    return [...this.#parJeton.values()].filter((e) => e.type === type).map((e) => e.valeur);
  }

  get taille(): number {
    return this.#parJeton.size;
  }

  /** Augmente à chaque changement : sert à n'enregistrer le coffre que s'il a changé. */
  get revision(): number {
    return this.#revision;
  }

  toJSON(): CoffreJSON {
    return { version: 1, entrees: [...this.#parJeton.values()], compteurs: Object.fromEntries(this.#compteurs) };
  }

  static depuisJSON(donnees: CoffreJSON): Coffre {
    if (donnees?.version !== 1 || !Array.isArray(donnees.entrees)) {
      throw new Error('Coffre illisible : format inconnu.');
    }
    const coffre = new Coffre();
    for (const e of donnees.entrees) {
      coffre.#ajouter(e);
      const n = Number(/_(\d+)\]$/.exec(e.jeton)?.[1] ?? 0);
      coffre.#compteurs.set(e.type, Math.max(n, coffre.#compteurs.get(e.type) ?? 0));
    }
    for (const [type, n] of Object.entries(donnees.compteurs ?? {})) {
      if (Number.isInteger(n)) coffre.#compteurs.set(type, Math.max(n, coffre.#compteurs.get(type) ?? 0));
    }
    coffre.#revision = 0;
    return coffre;
  }

  #ajouter(e: EntreeCoffre): void {
    this.#parJeton.set(e.jeton, e);
    if (!e.lien) this.#parCle.set(cleDe(e), e.jeton); // un jeton lié ne sert jamais hors de son nom complet
    this.#revision++;
  }
}

const cleDe = (e: { type: TypeEntite; canonique: string }) => `${e.type}\u0000${e.canonique}`;
