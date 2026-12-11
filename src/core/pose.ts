import { Coffre } from './coffre.ts';
import type { RoleLie } from './coffre.ts';
import { detecter } from './detecter.ts';
import { canoniqueNom } from './noms/pli.ts';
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
  /** Jeton posé pour chaque entité (même ordre que `entites`). */
  jetons: string[];
  coffre: Coffre;
}

const mots = (v: string) => v.split(/[\s,]+/).filter(Boolean);

/**
 * Rôle d'un mot seul dans un nom complet : prénom (premier mot, ou après la virgule de « NOM, Prénom »)
 * ou nom de famille (dernier mot, ou avant la virgule). Un mot du milieu n'a pas de rôle : pas de lien.
 */
function role(partie: string, complet: string): RoleLie | undefined {
  const c = canoniqueNom(partie);
  const virgule = complet.indexOf(',');
  if (virgule !== -1) {
    const prenom = mots(complet.slice(virgule + 1))[0];
    if (c === canoniqueNom(complet.slice(0, virgule))) return 'NOM';
    return prenom !== undefined && c === canoniqueNom(prenom) ? 'PRENOM' : undefined;
  }
  const m = mots(complet);
  if (m.length < 2) return undefined;
  if (c === canoniqueNom(m.at(-1)!)) return 'NOM';
  return c === canoniqueNom(m[0]!) ? 'PRENOM' : undefined;
}

/**
 * Dans un même document, un nom ou un prénom seul (« Tremblay », « Mme Tremblay », « Julie ») est relié au nom
 * complet qui le contient (« Julie Tremblay »), s'il n'y en a qu'un. Sinon (« Julie Tremblay » et « Marc
 * Tremblay »), pas de lien : on ne devine pas de qui il s'agit. Jamais d'un document à l'autre.
 */
function liens(entites: readonly Entite[]): Map<Entite, { parent: Entite; role: RoleLie }> {
  const complets = new Map<string, Entite>(); // une personne par forme canonique
  for (const e of entites)
    if (e.type === 'PERSONNE' && mots(e.valeur).length >= 2 && !complets.has(e.canonique)) complets.set(e.canonique, e);
  const res = new Map<Entite, { parent: Entite; role: RoleLie }>();
  if (complets.size === 0) return res;
  for (const e of entites) {
    if (e.type !== 'PERSONNE' || mots(e.valeur).length !== 1) continue;
    const candidats = [...complets.values()].flatMap((parent) => {
      const r = role(e.valeur, parent.valeur);
      return r ? [{ parent, role: r }] : [];
    });
    if (candidats.length === 1) res.set(e, candidats[0]!);
  }
  return res;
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

  const lies = liens(entites);
  const jetonDe = (e: Entite) => coffre.jetonPour(e.type, e.valeur, e.canonique, e.fiable, e.source);
  const jetons = entites.map((e) => {
    const lien = lies.get(e);
    return (lien && coffre.jetonLie(jetonDe(lien.parent), lien.role, e.valeur, e.canonique, e.source)) ?? jetonDe(e);
  });

  let sortie = '';
  let curseur = 0;
  entites.forEach((e, i) => {
    sortie += source.slice(curseur, e.debut) + jetons[i];
    curseur = e.fin;
  });
  sortie += source.slice(curseur);

  return { texte: sortie, entites, jetons, coffre };
}
