import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import lireExcel from 'read-excel-file/node';
import { Coffre } from '../src/core/index.ts';
import { copier } from '../src/cli/copie.ts';
import { pdf, xlsxComplet } from './outils/documents.ts';

const temp = mkdtempSync(join(tmpdir(), 'aliasqc-copie-'));
after(() => rmSync(temp, { recursive: true, force: true }));
let n = 0;
function dossiers() {
  const d = join(temp, `cas${++n}`);
  mkdirSync(join(d, 'documents'), { recursive: true });
  return { src: join(d, 'documents'), vers: join(d, 'documents-masque') };
}
const options = (vers: string, substituts = false) => ({
  vers,
  coffre: new Coffre(),
  substituts,
  modele: false,
  jamais: [] as string[],
});
const toutLeTexte = (chemin: string) =>
  Object.values(unzipSync(new Uint8Array(readFileSync(chemin))))
    .map((o) => strFromU8(o))
    .join('\n');

const PAIE = {
  feuilles: [
    {
      nom: 'Paie',
      lignes: [
        ['Matricule', 'Employé', 'Métier', 'Heures', 'Montant'],
        ['BAR017', 'Julie Tremblay', 'Soudeur', 40, 1221.88],
        ['GAG002', 'Marc Gagnon', 'Foreman', 38, 845.5],
      ] as (string | number)[][],
    },
    {
      nom: 'Notes',
      lignes: [
        ['Date', 'Note'],
        ['2026-11-02', 'Approuvé par Julie Tremblay'],
      ] as (string | number)[][],
    },
  ],
  auteur: 'Julie Tremblay',
  commentaire: 'Vérifier avec Marc Gagnon',
};

