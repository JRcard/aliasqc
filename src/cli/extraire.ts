import { readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import { etape, type Suivi } from './suivi.ts';

// Variantes Office de même format : modèles (.dotx, .xltx) et fichiers avec macros (.docm, .xlsm).
const WORD = new Set(['.docx', '.docm', '.dotx', '.dotm']);
const EXCEL = new Set(['.xlsx', '.xlsm', '.xltx', '.xltm']);

/** Documents qu’aliasqc sait ouvrir et que le hook redirige toujours vers l'outil aliasqc. */
export const DOCUMENTS = new Set(['.pdf', ...WORD, ...EXCEL]);

const TAILLE_MAX = 50 * 1024 * 1024;

/**
 * UTF-8, sinon Windows-1252 : un CSV exporté d'Excel sous Windows n'est souvent pas en UTF-8,
 * et le lire comme tel abîmerait les accents (et les noms qu'on doit reconnaître).
 */
export function decoderTexte(octets: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(octets).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(octets);
  }
}

export const estBinaire = (octets: Uint8Array): boolean => octets.subarray(0, 8000).includes(0);

function cellule(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).replace(/[\t\r\n]+/g, ' ');
}

/**
 * Retire les colonnes vides à droite et les lignes vides à la fin ; une suite de lignes vides
 * au milieu n'en garde qu'une (une ligne vide sépare deux tableaux). Garde le numéro de ligne Excel.
 */
export function nettoyerFeuilleAvecRangees(lignes: string[][]): { lignes: string[]; rangees: (number | undefined)[] } {
  const res: string[] = [];
  const rangees: (number | undefined)[] = [];
  lignes.forEach((cellules, i) => {
    let n = cellules.length;
    while (n > 0 && cellules[n - 1]!.trim() === '') n--;
    const ligne = cellules.slice(0, n).join('\t');
    if (ligne === '' && (res.length === 0 || res.at(-1) === '')) return;
    res.push(ligne);
    rangees.push(ligne === '' ? undefined : i + 1);
  });
  while (res.length > 0 && res.at(-1) === '') {
    res.pop();
    rangees.pop();
  }
  return { lignes: res, rangees };
}

export const nettoyerFeuille = (lignes: string[][]): string[] => nettoyerFeuilleAvecRangees(lignes).lignes;

/** Excel : une section « ## Feuille : X » par feuille, et le numéro de ligne Excel de chaque ligne de texte. */
async function lireExcel(chemin: string): Promise<{ texte: string; rangees: (number | undefined)[] }> {
  const { default: lire } = await import('read-excel-file/node');
  const lignes: string[] = [];
  const rangees: (number | undefined)[] = [];
  (await lire(chemin)).forEach(({ sheet, data }, i) => {
    if (i > 0) {
      lignes.push('');
      rangees.push(undefined);
    }
    const f = nettoyerFeuilleAvecRangees(data.map((l) => l.map(cellule)));
    lignes.push(`## Feuille : ${sheet}`, ...f.lignes);
    rangees.push(undefined, ...f.rangees);
  });
  return { texte: lignes.join('\n'), rangees };
}

export interface Document {
  texte: string;
  /** Pages lues par OCR (PDF scanné). */
  pagesOcr: number[];
  /** Excel : numéro de ligne Excel de chaque ligne du texte (undefined pour les titres et les lignes vides). */
  rangees?: (number | undefined)[];
}

/** Moins de caractères que ça sur une page : elle est sans doute scannée. */
const TEXTE_MINIMUM = 20;

/**
 * PDF : texte de chaque page ; une page sans texte (scannée) passe par l'OCR local.
 * Lève une erreur claire si rien n'a pu être lu, plutôt que de rendre une page vide.
 */
async function lirePdf(chemin: string, suivi?: Suivi): Promise<Document> {
  const { extractImages, extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(chemin)));
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = [...text];
  const pagesOcr: number[] = [];
  let erreurOcr: string | undefined;
  const scannees = pages.filter((p) => p.replace(/\s/g, '').length < TEXTE_MINIMUM).length;
  let lues = 0;

  for (let i = 0; i < pages.length; i++) {
    if (pages[i]!.replace(/\s/g, '').length >= TEXTE_MINIMUM) continue;
    // Hors du try : une annulation arrête la lecture, elle n'est pas une erreur d'OCR.
    await etape(suivi, `OCR de la page ${i + 1}`, ++lues, scannees);
    try {
      const { chargerOcr } = await import('./ocr.ts');
      const ocr = await chargerOcr();
      const images = await extractImages(pdf, i + 1, { format: 'png' });
      const textes: string[] = [];
      for (const image of images.filter((im) => im.width >= 200 && im.height >= 50))
        textes.push(await ocr.reconnaitre(image.data));
      if (textes.join('').trim()) {
        pages[i] = textes.join('\n').trim();
        pagesOcr.push(i + 1);
      }
    } catch (err) {
      erreurOcr = err instanceof Error ? err.message.split('\n')[0] : String(err);
      break;
    }
  }

  const vides = pages.map((p, i) => (p.replace(/\s/g, '') === '' ? i + 1 : 0)).filter(Boolean);
  if (vides.length === pages.length) {
    throw new Error(
      `aucun texte n'a pu être extrait de ce PDF (${pages.length} page(s)) : c'est sans doute un scan` +
        (erreurOcr
          ? `, et l'OCR local a échoué (${erreurOcr}).`
          : ' que l’OCR n’a pas pu lire (image floue ou sans texte).') +
        ' Ne le lis pas autrement : demande à l’utilisateur une version texte du document.',
    );
  }
  const texte = pages
    .map((p, i) => `--- page ${i + 1}${pagesOcr.includes(i + 1) ? ' (OCR)' : ''} ---\n${p}`)
    .join('\n\n');
  return { texte, pagesOcr };
}

/** Comme extraireTexte, avec les pages lues par OCR. `suivi` : avancement de l'OCR, page par page, et annulation. */
export async function extraireDocument(chemin: string, suivi?: Suivi): Promise<Document> {
  if (extname(chemin).toLowerCase() === '.pdf') {
    statSync(chemin);
    return lirePdf(chemin, suivi);
  }
  if (EXCEL.has(extname(chemin).toLowerCase())) return { ...(await lireExcel(chemin)), pagesOcr: [] };
  return { texte: await extraireTexte(chemin), pagesOcr: [] };
}

/** Extrait le texte d'un fichier. Les bibliothèques ne sont chargées qu'au besoin. */
export async function extraireTexte(chemin: string): Promise<string> {
  const infos = statSync(chemin);
  if (!infos.isFile()) throw new Error(`Ce n'est pas un fichier : ${chemin}`);
  if (infos.size > TAILLE_MAX) throw new Error('Fichier trop gros (plus de 50 Mo).');
  const ext = extname(chemin).toLowerCase();

  if (ext === '.pdf') return (await lirePdf(chemin)).texte;

  if (WORD.has(ext)) {
    const { default: mammoth } = await import('mammoth');
    return (await mammoth.extractRawText({ path: chemin })).value;
  }

  if (EXCEL.has(ext)) return (await lireExcel(chemin)).texte;

  const octets = readFileSync(chemin);
  if (estBinaire(octets))
    throw new Error(
      `Format non pris en charge (${ext || 'binaire'}). Formats : texte, CSV, PDF, Word (.docx, .docm), Excel (.xlsx, .xlsm).`,
    );
  return decoderTexte(octets);
}
