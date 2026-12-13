import { cleJamais, estJamais } from './noms/jamais.ts';
import { plier } from './noms/pli.ts';
import { analyserTableaux } from './tableaux.ts';
import type { Entite } from './types.ts';

/**
 * Contrôle du masquage : après la détection, cherche ce qui ressemble à un renseignement resté en clair.
 * aliasqc ne voit pas ce qu'il n'a pas détecté ; ces signaux repèrent une partie des trous, pas tous.
 *
 * - Suspects **forts** (masqués en plus, jeton [SUSPECT_n]) : une cellule en clair dans une colonne dont les
 *   autres cellules sont des noms masqués ; un organisme (« Syndicat de copropriété … », « Université … ») ;
 *   un texte entre parenthèses juste après un nom masqué (assureur, employeur).
 * - Signaux **faibles** (laissés en clair, comptés dans le rapport) : la ville avant un code postal, un sigle
 *   seul, un nom de domaine, un titre professionnel près d'un nom.
 *
 * Verdict : « suffisant » (aucun suspect fort), « suspects-masques » (peu, masqués), « insuffisant » (trop :
 * la détection a manqué une colonne entière, ou le document en compte trop). Un rapport ne contient jamais de
 * valeur : une raison, une colonne (en-tête, jamais masqué), un nombre.
 */
export type Raison = 'colonne-de-noms' | 'organisme' | 'entre-parentheses' | 'ville' | 'sigle' | 'domaine' | 'titre';

export const FORTES: ReadonlySet<Raison> = new Set(['colonne-de-noms', 'organisme', 'entre-parentheses']);

export interface Signal {
  raison: Raison;
  debut: number;
  fin: number;
  /** En-tête de la colonne (sans accents, en minuscules), pour un signal dans un tableau. */
  colonne?: string;
}

export interface LigneRapport {
  raison: Raison;
  force: 'fort' | 'faible';
  nombre: number;
  colonne?: string;
}

export type Verdict = 'suffisant' | 'suspects-masques' | 'insuffisant';

export interface Controle {
  verdict: Verdict;
  /** Suspects forts, à masquer (positions dans le texte contrôlé). */
  forts: Signal[];
  /** Signaux faibles, laissés en clair. */
  faibles: Signal[];
  /** Le même contenu, sans position ni valeur : à montrer, à garder. */
  rapport: LigneRapport[];
  /** Pourquoi « insuffisant ». */
  motif?: string;
}

/**
 * Seuils.
 * - Une colonne compte comme colonne de noms quand au moins `partMasquee` de ses cellules (au moins `colonneMin`)
 *   sont presque entièrement couvertes par un nom ou une entreprise masqués.
 * - Insuffisant : plus de `partSuspecte` des cellules d'une telle colonne en clair (au moins `suspectsColonne`),
 *   ou plus de `total` suspects forts dans le document.
 */
export const SEUILS = { colonneMin: 4, partMasquee: 0.5, partSuspecte: 0.2, suspectsColonne: 3, total: 40 };

const NOMS = new Set(['PERSONNE', 'ORGANISATION']);
/** Valeurs de remplissage d'une cellule : jamais un nom. */
const REMPLISSAGE = new Set([
  'n/a',
  's/o',
  'na',
  'nd',
  'n/d',
  'aucun',
  'aucune',
  'inconnu',
  'inconnue',
  'nil',
  'tbd',
  'a venir',
  'idem',
  'voir ci-dessus',
]);
/** Jetons déjà posés : un texte masqué n'est pas suspect. */
const JETON = /\[[A-Z][A-Z0-9_]*_\d+\]/g;

