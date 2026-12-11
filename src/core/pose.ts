import { Coffre } from './coffre.ts';
import { detecter } from './detecter.ts';
import { normaliser } from './normaliser.ts';
import type { Detecteur, Entite } from './types.ts';

export interface OptionsPose {
  /** Coffre existant à compléter (pour garder les mêmes jetons d'un message à l'autre). */
  coffre?: Coffre;
  detecteurs?: readonly Detecteur[];
  /** Entités trouvées par ailleurs (modèle), positions dans le texte normalisé. */
  supplementaires?: readonly Entite[];
  /** Mots à ne jamais masquer comme nom ou entreprise. */
  jamais?: Iterable<string>;
}

export interface ResultatPose {
  /** Texte masqué, prêt à envoyer à l'IA. */
  texte: string;
  /** Entités trouvées, positions dans le texte normalisé d'origine. */
  entites: Entite[];
  coffre: Coffre;
}

/** Remplace chaque renseignement détecté par un jeton, par exemple « [NAS_1] ». */
export function pose(texte: string, options: OptionsPose = {}): ResultatPose {
  const coffre = options.coffre ?? new Coffre();
  const source = normaliser(texte);
  const entites = detecter(source, {
    ...(options.detecteurs ? { detecteurs: options.detecteurs } : {}),
    ...(options.supplementaires ? { supplementaires: options.supplementaires } : {}),
    ...(options.jamais ? { jamais: options.jamais } : {}),
    connus: coffre.connus(),
  });

  let sortie = '';
  let curseur = 0;
  for (const e of entites) {
    sortie += source.slice(curseur, e.debut) + coffre.jetonPour(e.type, e.valeur, e.canonique, e.fiable, e.source);
    curseur = e.fin;
  }
  sortie += source.slice(curseur);

  return { texte: sortie, entites, coffre };
}
