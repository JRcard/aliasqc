import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { detecter, detecteurs } from '../src/core/index.ts';

const valeurs = (texte: string) => detecter(texte).map((e) => [e.type, e.valeur]);
const une = (texte: string, type: string, valeur = texte) => assert.deepEqual(valeurs(texte), [[type, valeur]]);
const aucune = (texte: string) => assert.deepEqual(valeurs(texte), []);

describe('luhn', () => {
  it('accepte et rejette', () => {
    assert.equal(detecteurs.luhn('046454286'), true);
    assert.equal(detecteurs.luhn('123456789'), false);
  });
});

describe('NAS', () => {
  it('formes valides', () => {
    une('046 454 286', 'NAS');
    une('046-454-286', 'NAS');
    une('046454286', 'NAS');
    une('NAS : 123 456 782.', 'NAS', '123 456 782');
  });
  it('rejets', () => {
    aucune('123 456 789'); // Luhn faux
    aucune('046 454-286'); // séparateurs mélangés
    aucune('1046454286x');
  });
});

describe('RAMQ', () => {
  it('formes valides', () => {
    une('TREM 8562 1512', 'RAMQ'); // femme : mois 62 = décembre
    une('TREM85121512', 'RAMQ');
  });
  it('rejets', () => {
    aucune('TREM 8513 1512'); // mois 13
    aucune('TREM 8500 1512'); // mois 00
    aucune('TREM 8512 3212'); // jour 32
    aucune('trem 8512 1512'); // minuscules
  });
});

describe('code postal', () => {
  it('formes valides', () => {
    une('G1R 4P5', 'CODE_POSTAL');
    une('g1r4p5', 'CODE_POSTAL');
    une('H2X-1Y4', 'CODE_POSTAL');
  });
  it('rejets', () => {
    aucune('D1R 4P5'); // D interdit
    aucune('W1R 4P5'); // W interdit en tête
    aucune('G1R 4P55');
  });
});

describe('téléphone', () => {
  it('formes valides', () => {
    une('418 555-0142', 'TELEPHONE');
    une('(418) 555-0142', 'TELEPHONE');
    une('+1 418.555.0142', 'TELEPHONE');
    une('1-800-555-0199 poste 22', 'TELEPHONE');
    une('Tél : 4185550142', 'TELEPHONE', '4185550142');
  });
  it('rejets', () => {
    aucune('123 456 7890'); // indicatif commençant par 1
    aucune('418 155 0142'); // central commençant par 1
    aucune('Facture 4185551234'); // dix chiffres collés, sans indice de téléphone
  });
  it('même numéro, même forme canonique', () => {
    const [a] = detecter('(418) 555-0142');
    const [b] = detecter('+1 418 555 0142');
    assert.equal(a?.canonique, b?.canonique);
  });
});

describe('courriel', () => {
  it('formes valides', () => {
    une('julie.levesque@exemple.ca', 'COURRIEL');
    une('écrire à andré+ia@café.quebec.', 'COURRIEL', 'andré+ia@café.quebec');
  });
  it('rejets', () => {
    aucune('julie@localhost');
    aucune('@exemple.ca');
  });
});

describe('carte de crédit', () => {
  it('formes valides', () => {
    une('4111 1111 1111 1111', 'CARTE_CREDIT');
    une('4111-1111-1111-1111', 'CARTE_CREDIT');
    une('4111111111111111', 'CARTE_CREDIT');
    une('3782 822463 10005', 'CARTE_CREDIT'); // Amex
  });
  it('rejets', () => {
    aucune('4111 1111 1111 1112'); // Luhn faux
  });
});

describe('chevauchements', () => {
  it('la plus longue entité gagne', () => {
    // 4111111111111111 contient des suites de 9 et 10 chiffres : seule la carte doit sortir.
    assert.deepEqual(valeurs('carte 4111111111111111 ok'), [['CARTE_CREDIT', '4111111111111111']]);
  });
});
