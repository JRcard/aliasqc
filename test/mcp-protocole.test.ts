import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { traiterMessage, VERSIONS } from '../src/cli/mcp.ts';
import { pdf } from './outils/documents.ts';

const racine = join(import.meta.dirname, '..');
const temp = mkdtempSync(join(tmpdir(), 'aliasqc-protocole-'));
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
      name: 'aliasqc',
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

describe('MCP : progression et annulation', () => {
  type Notification = { method: string; params: { progressToken: unknown; progress: number; message: string } };
  const appel = (
    id: number,
    name: string,
    args: Record<string, unknown>,
    jeton: string,
    envoyer: (n: object) => void,
  ) =>
    traiterMessage(
      { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args, _meta: { progressToken: jeton } } },
      options,
      envoyer,
    ) as Promise<Reponse | undefined>;

  it('progression : valeurs qui augmentent, jeton du client, aucune vraie valeur dans les messages', async () => {
    const fichier = join(temp, 'progression.txt');
    writeFileSync(fichier, 'Julie Tremblay, NAS 046 454 286');
    const recues: Notification[] = [];
    const r = await appel(10, 'lire', { chemin: fichier }, 'p-10', (n) => recues.push(n as Notification));
    assert.match(String((r?.result?.['content'] as { text: string }[])[0]?.text), /\[PERSONNE_\d+\]/);
    assert.ok(recues.length >= 3, JSON.stringify(recues));
    assert.ok(recues.every((n) => n.method === 'notifications/progress' && n.params.progressToken === 'p-10'));
    assert.ok(recues.every((n, i) => i === 0 || n.params.progress > recues[i - 1]!.params.progress));
    assert.doesNotMatch(JSON.stringify(recues), /Julie|Tremblay|046/);
  });

  it('annulation : la copie s’arrête au fichier suivant, aucune réponse ni progression ensuite', async () => {
    const source = join(temp, 'a-copier');
    const vers = join(temp, 'a-copier-masque');
    const { mkdirSync, readdirSync, existsSync } = await import('node:fs');
    mkdirSync(source);
    for (let k = 1; k <= 5; k++) writeFileSync(join(source, `note${k}.txt`), `Dossier de Julie Tremblay no ${k}`);
    let annule = false;
    let apres = 0;
    const r = await appel(11, 'copier', { chemin: source, vers }, 'p-11', (n) => {
      if (annule) apres++;
      if (!annule && /Copie de/.test((n as Notification).params.message)) {
        annule = true;
        void traiterMessage(
          { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 11, reason: 'test' } },
          options,
        );
      }
    });
    assert.equal(r, undefined); // pas de réponse pour une requête annulée
    assert.equal(apres, 0);
    assert.ok((existsSync(vers) ? readdirSync(vers).length : 0) < 5);
  });

  it('deux lectures du même fichier : annuler l’une n’arrête pas l’autre', async () => {
    const fichier = join(temp, 'partage.txt');
    writeFileSync(fichier, 'Marc Gagnon, courriel marc@exemple.ca');
    let annule = false;
    const [a, b] = await Promise.all([
      appel(20, 'lire', { chemin: fichier }, 'p-20', () => {
        if (annule) return;
        annule = true;
        void traiterMessage({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 20 } }, options);
      }),
      appel(21, 'lire', { chemin: fichier }, 'p-21', () => {}),
    ]);
    assert.equal(a, undefined);
    assert.match(String((b?.result?.['content'] as { text: string }[])[0]?.text), /\[COURRIEL_\d+\]/);
  });

  it('une annulation pour une requête inconnue ou terminée est ignorée', async () => {
    assert.equal(
      await traiterMessage({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 999 } }, options),
      undefined,
    );
  });
});

