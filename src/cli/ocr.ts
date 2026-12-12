// OCR local des PDF scannés (tesseract.js, français). Chargé seulement si une page n'a pas de texte.
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const dossierOcr = (): string => process.env['ALIASQC_OCR'] ?? join(homedir(), '.aliasqc', 'ocr');

/** Une image de moins de 2 000 pixels de large est agrandie ×2 : l'OCR lit mieux les petits caractères. */
async function agrandir(image: Uint8Array): Promise<Buffer> {
  const tampon = Buffer.from(image);
  try {
    const { default: sharp } = await import('sharp');
    const { width = 0 } = await sharp(tampon).metadata();
    if (width === 0 || width >= 2000) return tampon;
    return await sharp(tampon)
      .resize({ width: width * 2, kernel: 'lanczos3' })
      .png()
      .toBuffer();
  } catch {
    return tampon; // sharp absent : image telle quelle
  }
}

/** Trois espaces ou plus séparent deux colonnes : tabulation. */
export const enTableau = (texte: string): string =>
  texte
    .split('\n')
    .map((l) => l.trim().replace(/ {3,}/g, '\t'))
    .join('\n')
    .trim();

type Reconnaisseur = (image: Uint8Array) => Promise<string>;
let chargement: Promise<{ reconnaitre: Reconnaisseur; fermer: () => Promise<void> }> | undefined;

/** Démarre l'OCR une fois par processus. La langue française (quelques Mo) est téléchargée au premier usage. */
export function chargerOcr() {
  chargement ??= (async () => {
    const { createWorker } = await import('tesseract.js');
    mkdirSync(dossierOcr(), { recursive: true }); // tesseract.js ne crée pas le dossier de cache
    const worker = await createWorker('fra', 1, { cachePath: dossierOcr(), logger: () => {}, errorHandler: () => {} });
    // La page est lue comme un seul bloc et les espaces entre les mots sont gardées : les colonnes d'un
    // tableau restent alignées, et une série d'espaces devient une tabulation (un vrai tableau pour aliasqc).
    await worker.setParameters({ tessedit_pageseg_mode: '6' as never, preserve_interword_spaces: '1' });
    return {
      reconnaitre: async (image: Uint8Array) => enTableau((await worker.recognize(await agrandir(image))).data.text),
      fermer: async () => {
        chargement = undefined;
        await worker.terminate();
      },
    };
  })();
  chargement.catch(() => (chargement = undefined));
  return chargement;
}

export async function fermerOcr(): Promise<void> {
  if (chargement) await (await chargement).fermer().catch(() => {});
}
