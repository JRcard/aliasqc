// Évaluation de la détection sur un corpus de documents fictifs annotés à la main (eval/corpus).
// Dans un document, chaque renseignement à cacher est écrit {{TYPE|valeur}} ; tout le reste doit rester en clair.
//
//   npm run eval                 dictionnaire et règles (niveau 1)
//   npm run eval -- --modele     avec le modèle des noms (niveau 2), s'il est installé
//   npm run eval -- --details    liste aussi chaque renseignement manqué et chaque faux positif
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { detecter, normaliser } from '../src/core/index.ts';
import type { Entite } from '../src/core/index.ts';

export interface Attendu {
  type: string;
  debut: number;
  fin: number;
  valeur: string;
}

/** « Bonjour {{PERSONNE|Julie Tremblay}} » → le texte sans annotations, et les plages à cacher. */
export function lireAnnotations(brut: string): { texte: string; attendus: Attendu[] } {
  const source = normaliser(brut);
  let texte = '';
  let curseur = 0;
  const attendus: Attendu[] = [];
  for (const m of source.matchAll(/\{\{([A-Z_]+)\|([^}]*)\}\}/g)) {
    texte += source.slice(curseur, m.index);
    attendus.push({ type: m[1]!, debut: texte.length, fin: texte.length + m[2]!.length, valeur: m[2]! });
    texte += m[2]!;
    curseur = m.index + m[0].length;
  }
  return { texte: texte + source.slice(curseur), attendus };
}

export interface Manque {
  fichier: string;
  type: string;
  valeur: string;
  /** En partie seulement : une partie de la valeur reste visible. */
  partiel: boolean;
}

export interface FauxPositif {
  fichier: string;
  type: string;
  valeur: string;
}

export interface Resultat {
  /** Par type attendu : nombre, trouvés en entier, trouvés en partie. */
  parType: Record<string, { attendus: number; entiers: number; partiels: number }>;
  attendus: number;
  entiers: number;
  partiels: number;
  detections: number;
  justes: number;
  /** Trouvés en entier / attendus. */
  rappel: number;
  /** Détections qui touchent un renseignement attendu / détections. */
  precision: number;
  manques: Manque[];
  fauxPositifs: FauxPositif[];
}

export const DOSSIER_CORPUS = join(import.meta.dirname, 'corpus');

/** Évalue la détection sur tous les documents du corpus. `modele` : ajoute les noms trouvés par le modèle. */
export async function evaluer(options: { modele?: boolean; dossier?: string } = {}): Promise<Resultat> {
  const dossier = options.dossier ?? DOSSIER_CORPUS;
  const r: Resultat = {
    parType: {},
    attendus: 0,
    entiers: 0,
    partiels: 0,
    detections: 0,
    justes: 0,
    rappel: 0,
    precision: 0,
    manques: [],
    fauxPositifs: [],
  };
  for (const fichier of readdirSync(dossier)
    .filter((f) => f.endsWith('.txt'))
    .sort()) {
    const { texte, attendus } = lireAnnotations(readFileSync(join(dossier, fichier), 'utf8'));
    let supplementaires: Entite[] = [];
    if (options.modele) {
      const { analyser } = await import('../src/cli/analyse.ts');
      const a = await analyser(texte, true);
      if (a.avertissement) throw new Error(a.avertissement);
      supplementaires = a.supplementaires;
    }
    const trouvees = detecter(texte, { supplementaires });

    // Caractères cachés par au moins une détection.
    const cache = new Uint8Array(texte.length);
    for (const e of trouvees) cache.fill(1, e.debut, e.fin);
    for (const a of attendus) {
      const stats = (r.parType[a.type] ??= { attendus: 0, entiers: 0, partiels: 0 });
      stats.attendus++;
      r.attendus++;
      const visibles = [...texte.slice(a.debut, a.fin)].filter((c, k) => /\S/.test(c) && !cache[a.debut + k]).length;
      const total = texte.slice(a.debut, a.fin).replace(/\s/g, '').length;
      if (visibles === 0) {
        stats.entiers++;
        r.entiers++;
      } else {
        const partiel = visibles < total;
        if (partiel) {
          stats.partiels++;
          r.partiels++;
        }
        r.manques.push({ fichier, type: a.type, valeur: a.valeur, partiel });
      }
    }
    for (const e of trouvees) {
      r.detections++;
      if (attendus.some((a) => e.debut < a.fin && a.debut < e.fin)) r.justes++;
      else r.fauxPositifs.push({ fichier, type: e.type, valeur: e.valeur });
    }
  }
  r.rappel = r.attendus ? r.entiers / r.attendus : 1;
  r.precision = r.detections ? r.justes / r.detections : 1;
  return r;
}

const pourcent = (x: number) => `${(100 * x).toFixed(1)} %`;

/** Tableau lisible du résultat. */
export function rapport(r: Resultat, details = false): string {
  const lignes = ['Type            Attendus  Trouvés  En partie  Manqués  Rappel'];
  for (const [type, s] of Object.entries(r.parType).sort()) {
    const manques = s.attendus - s.entiers - s.partiels;
    lignes.push(
      `${type.padEnd(15)} ${String(s.attendus).padStart(8)} ${String(s.entiers).padStart(8)} ${String(s.partiels).padStart(10)} ${String(manques).padStart(8)}  ${pourcent(s.entiers / s.attendus)}`,
    );
  }
  lignes.push(
    '',
    `Rappel : ${pourcent(r.rappel)} (${r.entiers} sur ${r.attendus} trouvés en entier, ${r.partiels} en partie)`,
  );
  lignes.push(
    `Précision : ${pourcent(r.precision)} (${r.detections - r.justes} faux positif(s) sur ${r.detections} détections)`,
  );
  if (details) {
    if (r.manques.length)
      lignes.push(
        '',
        'Manqués :',
        ...r.manques.map((m) => `  ${m.fichier}  ${m.type}  « ${m.valeur} »${m.partiel ? ' (en partie)' : ''}`),
      );
    if (r.fauxPositifs.length)
      lignes.push('', 'Faux positifs :', ...r.fauxPositifs.map((f) => `  ${f.fichier}  ${f.type}  « ${f.valeur} »`));
  }
  return lignes.join('\n');
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const modele = args.includes('--modele');
  process.stdout.write(`Corpus : ${DOSSIER_CORPUS} (${modele ? 'avec le modèle' : 'dictionnaire et règles'})\n\n`);
  process.stdout.write(rapport(await evaluer({ modele }), args.includes('--details')) + '\n');
}