/** Un mot qui commence par une majuscule, ou un sigle. */
const MOT_NOM = /\p{Lu}[\p{L}'’\-]*/gu;

function jamaisPartout(valeur: string, jamais: ReadonlySet<string>): boolean {
  const mots = valeur.match(MOT_NOM) ?? [];
  return mots.length === 0 || mots.every((m) => estJamais(m, jamais));
}

/** Variantes « Université », « UNIVERSITÉ » d'un marqueur (pas de drapeau i : \p{Lu} garde son sens). */
const variantes = (mots: readonly string[]) =>
  mots
    .flatMap((m) => [m, m.toUpperCase()])
    .map((m) => m.replace(/ /g, '[ \\u00A0]+'))
    .join('|');

// prettier-ignore
const MARQUEURS = [
  'Syndicat de copropriété', 'Syndicat des copropriétaires', 'Syndicat de la copropriété', 'Syndicat',
  'Université', 'Ministère', 'Commission', 'Régie', 'Office', 'Caisse', 'Banque', 'Fédération', 'Association',
  'Ordre', 'Fondation', 'Collège', 'Cégep', 'Hôpital', 'Centre intégré', 'Centre de services scolaire',
  'Commission scolaire', 'Ville', 'Municipalité', 'Mutuelle', 'Coopérative',
];
const LIAISON = "(?:de[ \\u00A0]+la|de[ \\u00A0]+l['’]|du|des|de|d['’]|la|le|les|l['’])";
const MOT_ORG = "[\\p{Lu}\\p{N}][\\p{L}\\p{N}&'’.\\-]*";
const SUITE = `${MOT_ORG}(?:[ \\u00A0]+(?:${LIAISON}[ \\u00A0]*)?${MOT_ORG}){0,4}`;
const ORGANISME = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${variantes(MARQUEURS)})(?:[ \\u00A0]+${LIAISON})?[ \\u00A0]*${SUITE}`,
  'gu',
);
/** « Intact Assurance », « Desjardins Assurances », « Assurances Promutuel ». */
const ASSUREUR = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(?:${MOT_ORG}[ \\u00A0]+){1,3}(?:Assurances?|ASSURANCES?|assurances?)|(?:Assurances?|ASSURANCES?)[ \\u00A0]+${SUITE})(?![\\p{L}])`,
  'gu',
);
const PARENTHESES = /^[  ]*\(([^()\n\t]{2,80})\)/u;
const SIGLE = /^\p{Lu}{2,6}$/u;
const PROVINCES = new Set(['qc', 'on', 'nb', 'ns', 'pe', 'nl', 'mb', 'sk', 'ab', 'bc', 'yt', 'nt', 'nu', 'qu']);
const VILLE_AVANT_CP =
  /(\p{Lu}[\p{L}'’\-]+(?:[  \-]+(?:de|du|des|la|le|sur|en|\p{Lu}[\p{L}'’\-]+)){0,4})[  ]*,?[  ]*(?:\(?(?:Qu[ée]bec|QC|Qc|Ontario|ON)\)?[  ]*,?[  ]*)?$/u;
const DOMAINE =
  /(?<![\p{L}\p{N}@.\-])[a-z0-9][a-z0-9\-]*(?:\.[a-z0-9\-]+)*\.(?:qc\.ca|com|ca|net|org|local|law|legal|avocat|avocats|lan|corp)(?![\p{L}\p{N}.\-])/giu;
const TITRE =
  /(?<![\p{L}])(?:Me|Maître|Maitre|Avocate?|avocate?|Notaire|notaire|CPA|CRHA|CRIA|ing\.|Dr|Dre)(?![\p{L}])/gu;

/**
 * Cherche les suspects dans `texte` (le texte normalisé que la détection a reçu), d'après les entités trouvées.
 * `jamais` : mots à ne jamais masquer (liste personnelle de l'utilisateur), en plus de la liste intégrée.
 */
