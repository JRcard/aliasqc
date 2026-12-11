import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Coffre, detecter, normaliser, pose } from '../src/core/index.ts';

const noms = (texte: string) =>
  detecter(normaliser(texte))
    .filter((e) => e.type === 'PERSONNE')
    .map((e) => e.valeur);

describe('noms : prénom + nom', () => {
  it('prénom connu suivi du nom de famille', () => {
    assert.deepEqual(noms('Julie Tremblay a appelé ce matin.'), ['Julie Tremblay']);
    assert.deepEqual(noms('Dossier de Marie-Ève Côté-Gagnon.'), ['Marie-Ève Côté-Gagnon']);
    assert.deepEqual(noms('Signé : Jean-François O’Brien'), ['Jean-François O’Brien']);
  });

  it('format des exports de paie : NOM, Prénom', () => {
    assert.deepEqual(noms('GAGNON, Pierre\t40'), ['GAGNON, Pierre']);
    assert.deepEqual(noms('GAGNON, PIERRE\t40'), ['GAGNON, PIERRE']);
  });

  it('prénom seul, sauf s’il est aussi un mot courant', () => {
    assert.deepEqual(noms('Merci, Gaétan.'), ['Gaétan']);
    assert.deepEqual(noms('Le jade est vert.'), []);
    assert.deepEqual(noms('Jade Tremblay est arrivée.'), ['Jade Tremblay']);
  });

  it('civilités', () => {
    assert.deepEqual(noms('Mme Tremblay et M. Jean Côté'), ['Tremblay', 'Jean Côté']);
    assert.deepEqual(noms('Rendez-vous avec la Dre Nadia Roy.'), ['Nadia Roy']);
  });

  it('pas de faux positifs sur les mots courants', () => {
    assert.deepEqual(noms('Bonjour, Merci. Pour la date du Québec, Elle viendra Vous voir.'), []);
  });
});

describe('noms : tableaux', () => {
  it('colonne « Employé » (Excel extrait, séparé par des tabulations)', () => {
    const t = 'Employé\tHeures\tTaux\nZyx Qwerty\t42,5\t28,75\nAbc Def\t38\t31,20';
    assert.deepEqual(noms(t), ['Zyx Qwerty', 'Abc Def']); // noms absents du dictionnaire
  });

  it('colonne « Nom » en CSV, guillemets compris', () => {
    assert.deepEqual(noms('Nom;Courriel\nBrzęczyszczykiewicz;b@x.ca'), ['Brzęczyszczykiewicz']);
    assert.deepEqual(noms('"Nom, prénom",Taux\n"Qwerty, Zyx",28'), ['Qwerty, Zyx']);
  });

  it('les colonnes d’entreprise ou de ville ne sont pas des personnes', () => {
    assert.deepEqual(noms('Nom de l’entreprise,Ville\nVexo-T,Québec'), []);
  });

  it('une ligne vide termine le tableau', () => {
    assert.deepEqual(noms('Nom\tTaux\nZyx\t1\n\nTotal\t2'), ['Zyx']);
  });
});

describe('noms : propagation', () => {
  it('toutes les occurrences, et le nom de famille seul, sans tenir compte des accents', () => {
    assert.deepEqual(noms('Julie Lévesque a signé. LEVESQUE confirme. Lévesque aussi.'), [
      'Julie Lévesque',
      'LEVESQUE',
      'Lévesque',
    ]);
  });

  it('noms tirés d’une adresse courriel', () => {
    assert.deepEqual(noms('Écrire à julie.levesque@exemple.ca. Levesque répondra.'), ['Levesque']);
  });

  it('un nom vu dans un document précédent (coffre) est masqué dans le suivant', () => {
    const coffre = new Coffre();
    pose('Employé : Julie Tremblay', { coffre });
    assert.equal(pose('Tremblay a signé le formulaire.', { coffre }).texte, '[PERSONNE_2] a signé le formulaire.');
  });

  it('la même personne garde le même jeton', () => {
    assert.equal(
      pose('Julie Tremblay, puis julie tremblay ? Non : Julie Tremblay.').texte,
      '[PERSONNE_1], puis julie tremblay ? Non : [PERSONNE_1].',
    );
  });
});
