import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { traiterMessage } from '../src/cli/mcp.ts';
import { docx, pdf, xlsx } from './outils/documents.ts';

const racine = join(import.meta.dirname, '..');
const temp = mkdtempSync(join(tmpdir(), 'aliasqc-mcp-'));
after(() => rmSync(temp, { recursive: true, force: true }));
const options = { coffre: join(temp, 'coffre.json'), version: 'test', modele: false };

let id = 0;
async function outil(name: string, args: Record<string, string>) {
  const r = (await traiterMessage(
    { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } },
    options,
  )) as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  return { texte: r.result.content[0]?.text ?? '', erreur: r.result.isError ?? false };
}

describe('MCP : protocole', () => {
  it('initialize renvoie les capacités et les instructions', async () => {
    const r = (await traiterMessage(
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      options,
    )) as {
      result: { protocolVersion: string; capabilities: object; instructions: string };
    };
    assert.equal(r.result.protocolVersion, '2025-06-18');
    assert.deepEqual(r.result.capabilities, { tools: {} });
    assert.match(r.result.instructions, /lire/);
  });

  it('tools/list expose lire, tableau et ecrire', async () => {
    const r = (await traiterMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, options)) as {
      result: { tools: { name: string }[] };
    };
    assert.deepEqual(
      r.result.tools.map((t) => t.name),
      ['lire', 'tableau', 'copier', 'ecrire'],
    );
  });

  it('notification : aucune réponse ; méthode inconnue : erreur', async () => {
    assert.equal(await traiterMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, options), undefined);
    const r = (await traiterMessage({ jsonrpc: '2.0', id: 3, method: 'n/importe' }, options)) as {
      error: { code: number };
    };
    assert.equal(r.error.code, -32601);
  });
});

describe('MCP : lire', () => {
  it('fichier texte', async () => {
    const r = await outil('lire', { chemin: join(racine, 'fixtures', 'courriel-client.txt') });
    assert.match(r.texte, /9 renseignement/);
    assert.match(r.texte, /\[NAS_1\]/);
    assert.doesNotMatch(r.texte, /046 454 286|julie\.levesque@exemple\.ca/);
  });

  it('PDF', async () => {
    const chemin = join(temp, 'dossier.pdf');
    writeFileSync(chemin, pdf('Client: NAS 046 454 286, courriel julie@exemple.ca'));
    const r = await outil('lire', { chemin });
    assert.equal(r.erreur, false, r.texte);
    assert.match(r.texte, /NAS \[NAS_\d+\], courriel \[COURRIEL_\d+\]/);
  });

  it('Word', async () => {
    const chemin = join(temp, 'lettre.docx');
    writeFileSync(chemin, docx(['Madame,', 'Votre carte RAMQ LEVM 4560 1512 est expirée.']));
    const r = await outil('lire', { chemin });
    assert.equal(r.erreur, false, r.texte);
    assert.match(r.texte, /carte RAMQ \[RAMQ_1\] est expirée/);
  });

  it('Excel', async () => {
    const chemin = join(temp, 'clients.xlsx');
    writeFileSync(
      chemin,
      xlsx('Clients', [
        ['Nom', 'Téléphone', 'Code postal'],
        ['Julie', '418 555-0142', 'G1R 4P5'],
      ]),
    );
    const r = await outil('lire', { chemin });
    assert.equal(r.erreur, false, r.texte);
    assert.match(r.texte, /## Feuille : Clients/);
    assert.match(r.texte, /\[PERSONNE_\d+\]\t\[TELEPHONE_\d+\]\t\[CODE_POSTAL_\d+\]/);
  });

  it('variantes Office : Excel avec macros (.xlsm) et Word avec macros (.docm)', async () => {
    const xlsm = join(temp, 'budget.xlsm');
    writeFileSync(xlsm, xlsx('Budget', [['Courriel'], ['julie@exemple.ca']]));
    const docm = join(temp, 'gabarit.docm');
    writeFileSync(docm, docx(['NAS 046 454 286']));
    const a = await outil('lire', { chemin: xlsm });
    const b = await outil('lire', { chemin: docm });
    assert.equal(a.erreur, false, a.texte);
    assert.equal(b.erreur, false, b.texte);
    assert.match(a.texte, /\[COURRIEL_\d+\]/);
    assert.match(b.texte, /\[NAS_\d+\]/);
  });

  it('fichier introuvable ou binaire : erreur lisible', async () => {
    assert.equal((await outil('lire', { chemin: join(temp, 'absent.txt') })).erreur, true);
    const image = join(temp, 'image.png');
    writeFileSync(image, Buffer.from([0x89, 0x50, 0x00, 0x47]));
    const r = await outil('lire', { chemin: image });
    assert.equal(r.erreur, true);
    assert.match(r.texte, /Format non pris en charge/);
  });
});

describe('MCP : ecrire', () => {
  it('remet les vraies valeurs dans le fichier, sans les renvoyer à Claude', async () => {
    await outil('lire', { chemin: join(racine, 'fixtures', 'courriel-client.txt') });
    const chemin = join(temp, 'sortie', 'reponse.md');
    const r = await outil('ecrire', { chemin, contenu: 'Bonjour, votre NAS [NAS_1] et [NAS_99].' });
    assert.equal(r.erreur, false, r.texte);
    assert.match(r.texte, /1 jeton\(s\) remplacé/);
    assert.match(r.texte, /1 jeton\(s\) inconnu/);
    assert.doesNotMatch(r.texte, /046 454 286/);
    assert.equal(readFileSync(chemin, 'utf8'), 'Bonjour, votre NAS 046 454 286 et [NAS_99].');
  });

  it('refuse les formats binaires', async () => {
    assert.equal((await outil('ecrire', { chemin: join(temp, 'x.docx'), contenu: 'a' })).erreur, true);
  });
});

describe('MCP : bout en bout sur l’entrée standard', () => {
  it('aliasqc mcp répond ligne par ligne', () => {
    const messages = [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'lire', arguments: { chemin: join(racine, 'fixtures', 'courriel-client.txt') } },
      },
    ];
    const r = spawnSync(
      process.execPath,
      [join(racine, 'src', 'cli', 'index.ts'), 'mcp', '--coffre', options.coffre, '--sans-modele'],
      {
        input: messages.map((m) => JSON.stringify(m)).join('\n') + '\n',
        encoding: 'utf8',
      },
    );
    assert.equal(r.status, 0, r.stderr);
    const reponses = r.stdout
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    assert.deepEqual(
      reponses.map((x) => x.id),
      [1, 2],
    );
    assert.equal(reponses[0].result.serverInfo.name, 'aliasqc');
    assert.match(reponses[1].result.content[0].text, /\[NAS_1\]/);
  });
});

