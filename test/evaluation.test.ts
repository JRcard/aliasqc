import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { detecter, normaliser } from '../src/core/index.ts';
import { evaluer, lireAnnotations } from '../eval/evaluer.ts';

describe('corpus d’évaluation (eval/corpus)', () => {
  it('lit les annotations : texte en clair et plages attendues', () => {
    const { texte, attendus } = lireAnnotations('Bonjour {{PERSONNE|Julie Tremblay}}, NAS {{NAS|046 454 286}}.');
    assert.equal(texte, 'Bonjour Julie Tremblay, NAS 046 454 286.');
    assert.deepEqual(
      attendus.map((a) => [a.type, texte.slice(a.debut, a.fin)]),
      [
        ['PERSONNE', 'Julie Tremblay'],
        ['NAS', '046 454 286'],
      ],
    );
  });

  // Seuils : le score mesuré au moment de les fixer, moins une petite marge. Une modification qui fait
  // baisser le rappel (renseignements manqués) ou la précision (faux positifs) fait échouer ce test.
  it('rappel et précision ne baissent pas (dictionnaire et règles)', async () => {
    const r = await evaluer();
    assert.ok(
      r.rappel >= 0.95,
      `rappel ${(100 * r.rappel).toFixed(1)} % : ${r.manques.map((m) => m.valeur).join(', ')}`,
    );
    assert.ok(
      r.precision >= 0.95,
      `précision ${(100 * r.precision).toFixed(1)} % : ${r.fauxPositifs.map((f) => f.valeur).join(', ')}`,
    );
  });
});

describe('en-têtes de tableau qui finissent par une abréviation', () => {
  it('« Heures rég. » ou « Taux hor. » ne cassent plus la détection du tableau', () => {
    const t = 'Matricule\tEmployé\tHeures rég.\tTaux hor.\nKOW031\tWojciech Kowalski\t40\t44,00';
    assert.deepEqual(
      detecter(normaliser(t)).map((e) => `${e.type}:${e.valeur}`),
      ['MATRICULE:KOW031', 'PERSONNE:Wojciech Kowalski'],
    );
  });

  it('une vraie fin de phrase reste une phrase (« Merci, Gaétan. »)', () => {
    assert.deepEqual(detecter(normaliser('Bonjour Marc,\tMerci, Gaétan.\nÀ bientôt')).length > 0, true);
  });
});