describe('aliasqc copie : Excel au même format', () => {
  it('cellules masquées, nombres, styles et feuilles gardés ; aucune trace des vraies valeurs', async () => {
    const { src, vers } = dossiers();
    writeFileSync(join(src, 'paie.xlsx'), xlsxComplet(PAIE));
    const [r] = await copier(src, options(vers));
    assert.equal(r?.statut, 'copie', r?.notes.join(' ') ?? '');

    const copie = join(vers, 'paie.xlsx');
    const feuilles = await lireExcel(copie);
    assert.deepEqual(
      feuilles.map((f) => f.sheet),
      ['Paie', 'Notes'],
    );
    assert.deepEqual(feuilles[0]!.data[1], ['[MATRICULE_1]', '[PERSONNE_1]', 'Soudeur', 40, 1221.88]);
    assert.deepEqual(feuilles[1]!.data[1], ['2026-11-02', 'Approuvé par [PERSONNE_1]']);

    const brut = toutLeTexte(copie);
    assert.doesNotMatch(brut, /Tremblay|Gagnon|BAR017|GAG002/); // textes partagés, auteur, commentaire
    assert.match(brut, /s="1" t="inlineStr"/); // style de cellule gardé
  });

  it('filet de sécurité : une valeur cachée ailleurs (CDATA) fait refuser la copie', async () => {
    const { src, vers } = dossiers();
    writeFileSync(
      join(src, 'piege.xlsx'),
      xlsxComplet({
        ...PAIE,
        extra: { nom: 'xl/pivotCache/pivotCacheRecords1.xml', contenu: '<r><![CDATA[Julie Tremblay]]></r>' },
      }),
    );
    const [r] = await copier(src, options(vers));
    assert.equal(r?.statut, 'refuse');
    assert.match(r?.notes.join(' ') ?? '', /pivotCacheRecords1\.xml/);
    assert.equal(existsSync(join(vers, 'piege.xlsx')), false);
  });

  it('substituts : faux de même format, toujours les mêmes', async () => {
    const { src, vers } = dossiers();
    writeFileSync(join(src, 'paie.xlsx'), xlsxComplet(PAIE));
    await copier(src, options(vers, true));
    const [paie, notes] = await lireExcel(join(vers, 'paie.xlsx'));
    const [matricule, nom] = paie!.data[1] as string[];
    assert.match(matricule!, /^[XQZ]{3}\d{3}$/);
    assert.doesNotMatch(nom!, /\[|Tremblay/);
    assert.equal(notes!.data[1]![1], `Approuvé par ${nom ?? ''}`);
  });
});

describe('aliasqc copie : autres formats et noms de fichiers', () => {
  it('CSV en Windows-1252 : accents gardés, copie en UTF-8 ; nom de fichier masqué', async () => {
    const { src, vers } = dossiers();
    writeFileSync(
      join(src, 'Paie Julie Tremblay.csv'),
      Buffer.from('Employé;Métier\nJulie Tremblay;Soudeur\n', 'latin1'),
    );
    const [r] = await copier(src, options(vers));
    assert.equal(r?.cible, 'Paie [PERSONNE_1].csv');
    assert.equal(r?.nom, 'Paie [PERSONNE_1].csv');
    assert.equal(readFileSync(join(vers, 'Paie [PERSONNE_1].csv'), 'utf8'), 'Employé;Métier\n[PERSONNE_1];Soudeur\n');
  });

  it('PDF → .md masqué ; image ignorée ; sous-dossiers reproduits', async () => {
    const { src, vers } = dossiers();
    mkdirSync(join(src, 'lettres'));
    writeFileSync(join(src, 'lettres', 'lettre.pdf'), pdf('Madame Nkechi Okonkwo, NAS 046 454 286'));
    writeFileSync(join(src, 'photo.png'), Buffer.from([0x89, 0x50, 0x00, 0x47]));
    const rapports = await copier(src, options(vers));
    assert.deepEqual(rapports.map((r) => r.statut).sort(), ['copie', 'ignore']);
    const md = readFileSync(join(vers, 'lettres', 'lettre.pdf.md'), 'utf8');
    assert.match(md, /Madame \[PERSONNE_1\], NAS \[NAS_1\]/);
    assert.deepEqual(readdirSync(vers).sort(), ['lettres']);
  });

  it('outil MCP copier : rapport avec noms masqués seulement', async () => {
    const { traiterMessage } = await import('../src/cli/mcp.ts');
    const { src, vers } = dossiers();
    writeFileSync(join(src, 'Paie Julie Tremblay.xlsx'), xlsxComplet(PAIE));
    const r = (await traiterMessage(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'copier', arguments: { chemin: src, vers } } },
      { coffre: join(temp, `coffre-mcp-${n}.json`), version: 't', modele: false },
    )) as { result: { content: { text: string }[] } };
    const t = r.result.content[0]?.text ?? '';
    assert.match(t, /Paie \[PERSONNE_1\]\.xlsx : copié/);
    assert.doesNotMatch(t, /Tremblay/);
    assert.ok(existsSync(join(vers, 'Paie [PERSONNE_1].xlsx')));
  });

  it('refuse d’écrire dans le dossier source', async () => {
    const { src } = dossiers();
    await assert.rejects(copier(src, options(src)), /différent du dossier source/);
  });
});

describe('aliasqc copie : le XML n’est réécrit que là où il le faut', () => {
  it('références numériques (« &#10; ») gardées telles quelles, même dans un attribut masqué', async () => {
    const { src, vers } = dossiers();
    const validation = '<x prompt="Ligne 1&#10;Ligne 2" note="Julie Tremblay&#10;Soudeur">Texte&#13;suite &#x41;</x>';
    writeFileSync(
      join(src, 'paie.xlsx'),
      xlsxComplet({ ...PAIE, extra: { nom: 'xl/validation.xml', contenu: validation } }),
    );
    const [r] = await copier(src, options(vers));
    assert.equal(r?.statut, 'copie', r?.notes.join(' ') ?? '');
    const xml = strFromU8(unzipSync(new Uint8Array(readFileSync(join(vers, 'paie.xlsx'))))['xl/validation.xml']!);
    assert.equal(xml, '<x prompt="Ligne 1&#10;Ligne 2" note="[PERSONNE_1]&#10;Soudeur">Texte&#13;suite &#x41;</x>');
  });

  it('lireXml décode en une seule passe', async () => {
    const { lireXml } = await import('../src/cli/copie.ts');
    assert.equal(lireXml('A&amp;lt;B &#74;ulie &#x54;remblay &#99999999;'), 'A&lt;B Julie Tremblay &#99999999;');
  });
});
