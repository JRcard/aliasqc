import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, describe, it } from 'node:test';
import { ecrireCoffre, lireCoffre, modifierCoffre } from '../src/cli/coffre-fichier.ts';
import { Coffre } from '../src/core/index.ts';

const temp = mkdtempSync(join(tmpdir(), 'aliasqc-coffre-'));
after(() => rmSync(temp, { recursive: true, force: true }));
let n = 0;
const nouveauChemin = () => join(temp, `cas${++n}`, 'coffre.json');

describe('coffre sur disque', () => {
  it('écriture atomique : aucun fichier temporaire ni verrou ne reste, le coffre se relit', () => {
    const chemin = nouveauChemin();
    modifierCoffre(chemin, (c) => c.jetonPour('PERSONNE', 'Julie Tremblay', 'julie tremblay', true));
    assert.deepEqual(readdirSync(join(chemin, '..')), ['coffre.json']);
    assert.equal(lireCoffre(chemin)?.valeur('[PERSONNE_1]'), 'Julie Tremblay');
  });

  it('un numéro retiré n’est jamais redonné à une autre valeur, même après relecture', () => {
    const chemin = nouveauChemin();
    modifierCoffre(chemin, (c) => {
      c.jetonPour('PERSONNE', 'Julie Tremblay', 'julie tremblay', true);
      c.jetonPour('PERSONNE', 'Date', 'date');
    });
    modifierCoffre(chemin, (c) => c.retirer('Date'));
    const jeton = modifierCoffre(chemin, (c) => c.jetonPour('PERSONNE', 'Marc Gagnon', 'marc gagnon', true));
    assert.equal(jeton, '[PERSONNE_3]');
  });

  it('un coffre plus ancien (sans compteurs) se lit toujours', () => {
    const chemin = nouveauChemin();
    ecrireCoffre(chemin, new Coffre());
    writeFileSync(
      chemin,
      JSON.stringify({
        version: 1,
        entrees: [{ jeton: '[NAS_4]', type: 'NAS', valeur: '046 454 286', canonique: '046454286' }],
      }),
    );
    assert.equal(
      modifierCoffre(chemin, (c) => c.jetonPour('NAS', '123 456 782', '123456782')),
      '[NAS_5]',
    );
  });

  it('sans changement, le fichier n’est pas réécrit', () => {
    const chemin = nouveauChemin();
    modifierCoffre(chemin, (c) => c.jetonPour('NAS', '046 454 286', '046454286'));
    const avant = readFileSync(chemin, 'utf8');
    writeFileSync(chemin, avant.replace('\n', '\n ')); // marque : une réécriture l'effacerait
    modifierCoffre(chemin, (c) => c.jetonPour('NAS', '046 454 286', '046454286'));
    assert.match(readFileSync(chemin, 'utf8'), /\n /);
  });

  it('un verrou laissé par un processus mort est ignoré', () => {
    const chemin = nouveauChemin();
    ecrireCoffre(chemin, new Coffre());
    const mort = spawnSync(process.execPath, ['-e', '0']).pid; // terminé : son numéro ne répond plus
    writeFileSync(
      `${chemin}.verrou`,
      JSON.stringify({ pid: mort, hote: hostname(), depuis: new Date().toISOString() }),
    );
    const debut = Date.now();
    assert.equal(
      modifierCoffre(chemin, (c) => c.jetonPour('COURRIEL', 'a@b.ca', 'a@b.ca')),
      '[COURRIEL_1]',
    );
    assert.ok(Date.now() - debut < 5000);
  });

  it('quatre processus en même temps : aucune entrée perdue, jamais deux valeurs sous le même jeton', async () => {
    const chemin = nouveauChemin();
    const module = pathToFileURL(join(import.meta.dirname, '..', 'src', 'cli', 'coffre-fichier.ts')).href;
    const script = (k: number) =>
      `import { modifierCoffre } from ${JSON.stringify(module)};
       for (let i = 0; i < 30; i++) modifierCoffre(${JSON.stringify(chemin)}, (c) => c.jetonPour('PERSONNE', 'Personne ${k}-' + i, 'p${k}-' + i, true));`;
    const fin = (k: number) =>
      new Promise<number>((ok) =>
        spawn(process.execPath, ['--input-type=module', '-e', script(k)], { stdio: 'inherit' }).on('exit', (c) =>
          ok(c ?? 1),
        ),
      );
    assert.deepEqual(await Promise.all([0, 1, 2, 3].map(fin)), [0, 0, 0, 0]);
    const entrees = lireCoffre(chemin)!.entrees();
    assert.equal(entrees.length, 120);
    assert.equal(new Set(entrees.map((e) => e.jeton)).size, 120);
    assert.equal(new Set(entrees.map((e) => e.valeur)).size, 120);
  });
});
