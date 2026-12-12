// Niveau 2 : détection des noms par un modèle local (CamemBERT-NER, français).
// Chargé seulement à la demande ; si la bibliothèque ou le modèle manque, aliasqc reste au niveau 1.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { canoniqueNom, canoniqueOrganisation } from '../core/index.ts';
import type { Entite } from '../core/index.ts';

/** Modèle CamemBERT-NER (Jean-Baptiste Polle, licence MIT), version ONNX de Xenova. */
export const MODELE = 'Xenova/camembert-ner';
/** Le modèle lit au plus 512 morceaux : on lui donne des blocs d'environ 1000 caractères. */
const TAILLE_BLOC = 1000;
const SEUIL = 0.4;

export interface JetonModele {
  word: string;
  entity: string;
  score: number;
}

type Analyseur = (texte: string) => Promise<JetonModele[]>;

export const dossierModeles = (): string => process.env['ALIASQC_MODELES'] ?? join(homedir(), '.aliasqc', 'modeles');

let chargement: Promise<Analyseur> | undefined;

/** Charge le modèle une seule fois par processus (environ 250 ms depuis le cache, 400 Mo de mémoire). */
export function chargerModele(options: { telecharger?: boolean } = {}): Promise<Analyseur> {
  chargement ??= (async () => {
    const { pipeline, env } = await import('@huggingface/transformers');
    env.cacheDir = dossierModeles();
    env.allowRemoteModels = options.telecharger ?? true;
    const ner = await pipeline('token-classification', MODELE, { dtype: 'q8' });
    return async (texte: string) => (await ner(texte, { ignore_labels: [] })) as unknown as JetonModele[];
  })();
  chargement.catch(() => (chargement = undefined)); // un échec n'est pas définitif
  return chargement;
}

/** Découpe le texte en blocs (aux fins de ligne, sinon aux espaces) avec leur position. */
export function decouper(texte: string, taille = TAILLE_BLOC): { debut: number; texte: string }[] {
  const blocs: { debut: number; texte: string }[] = [];
  let debut = 0;
  while (debut < texte.length) {
    let fin = Math.min(debut + taille, texte.length);
    if (fin < texte.length) {
      const coupe = Math.max(texte.lastIndexOf('\n', fin), texte.lastIndexOf(' ', fin));
      if (coupe > debut) fin = coupe + 1;
    }
    blocs.push({ debut, texte: texte.slice(debut, fin) });
    debut = fin;
  }
  return blocs;
}

/** Seuils : un nom de plusieurs mots est fiable ; un mot seul doit être très sûr, encore plus en majuscules. */
const SEUIL_MOT_SEUL = 0.85;
const SEUIL_MAJUSCULES = 0.95;
const SEUIL_FIABLE = 0.6;
const SEUIL_ORGANISATION = 0.8;

type Genre = 'PERSONNE' | 'ORGANISATION';
const genre = (entity: string): Genre | undefined =>
  entity.endsWith('PER') ? 'PERSONNE' : entity.endsWith('ORG') ? 'ORGANISATION' : undefined;

/**
 * Réaligne les morceaux rendus par le modèle sur le texte et regroupe les personnes et les organisations.
 * Le modèle ne donne pas de positions : on retrouve chaque morceau dans l'ordre.
 */
export function entitesDepuisJetons(texte: string, jetons: JetonModele[], decalage = 0, seuil = SEUIL): Entite[] {
  const places: { debut: number; fin: number; genre?: Genre; score: number }[] = [];
  let curseur = 0;
  for (const j of jetons) {
    const mot = j.word.trim();
    if (!mot || /^<\/?s>$|^<unk>$|^<pad>$/.test(mot)) continue;
    const i = texte.indexOf(mot, curseur);
    if (i === -1 || i - curseur > 50) {
      places.push({ debut: -1, fin: -1, score: 0 }); // morceau introuvable : coupe le groupe
      continue;
    }
    const g = j.score >= seuil ? genre(j.entity) : undefined;
    places.push({ debut: i, fin: i + mot.length, score: j.score, ...(g ? { genre: g } : {}) });
    curseur = i + mot.length;
  }

  const entites: Entite[] = [];
  let groupe: { debut: number; fin: number; genre: Genre; min: number } | undefined;
  const fermer = () => {
    if (!groupe) return;
    let { debut, fin } = groupe;
    while (fin > debut && /[\s.,;:!?)"»]/.test(texte[fin - 1]!)) fin--;
    while (debut < fin && /[\s("«]/.test(texte[debut]!)) debut++;
    const valeur = texte.slice(debut, fin);
    const motSeul = !/[\s,]/.test(valeur);
    const majuscules = valeur === valeur.toUpperCase();
    const g = groupe.genre;
    const assezSur =
      g === 'ORGANISATION'
        ? groupe.min >= SEUIL_ORGANISATION
        : !motSeul || groupe.min >= (majuscules ? SEUIL_MAJUSCULES : SEUIL_MOT_SEUL);
    if (assezSur && /\p{L}.*\p{L}/u.test(valeur)) {
      const fiable = g === 'PERSONNE' ? !motSeul && groupe.min >= SEUIL_FIABLE : groupe.min >= 0.9 && !motSeul;
      entites.push({
        type: g,
        debut: debut + decalage,
        fin: fin + decalage,
        valeur,
        canonique: g === 'PERSONNE' ? canoniqueNom(valeur) : canoniqueOrganisation(valeur),
        fiable,
        source: 'modele',
      });
    }
    groupe = undefined;
  };

  for (const p of places) {
    if (!p.genre) {
      fermer();
      continue;
    }
    const ecart = groupe ? texte.slice(groupe.fin, p.debut) : '';
    // Même entité : même genre, et rien, une espace, ou quelques lettres sautées par le modèle (« ę »).
    if (groupe && groupe.genre === p.genre && /^(?:[ \u00A0]?|[\p{L}\p{M}]{1,3})$/u.test(ecart)) {
      groupe.fin = p.fin;
      groupe.min = Math.min(groupe.min, p.score);
    } else {
      fermer();
      groupe = { debut: p.debut, fin: p.fin, genre: p.genre, min: p.score };
    }
  }
  fermer();
  return entites;
}

/** Détecte les noms de personnes et d'organisations dans un texte normalisé. Lève une erreur si le modèle est indisponible. */
export interface OptionsDetection {
  telecharger?: boolean;
  /** Arrête l'analyse entre deux blocs (AbortError). */
  signal?: AbortSignal;
  /** Avancement : blocs analysés sur le total. */
  progres?: (fait: number, total: number) => void;
}

export async function detecterPersonnes(texte: string, options: OptionsDetection = {}): Promise<Entite[]> {
  const analyser = await chargerModele(options);
  const entites: Entite[] = [];
  const blocs = decouper(texte).filter((bloc) => /\p{Lu}/u.test(bloc.texte)); // pas de majuscule, pas de nom
  for (const [k, bloc] of blocs.entries()) {
    options.signal?.throwIfAborted();
    options.progres?.(k + 1, blocs.length);
    entites.push(...entitesDepuisJetons(bloc.texte, await analyser(bloc.texte), bloc.debut));
  }
  return entites;
}
