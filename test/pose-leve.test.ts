import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Coffre, leve, pose } from '../src/core/index.ts';

describe('pose et leve', () => {
  it('aller-retour exact', () => {
    const texte = 'NAS 046 454 286, courriel julie@exemple.ca.';
    const r = pose(texte);
    assert.equal(r.texte, 'NAS [NAS_1], courriel [COURRIEL_1].');
    assert.equal(leve(r.texte, r.coffre), texte);
  });

  it('même valeur, même jeton ; valeurs différentes, jetons différents', () => {
    const r = pose('a@x.ca, A@X.CA, b@x.ca');
    assert.equal(r.texte, '[COURRIEL_1], [COURRIEL_1], [COURRIEL_2]');
  });

  it('les jetons restent stables d’un message à l’autre avec le même coffre', () => {
    const coffre = new Coffre();
    pose('julie@exemple.ca', { coffre });
    const r = pose('autre@exemple.ca puis julie@exemple.ca', { coffre });
    assert.equal(r.texte, '[COURRIEL_2] puis [COURRIEL_1]');
  });

  it('un jeton inconnu reste tel quel', () => {
    const r = pose('julie@exemple.ca');
    assert.equal(leve('[COURRIEL_1] et [NAS_9]', r.coffre), 'julie@exemple.ca et [NAS_9]');
  });

  it('accents décomposés (Mac, NFD)', () => {
    const nfd = 'andré@café.ca';
    const r = pose(nfd);
    assert.equal(r.texte, '[COURRIEL_1]');
    assert.equal(leve(r.texte, r.coffre), nfd.normalize('NFC'));
  });

  it('fins de ligne Windows (CRLF) conservées', () => {
    const texte = 'Ligne 1\r\nNAS 046 454 286\r\nfin\r\n';
    const r = pose(texte);
    assert.equal(r.texte, 'Ligne 1\r\nNAS [NAS_1]\r\nfin\r\n');
    assert.equal(leve(r.texte, r.coffre), texte);
  });

  it('le coffre survit à la sérialisation JSON et continue la numérotation', () => {
    const r = pose('046 454 286');
    const relu = Coffre.depuisJSON(JSON.parse(JSON.stringify(r.coffre)));
    assert.equal(leve('[NAS_1]', relu), '046 454 286');
    assert.equal(pose('123 456 782', { coffre: relu }).texte, '[NAS_2]');
  });
});
