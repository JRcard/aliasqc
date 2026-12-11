import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { detecter, leve, normaliser, pose } from '../src/core/index.ts';

const dossier = join(import.meta.dirname, '..', 'fixtures');

describe('fixtures', () => {
  for (const nom of readdirSync(dossier).filter((f) => f.endsWith('.txt'))) {
    const texte = readFileSync(join(dossier, nom), 'utf8');
    const attendu = JSON.parse(readFileSync(join(dossier, nom.replace(/\.txt$/, '.json')), 'utf8'));

    it(`${nom} : entités attendues`, () => {
      assert.deepEqual(
        detecter(normaliser(texte)).map(({ type, valeur }) => ({ type, valeur })),
        attendu,
      );
    });

    it(`${nom} : aller-retour`, () => {
      const r = pose(texte);
      assert.equal(leve(r.texte, r.coffre), texte);
    });
  }
});
