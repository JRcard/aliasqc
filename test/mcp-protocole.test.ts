import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { traiterMessage, VERSIONS } from '../src/cli/mcp.ts';

const racine = join(import.meta.dirname, '..');
const temp = mkdtempSync(join(tmpdir(), 'voile-protocole-'));
after(() => rmSync(temp, { recursive: true, force: true }));
const options = { coffre: join(temp, 'coffre.json'), version: '9.9.9', modele: false };

type Reponse = {
  id: unknown;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: Record<string, unknown> };
};
const envoyer = async (method: string, params?: Record<string, unknown>, id: number | string = 1) =>
  (await traiterMessage({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }, options)) as Reponse;
/** _meta d'une requête moderne (2026-07-28). */
const moderne = (version = '2026-07-28', extra: Record<string, unknown> = {}) => ({
  _meta: {
    'io.modelcontextprotocol/protocolVersion': version,
    'io.modelcontextprotocol/clientCapabilities': {},
    ...extra,
  },
});

describe('MCP, époque ancienne : initialize', () => {
  it('renvoie la version demandée si elle est connue, sinon la plus récente connue', async () => {
    const cas: [string, string][] = [
      ['2025-06-18', '2025-06-18'],
      ['2024-11-05', '2024-11-05'],
      ['1999-01-01', '2025-11-25'],
      ['2026-07-28', '2025-11-25'], // version moderne : pas de poignée de main, on propose la plus récente ancienne
    ];
    for (const [demandee, attendue] of cas) {
      const r = await envoyer('initialize', {
        protocolVersion: demandee,
        capabilities: {},
        clientInfo: { name: 't', version: '1' },
      });
      assert.equal(r.result?.['protocolVersion'], attendue, demandee);
    }
  });

  it('résultats sans resultType ni _meta (format ancien inchangé)', async () => {
    const r = await envoyer('tools/list');
    assert.equal(r.result?.['resultType'], undefined);
    assert.equal(r.result?.['_meta'], undefined);
    assert.equal(r.result?.['ttlMs'], undefined);
  });
});

describe('MCP, époque moderne (2026-07-28) : sans état, version dans chaque requête', () => {
  it('server/discover : versions, capacités, identité, instructions, durée de cache', async () => {
    const r = await envoyer('server/discover', moderne());
    assert.equal(r.result?.['resultType'], 'complete');
    assert.deepEqual(r.result?.['supportedVersions'], VERSIONS);
    assert.ok((r.result?.['supportedVersions'] as string[]).includes('2026-07-28'));
    assert.deepEqual(r.result?.['capabilities'], { tools: {} });
    assert.deepEqual((r.result?.['_meta'] as Record<string, unknown>)['io.modelcontextprotocol/serverInfo'], {
      name: 'voile',
      version: '9.9.9',
    });
    assert.match(String(r.result?.['instructions']), /lire/);
    assert.equal(typeof r.result?.['ttlMs'], 'number');
    assert.equal(r.result?.['cacheScope'], 'public');
  });

  it('version inconnue : erreur -32022 avec les versions prises en charge', async () => {
    for (const method of ['server/discover', 'tools/list', 'tools/call']) {
      const r = await envoyer(method, moderne('1900-01-01'));
      assert.equal(r.error?.code, -32022, method);
      assert.deepEqual(r.error?.data, { supported: VERSIONS, requested: '1900-01-01' });
    }
  });

  it('capacités du client absentes : requête mal formée (-32602)', async () => {
    const r = await envoyer('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } });
    assert.equal(r.error?.code, -32602);
  });

  it('tools/list et tools/call : resultType, identité du serveur, durée de cache pour la liste', async () => {
    const liste = await envoyer('tools/list', moderne());
    assert.equal(liste.result?.['resultType'], 'complete');
    assert.equal(liste.result?.['cacheScope'], 'public');
    assert.deepEqual(
      (liste.result?.['tools'] as { name: string }[]).map((o) => o.name),
      ['lire', 'tableau', 'copier', 'ecrire'],
    );
    const fichier = join(temp, 'note.txt');
    writeFileSync(fichier, 'NAS 046 454 286');
    const appel = await envoyer('tools/call', { name: 'lire', arguments: { chemin: fichier }, ...moderne() });
    assert.equal(appel.result?.['resultType'], 'complete');
    assert.match(String((appel.result?.['content'] as { text: string }[])[0]?.text), /\[NAS_1\]/);
    assert.ok((appel.result?.['_meta'] as Record<string, unknown>)['io.modelcontextprotocol/serverInfo']);
  });
});

describe('MCP par stdio, comme un client double époque', () => {
  it('sonde server/discover, puis appelle un outil sans initialize', () => {
    const lignes = [
      { jsonrpc: '2.0', id: 1, method: 'server/discover', params: moderne() },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: moderne() },
    ];
    const r = spawnSync(
      process.execPath,
      [join(racine, 'src', 'cli', 'index.ts'), 'mcp', '--sans-modele', '--coffre', options.coffre],
      {
        input: lignes.map((l) => JSON.stringify(l)).join('\n') + '\n',
        encoding: 'utf8',
      },
    );
    assert.equal(r.status, 0, r.stderr);
    const reponses = r.stdout
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Reponse);
    assert.deepEqual(reponses.map((x) => x.id).sort(), [1, 2]);
    assert.ok(reponses.every((x) => x.result?.['resultType'] === 'complete'));
  });
});