export function controler(texte: string, entites: readonly Entite[], jamaisListe: Iterable<string> = []): Controle {
  const jamais = new Set(
    [...jamaisListe]
      .map((j) => j.trim())
      .filter((j) => j && !/[\s,]/.test(j))
      .map(cleJamais),
  );
  const couvert = new Uint8Array(texte.length + 1);
  for (const e of entites) couvert.fill(1, e.debut, e.fin);
  for (const m of texte.matchAll(JETON)) couvert.fill(1, m.index, m.index + m[0].length);
  const libre = (debut: number, fin: number) => !couvert.subarray(debut, fin).includes(1);
  const { cellules, entetes } = analyserTableaux(texte);
  const enEntete = (i: number) => entetes.some((h) => h.debut <= i && i < h.fin);

  const forts: Signal[] = [];
  const faibles: Signal[] = [];
  const prendre = (s: Signal) => {
    const liste = FORTES.has(s.raison) ? forts : faibles;
    liste.push(s);
    if (FORTES.has(s.raison)) couvert.fill(1, s.debut, s.fin); // un suspect fort n'est compté qu'une fois
  };

  // 1. Organismes et assureurs.
  for (const re of [ORGANISME, ASSUREUR]) {
    for (const m of texte.matchAll(re)) {
      const fin = m.index + m[0].replace(/[  .,'’\-]+$/u, '').length;
      if (fin <= m.index || !libre(m.index, fin) || enEntete(m.index)) continue;
      prendre({ raison: 'organisme', debut: m.index, fin });
    }
  }

  // 2. Entre parenthèses, juste après un nom masqué.
  for (const e of entites) {
    if (!NOMS.has(e.type)) continue;
    const m = PARENTHESES.exec(texte.slice(e.fin, e.fin + 90));
    if (!m) continue;
    const debut = e.fin + m[0].indexOf('(') + 1;
    const fin = debut + m[1]!.length;
    if (!libre(debut, fin) || jamaisPartout(m[1]!, jamais)) continue;
    prendre({ raison: 'entre-parentheses', debut, fin });
  }

  // Caractères couverts par un nom, une entreprise ou un suspect fort.
  const nom = new Uint8Array(texte.length + 1);
  for (const e of entites) if (NOMS.has(e.type)) nom.fill(1, e.debut, e.fin);
  for (const f of forts) nom.fill(1, f.debut, f.fin);

  // 3. Colonnes de noms : les cellules restées en clair (les suspects déjà trouvés comptent comme des noms).
  const parColonne = new Map<string, typeof cellules>();
  for (const c of cellules) parColonne.set(c.entete, [...(parColonne.get(c.entete) ?? []), c]);
  const colonnesDeNoms = new Map<string, number>(); // colonne → cellules pleines
  for (const [colonne, liste] of parColonne) {
    const pleines = liste.filter((c) => /\p{L}/u.test(texte.slice(c.debut, c.fin)));
    if (pleines.length < SEUILS.colonneMin) continue;
    const masquees = pleines.filter((c) => {
      let n = 0;
      for (let i = c.debut; i < c.fin; i++) n += nom[i]!;
      return n >= 0.6 * (c.fin - c.debut);
    });
    if (masquees.length / pleines.length < SEUILS.partMasquee) continue;
    colonnesDeNoms.set(colonne, pleines.length);
    for (const c of pleines) {
      const valeur = texte.slice(c.debut, c.fin);
      if (!libre(c.debut, c.fin) || valeur.length > 80) continue;
      if (REMPLISSAGE.has(plier(valeur).toLowerCase().trim()) || jamaisPartout(valeur, jamais)) continue;
      prendre({ raison: 'colonne-de-noms', debut: c.debut, fin: c.fin, colonne });
    }
  }

  // 4. Faibles : la ville avant un code postal.
  for (const e of entites) {
    if (e.type !== 'CODE_POSTAL') continue;
    const debutFenetre = Math.max(0, e.debut - 60);
    const avant = texte.slice(debutFenetre, e.debut);
    const m = VILLE_AVANT_CP.exec(avant);
    if (!m) continue;
    const debut = debutFenetre + m.index;
    const fin = debut + m[1]!.length;
    if (libre(debut, fin)) prendre({ raison: 'ville', debut, fin });
  }

  // 5. Faibles : un sigle seul dans une cellule, ou entre parenthèses.
  for (const c of cellules) {
    const valeur = texte.slice(c.debut, c.fin).trim();
    if (
      SIGLE.test(valeur) &&
      libre(c.debut, c.fin) &&
      !PROVINCES.has(valeur.toLowerCase()) &&
      !estJamais(valeur, jamais)
    )
      prendre({ raison: 'sigle', debut: c.debut, fin: c.fin, colonne: c.entete });
  }
  for (const m of texte.matchAll(/\((\p{Lu}{2,6})\)/gu)) {
    const debut = m.index + 1;
    const fin = debut + m[1]!.length;
    if (libre(debut, fin) && !PROVINCES.has(m[1]!.toLowerCase()) && !estJamais(m[1]!, jamais))
      prendre({ raison: 'sigle', debut, fin });
  }

  // 6. Faibles : un nom de domaine (hors courriel), un titre professionnel près d'un nom ou d'une adresse.
  for (const m of texte.matchAll(DOMAINE)) {
    if (libre(m.index, m.index + m[0].length))
      prendre({ raison: 'domaine', debut: m.index, fin: m.index + m[0].length });
  }
  const proches = entites.filter((e) => e.type === 'PERSONNE' || e.type === 'ADRESSE');
  for (const m of texte.matchAll(TITRE)) {
    const fin = m.index + m[0].length;
    if (!libre(m.index, fin)) continue;
    if (proches.some((e) => Math.abs(e.debut - fin) <= 40 || Math.abs(m.index - e.fin) <= 40))
      prendre({ raison: 'titre', debut: m.index, fin });
  }

  forts.sort((a, b) => a.debut - b.debut);
  faibles.sort((a, b) => a.debut - b.debut);

  // Rapport : une ligne par raison (et par colonne pour les colonnes de noms).
  const lignes = new Map<string, LigneRapport>();
  for (const s of [...forts, ...faibles]) {
    const colonne = s.raison === 'colonne-de-noms' || s.raison === 'sigle' ? s.colonne : undefined;
    const cle = `${s.raison}\u0000${colonne ?? ''}`;
    const l = lignes.get(cle);
    if (l) l.nombre++;
    else
      lignes.set(cle, {
        raison: s.raison,
        force: FORTES.has(s.raison) ? 'fort' : 'faible',
        nombre: 1,
        ...(colonne !== undefined ? { colonne } : {}),
      });
  }
  const rapport = [...lignes.values()];

  let motif: string | undefined;
  for (const l of rapport) {
    if (l.raison !== 'colonne-de-noms' || l.colonne === undefined) continue;
    const pleines = colonnesDeNoms.get(l.colonne) ?? 0;
    if (l.nombre >= SEUILS.suspectsColonne && l.nombre / pleines > SEUILS.partSuspecte) {
      motif = `colonne « ${l.colonne} » : ${l.nombre} cellule(s) sur ${pleines} en clair, alors que les autres sont des noms masqués`;
      break;
    }
  }
  if (!motif && forts.length > SEUILS.total)
    motif = `${forts.length} renseignements suspects dans le document (plus de ${SEUILS.total})`;

  const verdict: Verdict = motif ? 'insuffisant' : forts.length > 0 ? 'suspects-masques' : 'suffisant';
  return { verdict, forts, faibles, rapport, ...(motif ? { motif } : {}) };
}

const LIBELLES: Record<Raison, string> = {
  'colonne-de-noms': 'cellule(s) en clair dans une colonne de noms',
  organisme: 'organisme(s) ou assureur(s)',
  'entre-parentheses': 'texte(s) entre parenthèses après un nom',
  ville: 'ville(s) avant un code postal',
  sigle: 'sigle(s)',
  domaine: 'nom(s) de domaine',
  titre: 'titre(s) professionnel(s) près d’un nom ou d’une adresse',
};

/** Le rapport en une ligne lisible, sans aucune valeur : « 3 cellule(s)… (colonne « partie adverse ») ; … ». */
export function decrireRapport(rapport: readonly LigneRapport[], force: 'fort' | 'faible'): string {
  return rapport
    .filter((l) => l.force === force)
    .map((l) => `${l.nombre} ${LIBELLES[l.raison]}${l.colonne ? ` (colonne « ${l.colonne} »)` : ''}`)
    .join(' ; ');
}
