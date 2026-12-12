// Outil « tableau » : filtres, totaux et regroupements calculés sur le poste.
// Claude ne reçoit que les résultats, avec les libellés masqués (mêmes jetons que « lire »).
import { leve, plier } from '../core/index.ts';
import type { Coffre } from '../core/index.ts';
import { lettreColonne } from './lecture.ts';

export interface Filtre {
  colonne: string;
  /** =, !=, contient, >, >=, <, <=, vide, non_vide */
  op: string;
  valeur?: string | number;
}

export interface Calcul {
  /** somme, nombre, moyenne, min, max */
  op: string;
  colonne?: string;
}

export interface OptionsTableau {
  feuille?: string;
  filtres?: Filtre[];
  grouperPar?: string[];
  calculs?: Calcul[];
  /** Sans calcul : colonnes à afficher pour les lignes retenues. */
  colonnes?: string[];
  /** Ligne d'en-tête (1 = première ligne de la feuille) ; par défaut, la première qui ressemble à un en-tête. */
  ligneEntete?: number;
  limite?: number;
}

const JETON = /\[[A-Z][A-Z0-9_]*_\d+\]/;
const cle = (v: string) => plier(v).toLowerCase().replace(/\s+/g, ' ').trim();

/** « 1 234,56 », « 1,234.56 », « 12,50 $ », « (12,50) » → nombre ; sinon NaN. */
export function nombre(v: string): number {
  let t = v.replace(/[\s $€%]/g, '');
  if (t === '') return NaN;
  const negatif = /^\(.*\)$/.test(t);
  t = t.replace(/^\(|\)$/g, '');
  const virgule = t.lastIndexOf(',');
  const point = t.lastIndexOf('.');
  if (virgule !== -1 && point !== -1)
    t = virgule > point ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (virgule !== -1) t = t.replace(/,(?=\d{3}(\D|$))(?=.*,)/g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(t)) return NaN;
  return (negatif ? -1 : 1) * Number(t);
}

const formater = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ''));

interface Feuille {
  /** Lignes d'origine et masquées, découpées en cellules. */
  origine: string[][];
  masquees: string[][];
  /** Numéro de ligne (dans la feuille, 1 = première) de chaque ligne de données. */
  numeros: number[];
  entetes: string[];
  ligneEntete: number;
}

/** Découpe une ligne (tabulation, point-virgule ou virgule), en respectant les guillemets du CSV. */
function cellules(ligne: string, sep: string): string[] {
  const res: string[] = [];
  let courant = '';
  let guillemets = false;
  for (const c of ligne) {
    if (c === '"') guillemets = !guillemets;
    else if (c === sep && !guillemets) {
      res.push(courant);
      courant = '';
    } else courant += c;
  }
  res.push(courant);
  return res;
}

const estEntete = (cellules: string[]) => {
  const pleines = cellules.filter((c) => c.trim() !== '');
  return pleines.length >= 2 && pleines.every((c) => /\p{L}/u.test(c) && !/\d{3,}/.test(c));
};

