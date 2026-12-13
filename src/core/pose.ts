import { Coffre } from './coffre.ts';
import type { RoleLie } from './coffre.ts';
import { controler, type Controle } from './controle.ts';
import { detecter } from './detecter.ts';
import { canoniqueNom, plier } from './noms/pli.ts';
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
  /** Faux : pas de contrôle du masquage (aucun suspect masqué en plus, pas de verdict). */
  controle?: boolean;
}

export interface ResultatPose {
  /** Texte masqué, prêt à envoyer à l'IA. */
  texte: string;
  /** Entités trouvées, positions dans le texte normalisé d'origine. */
  entites: Entite[];
  /** Jeton posé pour chaque entité (même ordre que `entites`). */
  jetons: string[];
  coffre: Coffre;
  /** Contrôle du masquage : verdict, suspects forts (masqués, jetons [SUSPECT_n]) et signaux faibles. */
  controle?: Controle;
}

const mots = (v: string) => v.split(/[\s,]+/).filter(Boolean);

/**
 * Mots d'un nom complet qui peuvent apparaître seuls, avec leur rôle : nom de famille (dernier mot, ou avant
 * la virgule de « NOM, Prénom ») puis prénom (premier mot, ou après la virgule). Un mot du milieu n'a pas de rôle.
 */
function roles(complet: string): [string, RoleLie][] {
  const virgule = complet.indexOf(',');
  if (virgule !== -1) {
    const prenom = mots(complet.slice(virgule + 1))[0];
    return [
      [canoniqueNom(complet.slice(0, virgule)), 'NOM'],
      ...(prenom ? [[canoniqueNom(prenom), 'PRENOM'] as [string, RoleLie]] : []),
    ];
  }
  const m = mots(complet);
  return [
    [canoniqueNom(m.at(-1)!), 'NOM'],
    [canoniqueNom(m[0]!), 'PRENOM'],
  ];
}

/**
 * Dans un même document, un nom ou un prénom seul (« Tremblay », « Mme Tremblay », « Julie ») est relié au nom
 * complet qui le contient (« Julie Tremblay »), s'il n'y en a qu'un. Sinon (« Julie Tremblay » et « Marc
 * Tremblay »), pas de lien : on ne devine pas de qui il s'agit. Jamais d'un document à l'autre.
 * Un index des prénoms et des noms évite de comparer chaque mot seul à chaque nom complet.
 */
function liens(entites: readonly Entite[]): Map<Entite, { parent: Entite; role: RoleLie }> {
  const index = new Map<string, { parent: Entite; role: RoleLie }[]>();
  const vus = new Set<string>(); // une personne par forme canonique
  for (const e of entites) {
    if (e.type !== 'PERSONNE' || mots(e.valeur).length < 2 || vus.has(e.canonique)) continue;
    vus.add(e.canonique);
    for (const [cle, role] of roles(e.valeur)) {
      const liste = index.get(cle);
      if (liste) liste.push({ parent: e, role });
      else index.set(cle, [{ parent: e, role }]);
    }
  }
  const res = new Map<Entite, { parent: Entite; role: RoleLie }>();
  if (index.size === 0) return res;
  for (const e of entites) {
    if (e.type !== 'PERSONNE' || mots(e.valeur).length !== 1) continue;
    const candidats = index.get(canoniqueNom(e.valeur)) ?? [];
    // Un seul nom complet possible (« Pierre Pierre » compte une fois ; le rôle de nom passe en premier).
    if (candidats.length > 0 && candidats.every((c) => c.parent === candidats[0]!.parent)) res.set(e, candidats[0]!);
  }
  return res;
}

/** Remplace chaque renseignement détecté par un jeton, par exemple « [NAS_1] ». */
export function pose(texte: string, options: OptionsPose = {}): ResultatPose {
  const coffre = options.coffre ?? new Coffre();
  const source = normaliser(texte);
  const jamais = options.jamais ? [...options.jamais] : undefined;
  const detectees = detecter(source, {
    ...(options.detecteurs ? { detecteurs: options.detecteurs } : {}),
    ...(options.supplementaires ? { supplementaires: options.supplementaires } : {}),
    ...(jamais ? { jamais } : {}),
    connus: coffre.connus(),
  });
  // Les suspects forts du contrôle sont masqués eux aussi ; ils ne chevauchent jamais une entité trouvée.
  const controle = options.controle === false ? undefined : controler(source, detectees, jamais);
  const entites: Entite[] = [
    ...detectees,
    ...(controle?.forts ?? []).map((s) => {
      const valeur = source.slice(s.debut, s.fin);
      return {
        type: 'SUSPECT',
        debut: s.debut,
        fin: s.fin,
        valeur,
        canonique: plier(valeur).toLowerCase().replace(/\s+/g, ' ').trim(),
        fiable: false,
        source: `controle-${s.raison}`,
      } satisfies Entite;
    }),
  ].sort((a, b) => a.debut - b.debut);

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

  return { texte: sortie, entites, jetons, coffre, ...(controle ? { controle } : {}) };
}
