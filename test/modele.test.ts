import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { Coffre, pose } from '../src/core/index.ts';
import { decouper, detecterPersonnes, dossierModeles, entitesDepuisJetons, MODELE } from '../src/modele/index.ts';

const O = (word: string) => ({ word, entity: 'O', score: 0.99 });
const P = (word: string, score = 0.95) => ({ word, entity: 'I-PER', score });

describe('modèle : réalignement des morceaux', () => {
  it('regroupe les morceaux d’un nom et retrouve sa position', () => {
    const texte = 'Bonjour, je suis Julie Lévesque et Mme Tremblay-Côté.';
    const jetons = [
      O('Bonjour'),
      O(','),
      O('je'),
      O('suis'),
      P('Julie'),
      P('L'),
      P('év'),
      P('esque'),
      O('et'),
      O('Mme'),
      P('Tremblay'),
      P('-'),
      P('C'),
      P('ôt'),
      P('é'),
      O('.'),
    ];
    assert.deepEqual(
      entitesDepuisJetons(texte, jetons).map((e) => [e.valeur, e.debut]),
      [
        ['Julie Lévesque', 17],
        ['Tremblay-Côté', 39],
      ],
    );
  });

  it('coupe aux tabulations et aux fins de ligne (lignes d’un tableau)', () => {
    const texte = 'Marc Gagnon\t42\nNathalie Roy\t38';
    const jetons = [P('Marc'), P('Gagnon'), O('42'), P('Nathalie'), P('Roy'), O('38')];
    assert.deepEqual(
      entitesDepuisJetons(texte, jetons).map((e) => e.valeur),
      ['Marc Gagnon', 'Nathalie Roy'],
    );
  });

  it('une lettre sautée par le modèle ne coupe pas le nom', () => {
    const texte = 'par Brzęczyszczykiewicz.';
    const jetons = [O('par'), P('Brz'), P('c'), P('zy'), P('szczykiewicz'), O('.')];
    assert.deepEqual(
      entitesDepuisJetons(texte, jetons).map((e) => e.valeur),
      ['Brzęczyszczykiewicz'],
    );
  });

  it('ignore les scores faibles et applique le décalage du bloc', () => {
    const r = entitesDepuisJetons('Voir Paul.', [O('Voir'), P('Paul', 0.2), O('.')]);
    assert.deepEqual(r, []);
    const [e] = entitesDepuisJetons('Voir Paul.', [O('Voir'), P('Paul'), O('.')], 100);
    assert.deepEqual([e?.debut, e?.fin], [105, 109]);
  });
});

describe('modèle : découpage en blocs', () => {
  it('blocs courts, coupés aux lignes ou aux espaces, sans rien perdre', () => {
    const texte = 'Bonjour Julie Tremblay. '.repeat(200);
    const blocs = decouper(texte, 1000);
    assert.ok(blocs.every((b) => b.texte.length <= 1000));
    assert.equal(blocs.map((b) => b.texte).join(''), texte);
    assert.ok(blocs.every((b) => texte.startsWith(b.texte, b.debut)));
  });
});

const modeleEnCache = existsSync(join(dossierModeles(), ...MODELE.split('/')));

describe(
  'modèle : vrai modèle CamemBERT-NER',
  { skip: !modeleEnCache && 'modèle absent (aliasqc modele pour le télécharger)' },
  () => {
    it('trouve les noms dans le texte libre, y compris hors dictionnaire', async () => {
      const texte = 'Le dossier de Wojciech Brzęczyszczykiewicz a été transmis par Kateri Tekakwitha.';
      const noms = (await detecterPersonnes(texte, { telecharger: false })).map((e) => e.valeur);
      assert.ok(noms.includes('Wojciech Brzęczyszczykiewicz'), noms.join(', '));
      assert.ok(noms.includes('Kateri Tekakwitha'), noms.join(', '));
    });

    it('un long texte est entièrement analysé (blocs)', async () => {
      const texte = 'Rapport signé par Wojciech Kowalski. '.repeat(150);
      const entites = await detecterPersonnes(texte, { telecharger: false });
      assert.equal(entites.length, 150);
    });

    it('combiné au niveau 1 : tout est masqué, les montants restent', async () => {
      const texte = 'Employé\tBrut\nWojciech Kowalski\t1221,88\n\nApprouvé par Kateri Tekakwitha.';
      const supplementaires = await detecterPersonnes(texte, { telecharger: false });
      const r = pose(texte, { coffre: new Coffre(), supplementaires });
      assert.equal(r.texte, 'Employé\tBrut\n[PERSONNE_1]\t1221,88\n\nApprouvé par [PERSONNE_2].');
    });
  },
);