describe('MCP : validation des paramètres', () => {
  const outil = async (name: string, args: unknown) => envoyer('tools/call', { name, arguments: args });
  const erreurOutil = async (name: string, args: unknown) => {
    const r = await outil(name, args);
    assert.equal(r.result?.['isError'], true, JSON.stringify(r));
    return String((r.result?.['content'] as { text: string }[])[0]?.text);
  };

  it('paramètre inconnu : erreur que Claude peut corriger, avec une suggestion et la liste des paramètres', async () => {
    const t = await erreurOutil('lire', { chemin: '/x.txt', ligne_début: 5 });
    assert.match(t, /paramètre inconnu « ligne_début » \(vouliez-vous dire « ligne_debut » \?\)/);
    assert.match(t, /Paramètres acceptés : chemin, feuille, ligne_debut/);
  });

  it('types, entiers, bornes, obligatoires, valeurs permises, objets imbriqués', async () => {
    assert.match(await erreurOutil('lire', { chemin: 5 }), /« chemin » doit être du texte/);
    assert.match(
      await erreurOutil('lire', { chemin: '/x', ligne_debut: 2.5 }),
      /« ligne_debut » doit être un nombre entier/,
    );
    assert.match(await erreurOutil('lire', { chemin: '/x', ligne_fin: 0 }), /« ligne_fin » doit être au moins 1/);
    assert.match(await erreurOutil('ecrire', { chemin: '/x.txt' }), /« contenu » est obligatoire/);
    assert.match(await erreurOutil('tableau', { chemin: '/x', limite: 1000 }), /« limite » doit être au plus 500/);
    assert.match(
      await erreurOutil('tableau', { chemin: '/x', filtres: [{ colonne: 'A', op: 'like' }] }),
      /« filtres\[0\]\.op » doit valoir « = », « != »/,
    );
    assert.match(
      await erreurOutil('tableau', { chemin: '/x', calculs: [{ op: 'somme', col: 'B' }] }),
      /paramètre inconnu « calculs\[0\]\.col »/,
    );
  });

  it('outil inconnu ou requête mal formée : erreur de protocole (-32602)', async () => {
    assert.equal((await outil('effacer', {})).error?.code, -32602);
    assert.match(String((await outil('effacer', {})).error?.message), /Outil inconnu : effacer/);
    assert.equal((await outil('lire', 'pas un objet')).error?.code, -32602);
    assert.equal((await envoyer('tools/call', { arguments: {} })).error?.code, -32602);
  });

  it('valeurs valides acceptées (pages en texte ou en nombre entier)', async () => {
    const fichier = join(temp, 'valide.pdf');
    writeFileSync(fichier, pdf('Rapport hebdomadaire du chantier, semaine 45'));
    for (const args of [
      { chemin: fichier, pages: '1' },
      { chemin: fichier, pages: 1 },
      { chemin: fichier, ligne_debut: 1 },
    ]) {
      const r = await outil('lire', args);
      assert.notEqual(r.result?.['isError'], true, JSON.stringify(r));
    }
  });
});

describe('MCP : cache des lectures borné', () => {
  it('garde les documents lus le plus récemment, en nombre et en taille', async () => {
    const { etatCache, LIMITES_CACHE } = await import('../src/cli/mcp.ts');
    const avant = { ...LIMITES_CACHE };
    after(() => Object.assign(LIMITES_CACHE, avant));
    const fichiers = [1, 2, 3].map((k) => {
      const f = join(temp, `cache${k}.txt`);
      writeFileSync(f, `Document ${k} : NAS 046 454 286`);
      return f;
    });
    const lire = (chemin: string) => envoyer('tools/call', { name: 'lire', arguments: { chemin } });
    const enCache = () => etatCache().documents.filter((d) => d.includes('cache'));

    LIMITES_CACHE.documents = 2;
    await lire(fichiers[0]!);
    await lire(fichiers[1]!);
    await lire(fichiers[0]!); // relu : devient le plus récent
    await lire(fichiers[2]!); // le moins récent (cache2) sort
    assert.deepEqual(enCache(), [fichiers[0], fichiers[2]]);

    LIMITES_CACHE.documents = 32;
    LIMITES_CACHE.caracteres = 10; // plus petit qu'un seul document : seul le dernier lu reste
    await lire(fichiers[1]!);
    assert.deepEqual(etatCache().documents, [fichiers[1]]);
  });
});

describe('MCP par stdio : annulation réelle', () => {
  it('une copie de 200 fichiers annulée par notifications/cancelled s’arrête, sans réponse ; le serveur reste disponible', async () => {
    const { spawn } = await import('node:child_process');
    const { createInterface } = await import('node:readline');
    const { mkdirSync, readdirSync, existsSync } = await import('node:fs');
    const source = join(temp, 'stdio-docs');
    const vers = join(temp, 'stdio-docs-masque');
    mkdirSync(source);
    for (let k = 0; k < 200; k++) writeFileSync(join(source, `note${k}.txt`), `Dossier de Julie Tremblay no ${k}`);

    const serveur = spawn(process.execPath, [
      join(racine, 'src', 'cli', 'index.ts'),
      'mcp',
      '--sans-modele',
      '--coffre',
      options.coffre,
    ]);
    const recus: { id?: unknown; params?: { progressToken?: unknown } }[] = [];
    createInterface({ input: serveur.stdout }).on('line', (l) => recus.push(JSON.parse(l)));
    const envoyerLigne = (m: object) => serveur.stdin.write(JSON.stringify(m) + '\n');
    const attendre = async (condition: () => boolean, ms: number) => {
      for (const debut = Date.now(); Date.now() - debut < ms; await new Promise((ok) => setTimeout(ok, 10)))
        if (condition()) return true;
      return false;
    };

    envoyerLigne({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'copier', arguments: { chemin: source, vers }, ...moderne('2026-07-28', { progressToken: 'c' }) },
    });
    assert.ok(await attendre(() => recus.some((m) => m.params?.progressToken === 'c'), 10_000), 'aucune progression');
    envoyerLigne({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } });
    assert.equal(
      await attendre(() => recus.some((m) => m.id === 1), 1500),
      false,
      'réponse envoyée malgré l’annulation',
    );
    assert.ok((existsSync(vers) ? readdirSync(vers).length : 0) < 200);

    envoyerLigne({ jsonrpc: '2.0', id: 2, method: 'ping' });
    assert.ok(await attendre(() => recus.some((m) => m.id === 2), 5000), 'serveur muet après l’annulation');
    serveur.stdin.end();
    await new Promise((ok) => serveur.on('exit', ok));
  });
});