describe('MCP : fichiers internes d’aliasqc', () => {
  it('ni lire, ni écrire, ni copier dans le coffre ou ~/.aliasqc', async () => {
    writeFileSync(join(temp, 'source.txt'), 'NAS 046 454 286');
    await outil('lire', { chemin: join(temp, 'source.txt') }); // le coffre existe maintenant
    const lecture = await outil('lire', { chemin: options.coffre });
    assert.equal(lecture.erreur, true);
    assert.doesNotMatch(lecture.texte, /046/);
    const dansAliasqc = join(homedir(), '.aliasqc', 'essai-masque-test.txt');
    const ecriture = await outil('ecrire', { chemin: dansAliasqc, contenu: '[NAS_1]' });
    assert.equal(ecriture.erreur, true);
    assert.equal(existsSync(dansAliasqc), false);
    assert.equal((await outil('ecrire', { chemin: `${options.coffre}.tmp`, contenu: 'x' })).erreur, true);
    assert.equal(
      (await outil('copier', { chemin: join(temp, 'source.txt'), vers: join(homedir(), '.aliasqc', 'copies') })).erreur,
      true,
    );
  });
});

describe('MCP : annotations des outils', () => {
  it('lire et tableau ne modifient rien ; copier et ecrire écrivent et peuvent remplacer un fichier', async () => {
    const r = (await traiterMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, options)) as {
      result: { tools: { name: string; title: string; annotations: Record<string, unknown> }[] };
    };
    const parNom = Object.fromEntries(r.result.tools.map((o) => [o.name, o]));
    for (const nom of ['lire', 'tableau']) {
      assert.equal(parNom[nom]!.annotations['readOnlyHint'], true, nom);
      assert.equal(parNom[nom]!.annotations['openWorldHint'], false, nom);
    }
    for (const nom of ['copier', 'ecrire']) {
      assert.equal(parNom[nom]!.annotations['readOnlyHint'], false, nom);
      assert.equal(parNom[nom]!.annotations['destructiveHint'], true, nom);
    }
    assert.ok(r.result.tools.every((o) => o.title && o.annotations['title'] === o.title));
  });
});
