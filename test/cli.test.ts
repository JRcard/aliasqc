import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

const racine = join(import.meta.dirname, '..');
const cli = join(racine, 'src', 'cli', 'index.ts');
const fixture = join(racine, 'fixtures', 'courriel-client.txt');
const temp = mkdtempSync(join(tmpdir(), 'aliasqc-test-'));
const coffre = join(temp, 'coffre.json');

const aliasqc = (args: string[], input?: string) =>
  spawnSync(process.execPath, [cli, ...args, '--coffre', coffre], {
    input,
    encoding: 'utf8',
    env: { ...process.env, ALIASQC_MODELE: '0' },
  });

after(() => rmSync(temp, { recursive: true, force: true }));

describe('CLI', () => {
  it('scan trouve, n’affiche aucune valeur complète, sort avec le code 1', () => {
    const r = aliasqc(['scan', fixture]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /:4:28 {2}NAS/);
    assert.doesNotMatch(r.stdout, /046 454 286|julie\.levesque@exemple\.ca/);
  });

  it('scan sur un texte propre sort avec le code 0', () => {
    assert.equal(aliasqc(['scan'], 'Rien de sensible ici.').status, 0);
  });

  it('pose puis leve redonne le fichier d’origine', () => {
    const poser = aliasqc(['pose', fixture]);
    assert.equal(poser.status, 0, poser.stderr);
    assert.doesNotMatch(poser.stdout, /046 454 286/);
    assert.ok(existsSync(coffre));

    const lever = aliasqc(['leve'], poser.stdout);
    assert.equal(lever.status, 0, lever.stderr);
    assert.equal(lever.stdout, readFileSync(fixture, 'utf8'));
  });

  it('oublie supprime le coffre, leve échoue ensuite', () => {
    assert.equal(aliasqc(['oublie']).status, 0);
    assert.equal(existsSync(coffre), false);
    assert.equal(aliasqc(['leve'], '[NAS_1]').status, 2);
  });
});
