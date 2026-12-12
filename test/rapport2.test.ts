// Deuxième rapport (analyse réelle de paie, régies et réquisitions) : cas reproduits avec des données fictives.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Coffre, canoniqueNom, detecter, normaliser, pose } from '../src/core/index.ts';
import type { Entite } from '../src/core/index.ts';

/** Simule une détection du modèle sur la première occurrence d'une valeur. */
function modele(texte: string, valeur: string, type = 'PERSONNE', fiable = false): Entite {
  const debut = texte.indexOf(valeur);
  return { type, debut, fin: debut + valeur.length, valeur, canonique: canoniqueNom(valeur), fiable, source: 'modele' };
}
const masquer = (texte: string, supplementaires: Entite[] = [], jamais: string[] = []) =>
  pose(normaliser(texte), { coffre: new Coffre(), supplementaires, jamais }).texte;

describe('métiers, lieux et libellés ne deviennent plus des noms', () => {
  it('grille de taux en anglais : aucun métier masqué, même si le modèle s’y trompe', () => {
    const t =
      'Métier\tTaux TS\tTaux TD\nBoilermaker\t52,10\t78,15\nForeman\t55,00\t82,50\nWelder\t49,95\t74,90\nMillwright\t50,00\t75,00';
    assert.equal(
      masquer(
        t,
        ['Boilermaker', 'Foreman', 'Welder', 'Millwright'].map((v) => modele(t, v)),
      ),
      t,
    );
  });

  it('note de distance : une ville n’est pas une personne', () => {
    const t = 'TR - Chibougamau 35 KM\nTR - Hébertville 22 KM';
    assert.equal(masquer(t, [modele(t, 'Chibougamau'), modele(t, 'Hébertville')]), t);
  });

  it('colonne de libellés d’achat : « LOCATION, OUTILLAGE, ROULOTTE » reste lisible', () => {
    const t =
      'Date\tDescription\tMontant\n2026-11-02\tLOCATION, OUTILLAGE, ROULOTTE\t450,00\n2026-11-03\tLOCATION EQUIPEMENT LOURD\t1200,00';
    assert.equal(masquer(t), t);
  });

  it('mais un vrai nom dans une colonne de notes reste masqué', () => {
    const t = 'Date\tNotes\n2026-11-02\tApprouvé par Julie Tremblay';
    assert.equal(masquer(t), 'Date\tNotes\n2026-11-02\tApprouvé par [PERSONNE_1]');
  });
});

describe('les chiffres et les en-têtes restent intacts', () => {
  it('un jeton n’avale jamais un taux', () => {
    const t = 'Mécanicien de chantier 99,95 $';
    assert.equal(masquer(t, [modele(t, 'chantier 99', 'ORGANISATION')]), t);
    const u = 'Marc Gagnon 2026 a signé';
    assert.equal(masquer(u, [modele(u, 'Marc Gagnon 2026', 'PERSONNE', true)]), '[PERSONNE_1] 2026 a signé');
  });

  it('une ligne d’en-tête n’est jamais masquée', () => {
    const t = 'Date\t# PO\tHrs TS\tHrs TD\tCOMMIS\n2026-11-02\t4500123\t8\t2\tx';
    assert.equal(masquer(t, [modele(t, 'PO'), modele(t, 'Hrs TS', 'ORGANISATION', true), modele(t, 'COMMIS')]), t);
  });
});

describe('adresses et entreprise de l’utilisateur', () => {
  it('« Boul. R.L Bédard » est une adresse, pas une personne', () => {
    const t = 'Vexo-T inc., 3100, boul. R.L Bédard, Saguenay';
    assert.equal(masquer(t, [modele(t, 'Bédard')]), '[ORGANISATION_1], [ADRESSE_1], Saguenay');
  });

  it('une expression de la liste « jamais » (son entreprise, son adresse) reste visible partout', () => {
    const t = 'Vexo-T inc., 3100, boul. R.L Bédard, Saguenay. Employé : Julie Tremblay';
    assert.equal(
      masquer(t, [], ['Vexo-T inc., 3100, boul. R.L Bédard']),
      'Vexo-T inc., 3100, boul. R.L Bédard, Saguenay. Employé : [PERSONNE_1]',
    );
  });
});

describe('un client, un jeton', () => {
  it('« X Inc » est une entreprise, même si X ressemble à une personne', () => {
    const t = 'Réquisition : Wojciech Kowalski Inc. Rappel à Kowalski Inc.';
    const r = detecter(t, { supplementaires: [modele(t, 'Wojciech Kowalski', 'PERSONNE', true)] });
    assert.deepEqual(
      r.map((e) => `${e.type}:${e.valeur}`),
      ['ORGANISATION:Wojciech Kowalski Inc.', 'ORGANISATION:Kowalski Inc.'],
    );
  });

  it('avec ou sans forme juridique, d’une page à l’autre : même jeton', () => {
    const coffre = new Coffre();
    const a = pose('--- page 1 ---\nClient : Gagnon Inc.', { coffre }).texte;
    const b = pose('--- page 2 ---\nFacturé à Gagnon Inc', { coffre }).texte;
    assert.match(a, /\[ORGANISATION_1\]/);
    assert.match(b, /\[ORGANISATION_1\]/);
  });
});
