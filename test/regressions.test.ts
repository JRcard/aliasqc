// Cas réels rapportés après un test sur des fichiers de paie (phrases inventées, même structure).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Coffre, detecter, normaliser, pose } from '../src/core/index.ts';

const types = (texte: string, options = {}) => detecter(normaliser(texte), options).map((e) => `${e.type}:${e.valeur}`);

describe('rapport 1 : le coffre ne contamine plus les fichiers suivants', () => {
  it('un mot seul mal classé dans un ancien coffre (sans marque « fiable ») n’est plus propagé', () => {
    const ancien = Coffre.depuisJSON({
      version: 1,
      entrees: ['Date', 'Usine', 'TRANSPORT', 'Jean'].map((valeur, i) => ({
        jeton: `[PERSONNE_${i + 1}]`,
        type: 'PERSONNE',
        valeur,
        canonique: valeur.toLowerCase(),
      })),
    });
    const r = pose('Date requise. Usine syndiquée structure. TRANSPORT inclus.', { coffre: ancien });
    assert.equal(r.texte, 'Date requise. Usine syndiquée structure. TRANSPORT inclus.');
  });

  it('un prénom seul (non fiable) est masqué sur place mais pas dans les fichiers suivants', () => {
    const coffre = new Coffre();
    assert.equal(pose('Merci, Gaétan.', { coffre }).texte, 'Merci, [PERSONNE_1].');
    assert.deepEqual(coffre.connus(), []);
  });

  it('un nom complet, lui, reste reconnu d’un fichier à l’autre', () => {
    const coffre = new Coffre();
    pose('Employé : Julie Tremblay', { coffre });
    assert.equal(pose('Tremblay a signé.', { coffre }).texte, '[PERSONNE_2] a signé.');
  });

  it('les mots de la liste « jamais » ne sont pas des noms, même dans une colonne Nom', () => {
    assert.deepEqual(types('Nom\tTaux\nTotal\t12\nGroupe\t3'), []);
    assert.deepEqual(types('Dossier de Julie Usine'), ['PERSONNE:Julie']);
  });

  it('liste « jamais » personnelle', () => {
    assert.deepEqual(types('Merci, Gaétan.', { jamais: ['gaetan'] }), []);
  });

  it('retirer une seule entrée du coffre', () => {
    const coffre = new Coffre();
    pose('Mme Tremblay et M. Paul Roy', { coffre });
    assert.equal(coffre.retirer('Tremblay').length, 1);
    assert.equal(coffre.retirer('[PERSONNE_2]').length, 1);
    assert.equal(coffre.taille, 0);
  });
});

describe('rapport 2 : bords des mots', () => {
  it('« Jean » ne coupe pas « Lac-Saint-Jean »', () => {
    const coffre = new Coffre();
    pose('Signé par Jean Tremblay.', { coffre });
    assert.equal(
      pose('Usine du Lac-Saint-Jean. Jean est parti.', { coffre }).texte,
      'Usine du Lac-Saint-Jean. [PERSONNE_2] est parti.',
    );
  });

  it('la propagation ne coupe pas non plus avant un tiret', () => {
    assert.deepEqual(types('M. Jean Côté. Jean-Talon et Côté-Nord.'), ['PERSONNE:Jean Côté']);
  });
});

describe('rapport 3 : les nombres restent intacts', () => {
  it('taux à longue décimale', () => {
    assert.deepEqual(types('Taux 55.4111111111111111 et 12,046454286'), []);
  });

  it('numéro de facture de dix chiffres', () => {
    assert.deepEqual(types('Facture 4185551234'), []);
    assert.deepEqual(types('Cellulaire : 4185551234'), ['TELEPHONE:4185551234']);
  });

  it('colonne d’identifiants (« # Fact », « # Trans. ») : ni téléphone ni carte', () => {
    assert.deepEqual(types('# Fact\t# Trans.\tMontant\n4185551234\t4111111111111111\t12,50'), []);
    assert.deepEqual(types('Nom\tTéléphone\nMarc Gagnon\t4185551234'), [
      'PERSONNE:Marc Gagnon',
      'TELEPHONE:4185551234',
    ]);
  });
});

describe('organisations', () => {
  it('forme juridique', () => {
    assert.deepEqual(types('Facturé à Vexo-T inc., 1250 rue des Érables.'), [
      'ORGANISATION:Vexo-T inc.',
      'ADRESSE:1250 rue des Érables',
    ]);
    assert.deepEqual(types('9123-4567 Québec inc. paiera.'), ['ORGANISATION:9123-4567 Québec inc.']);
    assert.deepEqual(types('Transport des Monts ltée'), ['ORGANISATION:Transport des Monts ltée']);
  });

  it('nom commençant par un mot d’entreprise', () => {
    assert.deepEqual(types('Location Gagnon et TRANSPORT ABC'), [
      'ORGANISATION:Location Gagnon',
      'ORGANISATION:TRANSPORT ABC',
    ]);
    assert.deepEqual(types('Location requise'), []);
    assert.deepEqual(types('Pavage Roy et Fils'), ['ORGANISATION:Pavage Roy et Fils']);
  });

  it('colonne Client : entreprise ou personne selon le contenu', () => {
    assert.deepEqual(types('Client\tMontant\nTRANSPORT ABC\t10\nJulie Tremblay\t20'), [
      'ORGANISATION:TRANSPORT ABC',
      'PERSONNE:Julie Tremblay',
    ]);
  });

  it('même entreprise, même jeton, avec ou sans forme juridique', () => {
    assert.equal(
      pose('Vexo-T inc. a payé. Merci à Vexo-T.').texte,
      '[ORGANISATION_1] a payé. Merci à [ORGANISATION_1].',
    );
  });
});

describe('matricules', () => {
  it('colonne « Matricule » ou « Code employé »', () => {
    assert.deepEqual(types('Matricule\tNom\nBAR017\tMarc Gagnon'), ['MATRICULE:BAR017', 'PERSONNE:Marc Gagnon']);
    assert.deepEqual(types('Code employé;Heures\nTRE042;40'), ['MATRICULE:TRE042']);
  });

  it('propagés aux autres documents, et appris par leur forme', () => {
    const coffre = new Coffre();
    pose('Matricule\tHeures\nBAR017\t1\nGAG002\t2\nROY113\t3', { coffre });
    assert.equal(
      pose('Régie : BAR017 et LAV555, mais pas TPS ni A1.', { coffre }).texte,
      'Régie : [MATRICULE_1] et [MATRICULE_4], mais pas TPS ni A1.',
    );
  });
});
