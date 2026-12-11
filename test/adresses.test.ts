import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Coffre, detecter, normaliser, pose } from '../src/core/index.ts';

const adresses = (texte: string) =>
  detecter(normaliser(texte))
    .filter((e) => e.type === 'ADRESSE')
    .map((e) => e.valeur);

describe('adresses : formes québécoises', () => {
  it('numéro, type de voie, nom ; la ville et le code postal restent à part', () => {
    const r = pose('Vexo-T inc., 1250, rue des Érables, Saguenay (QC) G7H 1A1');
    assert.equal(r.texte, '[ORGANISATION_1], [ADRESSE_1], Saguenay (QC) [CODE_POSTAL_1]');
  });

  it('abréviations, directions, appartements', () => {
    assert.deepEqual(adresses('Au 12-1250 boul. Talbot, app. 3'), ['12-1250 boul. Talbot, app. 3']);
    assert.deepEqual(adresses('Envoyer au 455 av. Saint-Jean-Baptiste Est.'), ['455 av. Saint-Jean-Baptiste Est']);
    assert.deepEqual(adresses('3210 chemin de la Montagne, bureau 200'), ['3210 chemin de la Montagne, bureau 200']);
    assert.deepEqual(adresses('1234, 3e Rang, Hébertville'), ['1234, 3e Rang']);
    assert.deepEqual(adresses('88 rang Saint-Paul'), ['88 rang Saint-Paul']);
    assert.deepEqual(adresses('j’habite au 12 rue principale depuis mai'), ['12 rue principale']);
  });

  it('anglais et casier postal', () => {
    assert.deepEqual(adresses('Office: 77 Wellington Street West'), ['77 Wellington Street West']);
    assert.deepEqual(adresses('Écrire à C.P. 1234, Alma'), ['C.P. 1234']);
  });

  it('la ville collée à la rue n’est pas avalée', () => {
    assert.deepEqual(adresses('1250 rue des Érables Saguenay'), ['1250 rue des Érables']);
  });

  it('pas de faux positifs', () => {
    assert.deepEqual(adresses('40 heures, 3 semaines, Route 175, taux 28,75 rue'), []);
    assert.deepEqual(adresses('Taux 55.12 rue des Pins'), []); // décimale, pas un numéro civique
  });
});

describe('adresses : tableaux et propagation', () => {
  it('colonnes Adresse et No civique, mais pas Adresse courriel', () => {
    const t = 'Nom\tAdresse\tAdresse courriel\nMarc Gagnon\tRang Saint-Paul, lot 12\tm@x.ca';
    assert.deepEqual(
      detecter(normaliser(t)).map((e) => e.type),
      ['PERSONNE', 'ADRESSE', 'COURRIEL'],
    );
  });

  it('même adresse, même jeton, malgré la ponctuation ; et d’un fichier à l’autre', () => {
    const coffre = new Coffre();
    const a = pose('1250, rue des Érables et plus loin 1250 rue des Erables', { coffre });
    assert.equal(a.texte, '[ADRESSE_1] et plus loin [ADRESSE_1]');
    assert.equal(pose('Livraison : 1250, rue des Érables', { coffre }).texte, 'Livraison : [ADRESSE_1]');
  });
});
