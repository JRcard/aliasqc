import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { pourLeModele } from '../src/cli/analyse.ts';
import { traiterMessage } from '../src/cli/mcp.ts';
import { Coffre, pose } from '../src/core/index.ts';
import { xlsx } from './outils/documents.ts';

describe('propagation et jetons liés : le temps suit la taille du texte', () => {
  it('8 000 noms complets et 8 000 noms seuls à relier : quelques secondes au plus (78 s avant)', () => {
    const prenoms = ['Julie', 'Marc', 'Nathalie', 'Luc', 'Sophie', 'Pierre', 'Chantal', 'Martin'];
    const lignes = Array.from(
      { length: 8000 },
      (_, i) => `${prenoms[i % 8]} Famille${i}\tVoir avec Famille${(i * 7) % 8000}`,
    );
    const debut = performance.now();
    const r = pose(`Employé\tNotes\n${lignes.join('\n')}`);
    const duree = performance.now() - debut;
    assert.equal(r.jetons.filter((j) => j.startsWith('[NOM_PERSONNE_')).length, 8000);
    assert.ok(duree < 6000, `${Math.round(duree)} ms`);
  });
});

describe('propagation : une seule lecture du texte', () => {
  it('8 000 lignes de noms et un coffre de 5 000 entrées : quelques secondes au plus (plus de 20 s avant)', () => {
    const prenoms = ['Julie', 'Marc', 'Nathalie', 'Luc', 'Sophie', 'Pierre', 'Chantal', 'Martin'];
    const coffre = new Coffre();
    for (let i = 0; i < 5000; i++)
      coffre.jetonPour('PERSONNE', `${prenoms[i % 8]} Ailleurs${i}`, `ailleurs ${i}`, true, 'colonne');
    const lignes = Array.from({ length: 8000 }, (_, i) => `${prenoms[i % 8]} Famille${i}\t${i % 40}\tSoudeur`);
    const debut = performance.now();
    const r = pose(`Employé\tHeures\tMétier\n${lignes.join('\n')}`, { coffre });
    const duree = performance.now() - debut;
    assert.equal(r.entites.length, 8000);
    assert.ok(duree < 6000, `${Math.round(duree)} ms`);
  });
});

describe('le modèle ne lit que ce qui peut contenir un nom', () => {
  it('efface en-têtes et cellules ordinaires, garde le texte libre et les notes, positions inchangées', () => {
    const t =
      'Rapport de Julie Tremblay\nEmployé\tMétier\tNotes\nMarc Gagnon\tSoudeur\tApprouvé par Kateri Tekakwitha\nLuc Roy\tForeman\t';
    const m = pourLeModele(t);
    assert.equal(m.length, t.length);
    assert.match(m, /^Rapport de Julie Tremblay\n/);
    assert.doesNotMatch(m, /Marc Gagnon|Soudeur|Foreman|Employé/);
    assert.match(m, /Approuvé par Kateri Tekakwitha/);
    assert.equal(m.split('\n').length, t.split('\n').length);
  });
});

describe('lectures simultanées', () => {
  const temp = mkdtempSync(join(tmpdir(), 'aliasqc-simultane-'));
  after(() => rmSync(temp, { recursive: true, force: true }));

  it('quatre fichiers lus en même temps : un jeton par personne, jamais deux personnes sous le même jeton', async () => {
    const coffre = join(temp, 'coffre.json');
    const noms = ['Julie Tremblay', 'Marc Gagnon', 'Nathalie Roy', 'Luc Côté', 'Sophie Morin', 'Pierre Lavoie'];
    const chemins = [0, 1, 2, 3].map((k) => {
      const chemin = join(temp, `f${k}.xlsx`);
      writeFileSync(chemin, xlsx('Paie', [['Employé', 'Heures'], ...noms.slice(k, k + 3).map((n) => [n, '8'])]));
      return chemin;
    });
    const options = { coffre, version: 't', modele: false };
    const reponses = await Promise.all(
      chemins.map((chemin, id) =>
        traiterMessage(
          { jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'lire', arguments: { chemin } } },
          options,
        ),
      ),
    );
    assert.equal(reponses.length, 4);
    const entrees = JSON.parse(readFileSync(coffre, 'utf8')).entrees as { jeton: string; valeur: string }[];
    const personnes = entrees.filter((e) => e.jeton.startsWith('[PERSONNE_'));
    assert.equal(personnes.length, noms.length);
    assert.equal(new Set(personnes.map((e) => e.jeton)).size, noms.length);
  });
});
