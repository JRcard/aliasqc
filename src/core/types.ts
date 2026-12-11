/** Types d'entités reconnus en phase 1. Une chaîne libre est permise pour les détecteurs maison. */
export type TypeEntite =
  | 'COURRIEL'
  | 'TELEPHONE'
  | 'NAS'
  | 'RAMQ'
  | 'CODE_POSTAL'
  | 'CARTE_CREDIT'
  | 'PERSONNE'
  | 'ORGANISATION'
  | 'MATRICULE'
  | 'ADRESSE'
  | (string & {});

export interface Entite {
  type: TypeEntite;
  /** Position de début dans le texte (index UTF-16, inclus). */
  debut: number;
  /** Position de fin dans le texte (index UTF-16, exclu). */
  fin: number;
  /** Valeur telle qu'écrite dans le texte. */
  valeur: string;
  /** Forme normalisée : deux écritures d'une même valeur donnent la même forme. */
  canonique: string;
  /**
   * Assez sûr pour être masqué partout, y compris dans les documents suivants (propagation).
   * Un nom d'un seul mot trouvé sans contexte ne l'est pas : il n'est masqué qu'à cet endroit.
   */
  fiable?: boolean;
  /**
   * D'où vient la détection : « colonne », « civilite », « prenom-nom », « prenom », « suffixe », « debut »,
   * « modele », « propagation », « forme »… Sert à décider ce qui est sûr dans une cellule de tableau.
   */
  source?: string;
}

export interface Detecteur {
  type: TypeEntite;
  detecter(texte: string): Entite[];
}
