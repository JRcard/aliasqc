// Fabrique de petits documents fictifs pour les tests (PDF, Word, Excel).
import { strToU8, zipSync } from 'fflate';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const echapper = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** PDF d'une page, texte ASCII seulement (police Helvetica standard). */
export function pdf(texte: string): Buffer {
  const contenu = `BT /F1 12 Tf 72 720 Td (${texte.replace(/[()\\]/g, '\\$&')}) Tj ET`;
  const objets = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${contenu.length} >>\nstream\n${contenu}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let sortie = '%PDF-1.4\n';
  const positions: number[] = [];
  objets.forEach((o, i) => {
    positions.push(sortie.length);
    sortie += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = sortie.length;
  sortie += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n`;
  for (const p of positions) sortie += `${String(p).padStart(10, '0')} 00000 n \n`;
  sortie += `trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(sortie, 'latin1');
}

/** Document Word minimal : un paragraphe par ligne. */
export function docx(lignes: string[]): Buffer {
  const corps = lignes.map((l) => `<w:p><w:r><w:t xml:space="preserve">${echapper(l)}</w:t></w:r></w:p>`).join('');
  return Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8(
        `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
      ),
      '_rels/.rels': strToU8(
        `${XML}<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>`,
      ),
      'word/document.xml': strToU8(
        `${XML}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${corps}</w:body></w:document>`,
      ),
    }),
  );
}

/** Classeur Excel minimal : une feuille, cellules en texte. */
export function xlsx(feuille: string, lignes: string[][]): Buffer {
  const col = (i: number) => String.fromCharCode(65 + i);
  const donnees = lignes
    .map(
      (l, r) =>
        `<row r="${r + 1}">` +
        l.map((v, c) => `<c r="${col(c)}${r + 1}" t="inlineStr"><is><t>${echapper(v)}</t></is></c>`).join('') +
        '</row>',
    )
    .join('');
  const SS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  return Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8(
        `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
      ),
      '_rels/.rels': strToU8(
        `${XML}<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
      'xl/workbook.xml': strToU8(
        `${XML}<workbook xmlns="${SS}" xmlns:r="${OFFICE}"><sheets><sheet name="${echapper(feuille)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      'xl/_rels/workbook.xml.rels': strToU8(
        `${XML}<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
      ),
      'xl/worksheets/sheet1.xml': strToU8(
        `${XML}<worksheet xmlns="${SS}"><sheetData>${donnees}</sheetData></worksheet>`,
      ),
    }),
  );
}

/**
 * Classeur plus réaliste : textes partagés (comme Excel), styles, auteur, commentaire,
 * et une partie supplémentaire au choix (pour tester le filet de sécurité de « aliasqc copie »).
 */
export function xlsxComplet(o: {
  feuilles: { nom: string; lignes: (string | number)[][] }[];
  auteur?: string;
  commentaire?: string;
  extra?: { nom: string; contenu: string };
}): Buffer {
  const SS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const partages: string[] = [];
  const indice = (t: string) => {
    const i = partages.indexOf(t);
    return i >= 0 ? i : partages.push(t) - 1;
  };
  const col = (i: number) => String.fromCharCode(65 + i);
  const feuilles = o.feuilles.map((f) =>
    f.lignes
      .map(
        (l, r) =>
          `<row r="${r + 1}">` +
          l
            .map((v, c) =>
              typeof v === 'number'
                ? `<c r="${col(c)}${r + 1}" s="2"><v>${v}</v></c>`
                : `<c r="${col(c)}${r + 1}" s="1" t="s"><v>${indice(v)}</v></c>`,
            )
            .join('') +
          '</row>',
      )
      .join(''),
  );
  const fichiers: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${o.feuilles.map((_, k) => `<Override PartName="/xl/worksheets/sheet${k + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    ),
    '_rels/.rels': strToU8(
      `${XML}<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    'xl/workbook.xml': strToU8(
      `${XML}<workbook xmlns="${SS}" xmlns:r="${OFFICE}"><sheets>${o.feuilles.map((f, k) => `<sheet name="${echapper(f.nom)}" sheetId="${k + 1}" r:id="rId${k + 1}"/>`).join('')}</sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `${XML}<Relationships xmlns="${RELS}">${o.feuilles.map((_, k) => `<Relationship Id="rId${k + 1}" Type="${OFFICE}/worksheet" Target="worksheets/sheet${k + 1}.xml"/>`).join('')}<Relationship Id="rIdS" Type="${OFFICE}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rIdT" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>`,
    ),
    ...Object.fromEntries(
      feuilles.map((d, k) => [
        `xl/worksheets/sheet${k + 1}.xml`,
        strToU8(`${XML}<worksheet xmlns="${SS}"><sheetData>${d}</sheetData></worksheet>`),
      ]),
    ),
    'xl/styles.xml': strToU8(
      `${XML}<styleSheet xmlns="${SS}"><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="0"/><xf numFmtId="2"/></cellXfs></styleSheet>`,
    ),
    'xl/sharedStrings.xml': strToU8(
      `${XML}<sst xmlns="${SS}" count="${partages.length}" uniqueCount="${partages.length}">${partages.map((t) => `<si><t>${echapper(t)}</t></si>`).join('')}</sst>`,
    ),
  };
  if (o.auteur) {
    fichiers['docProps/core.xml'] = strToU8(
      `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>${echapper(o.auteur)}</dc:creator><cp:lastModifiedBy>${echapper(o.auteur)}</cp:lastModifiedBy></cp:coreProperties>`,
    );
  }
  if (o.commentaire)
    fichiers['xl/comments1.xml'] = strToU8(
      `${XML}<comments xmlns="${SS}"><commentList><comment ref="A2"><text><t>${echapper(o.commentaire)}</t></text></comment></commentList></comments>`,
    );
  if (o.extra) fichiers[o.extra.nom] = strToU8(o.extra.contenu);
  return Buffer.from(zipSync(fichiers));
}