function feuille(source: string, masque: string, nom: string | undefined, ligneEntete?: number): Feuille | string {
  const o = source.split('\n');
  const v = masque.split('\n');
  const titres = o.map((l, i) => (/^## Feuille : /.test(l) ? i : -1)).filter((i) => i >= 0);
  let debut = 0;
  let fin = o.length;
  if (nom !== undefined) {
    const i = titres.find((t) => v[t]!.slice('## Feuille : '.length).trim().toLowerCase() === nom.trim().toLowerCase());
    if (i === undefined)
      return `Feuille introuvable : « ${nom} ». Feuilles : ${titres.map((t) => v[t]!.slice(13)).join(', ') || '(aucune)'}.`;
    debut = i + 1;
    fin = titres.find((t) => t > i) ?? o.length;
  } else if (titres.length > 1) {
    return `Ce classeur a ${titres.length} feuilles : ${titres.map((t) => v[t]!.slice(13)).join(', ')}. Précise « feuille ».`;
  } else if (titres.length === 1) {
    debut = titres[0]! + 1;
  }

  const morceau = o.slice(debut, fin);
  const sep = morceau.some((l) => l.includes('\t')) ? '\t' : morceau.some((l) => l.includes(';')) ? ';' : ',';
  const lignes = morceau.map((l) => cellules(l, sep));
  const lignesMasquees = v.slice(debut, fin).map((l) => cellules(l, sep));
  const h = ligneEntete !== undefined ? ligneEntete - 1 : lignes.findIndex(estEntete);
  if (h < 0 || h >= lignes.length) return 'Aucune ligne d’en-tête trouvée ; précise « ligne_entete ».';

  const res: Feuille = {
    origine: [],
    masquees: [],
    numeros: [],
    entetes: lignes[h]!.map((c) => c.trim()),
    ligneEntete: h + 1,
  };
  for (let i = h + 1; i < lignes.length; i++) {
    if (lignes[i]!.every((c) => c.trim() === '')) continue;
    if (lignesMasquees[i]!.length !== lignes[i]!.length) continue; // ne devrait pas arriver : un jeton ne traverse pas une cellule
    res.origine.push(lignes[i]!);
    res.masquees.push(lignesMasquees[i]!);
    res.numeros.push(i + 1);
  }
  return res;
}

/** Une colonne par son en-tête (sans accents ni majuscules, ou début unique) ou par sa lettre (A, B, AA). */
function colonne(f: Feuille, nom: string): number | string {
  const c = cle(nom);
  const exacte = f.entetes.findIndex((e) => cle(e) === c);
  if (exacte !== -1) return exacte;
  const debut = f.entetes.map((e, i) => (cle(e).startsWith(c) ? i : -1)).filter((i) => i >= 0);
  if (debut.length === 1) return debut[0]!;
  if (/^[A-Z]{1,3}$/.test(nom.trim())) {
    for (let i = 0; i < Math.max(f.entetes.length, 702); i++) if (lettreColonne(i) === nom.trim()) return i;
  }
  return `Colonne introuvable ou ambiguë : « ${nom} ». Colonnes : ${f.entetes
    .map((e, i) => (e ? `${lettreColonne(i)}=${e}` : ''))
    .filter(Boolean)
    .join(', ')}.`;
}

/** Calcule et met en forme le résultat (texte masqué seulement). */
export function interrogerTableau(
  source: string,
  masque: string,
  coffre: Coffre,
  o: OptionsTableau,
): { texte: string; erreur?: string } {
  const f = feuille(source, masque, o.feuille, o.ligneEntete);
  if (typeof f === 'string') return { texte: '', erreur: f };
  const limite = Math.min(Math.max(1, o.limite ?? 100), 500);
  const col = (nom: string) => {
    const r = colonne(f, nom);
    if (typeof r === 'string') throw new Error(r);
    return r;
  };
  /** Une colonne qui contient des jetons : on n'y filtre que par jeton (sinon, on pourrait deviner un nom). */
  const sensible = (i: number) => f.masquees.some((l) => JETON.test(l[i] ?? ''));

  try {
    // Filtres, évalués sur les vraies valeurs, sur le poste.
    let rangs = f.origine.map((_, i) => i);
    for (const filtre of o.filtres ?? []) {
      const i = col(filtre.colonne);
      const op = filtre.op.trim().toLowerCase();
      const brute = filtre.valeur === undefined ? '' : String(filtre.valeur);
      if (
        sensible(i) &&
        !['vide', 'non_vide'].includes(op) &&
        !(['=', '!='].includes(op) && JETON.test(brute) && brute.replace(/\[[A-Z][A-Z0-9_]*_\d+\]/g, '').trim() === '')
      ) {
        throw new Error(
          `La colonne « ${f.entetes[i]} » contient des renseignements masqués : on n'y filtre qu'avec « = » ou « != » et un jeton (ex. [PERSONNE_12]), ou avec « vide » / « non_vide ».`,
        );
      }
      const valeur = leve(brute, coffre);
      const n = nombre(valeur);
      rangs = rangs.filter((r) => {
        const cellule = f.origine[r]![i] ?? '';
        switch (op) {
          case '=':
            return cle(cellule) === cle(valeur) || (!Number.isNaN(n) && nombre(cellule) === n);
          case '!=':
            return !(cle(cellule) === cle(valeur) || (!Number.isNaN(n) && nombre(cellule) === n));
          case 'contient':
            return cle(cellule).includes(cle(valeur));
          case '>':
            return nombre(cellule) > n;
          case '>=':
            return nombre(cellule) >= n;
          case '<':
            return nombre(cellule) < n;
          case '<=':
            return nombre(cellule) <= n;
          case 'vide':
            return cellule.trim() === '';
          case 'non_vide':
            return cellule.trim() !== '';
          default:
            throw new Error(
              `Opération de filtre inconnue : « ${filtre.op} » (=, !=, contient, >, >=, <, <=, vide, non_vide).`,
            );
        }
      });
    }

    const entete = `[aliasqc] Tableau : en-tête à la ligne ${f.ligneEntete}, ${f.origine.length} ligne(s) de données, ${rangs.length} retenue(s).`;

    // Sans calcul : les lignes retenues, masquées.
    if (!o.calculs || o.calculs.length === 0) {
      const cols = (o.colonnes ?? f.entetes)
        .map((c, k) => (o.colonnes ? col(c) : k))
        .filter((i) => (f.entetes[i] ?? '') !== '' || o.colonnes);
      const lignes = rangs
        .slice(0, limite)
        .map((r) => [String(f.numeros[r]), ...cols.map((i) => f.masquees[r]![i] ?? '')].join('\t'));
      const suite =
        rangs.length > limite
          ? `\n[aliasqc] ${rangs.length - limite} autre(s) ligne(s) ; augmente « limite » (max 500) ou ajoute des filtres.`
          : '';
      return { texte: `${entete}\n\nLigne\t${cols.map((i) => f.entetes[i]).join('\t')}\n${lignes.join('\n')}${suite}` };
    }

    // Avec calculs : regroupement par les vraies valeurs, libellés masqués.
    const groupes = (o.grouperPar ?? []).map(col);
    const parGroupe = new Map<string, { libelle: string[]; rangs: number[] }>();
    for (const r of rangs) {
      const k = groupes.map((i) => cle(f.origine[r]![i] ?? '')).join('\u0000');
      const g = parGroupe.get(k) ?? { libelle: groupes.map((i) => f.masquees[r]![i] ?? ''), rangs: [] };
      g.rangs.push(r);
      parGroupe.set(k, g);
    }
    const calculs = o.calculs.map((c) => ({
      op: c.op.trim().toLowerCase(),
      i: c.colonne !== undefined ? col(c.colonne) : undefined,
    }));
    const titres = calculs.map((c) => (c.i === undefined ? c.op : `${c.op}(${f.entetes[c.i]})`));
    const lignes = [...parGroupe.values()].slice(0, limite).map((g) => {
      const valeurs = calculs.map((c) => {
        if (c.op === 'nombre' && c.i === undefined) return String(g.rangs.length);
        if (c.i === undefined) throw new Error(`« ${c.op} » demande une colonne.`);
        const nums = g.rangs.map((r) => nombre(f.origine[r]![c.i!] ?? '')).filter((x) => !Number.isNaN(x));
        switch (c.op) {
          case 'somme':
            return formater(nums.reduce((s, x) => s + x, 0));
          case 'nombre':
            return String(g.rangs.filter((r) => (f.origine[r]![c.i!] ?? '').trim() !== '').length);
          case 'moyenne':
            return nums.length ? formater(nums.reduce((s, x) => s + x, 0) / nums.length) : '';
          case 'min':
            return nums.length ? formater(Math.min(...nums)) : '';
          case 'max':
            return nums.length ? formater(Math.max(...nums)) : '';
          default:
            throw new Error(`Calcul inconnu : « ${c.op} » (somme, nombre, moyenne, min, max).`);
        }
      });
      return [...g.libelle, ...valeurs].join('\t');
    });
    const suite =
      parGroupe.size > limite
        ? `\n[aliasqc] ${parGroupe.size - limite} autre(s) groupe(s) ; augmente « limite » ou ajoute des filtres.`
        : '';
    return {
      texte: `${entete}\n\n${[...groupes.map((i) => f.entetes[i]), ...titres].join('\t')}\n${lignes.join('\n')}${suite}`,
    };
  } catch (err) {
    return { texte: '', erreur: err instanceof Error ? err.message : String(err) };
  }
}
