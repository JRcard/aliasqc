// Quatrième rapport (revue de 9 copies masquées : conciliation, réquisitions, liste de matériaux, grille OCR).
// Cas reproduits avec des données fictives.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Coffre, detecter, normaliser, pose } from '../src/core/index.ts';

const types = (texte: string, options = {}) => detecter(normaliser(texte), options).map((e) => `${e.type}:${e.valeur}`);
const masquer = (texte: string, coffre = new Coffre()) => pose(normaliser(texte), { coffre }).texte;

describe('fuite : prénom composé collé à un code', () => {
  it('« TBLQ-L-MARC-ANDRÉ » : le prénom connu ailleurs dans le classeur est masqué', () => {
    const t = 'Nom Employé\tNom de la table\nMarc-André Gagnon\t190 CHAUDRONNIER TBLQ-L-MARC-ANDRÉ GAGNON-03';
    const r = masquer(t);
    assert.ok(!/MARC|GAGNON/i.test(r), r);
    assert.match(r, /TBLQ-L-\[PERSONNE_\d+\]/);
  });

  it('même sans colonne de noms, un prénom connu collé à un code est pris', () => {
    assert.ok(types('Table : TBLQ-L-MARC-ANDRÉ GAGNON-03').some((x) => x.startsWith('PERSONNE:MARC-ANDRÉ')));
  });

  it('un mot seul ne mord toujours pas dans un nom composé de lieu', () => {
    assert.deepEqual(types('Chantier du Lac-Saint-Jean', { connus: ['Jean Tremblay'] }), []);
  });
});

describe('numéros techniques : ni NAS ni matricule', () => {
  it('colonne « # Fact » : un numéro de facture qui passe Luhn n’est pas un NAS', () => {
    assert.deepEqual(types('# Fact\tMontant\n130500028\t12,00'), []);
  });

  it('« Cédule/ Classe/ Épaisseur : » devant le numéro', () => {
    assert.deepEqual(types('Cédule/ Classe/ Épaisseur : 130500028'), []);
  });

  it('un matricule de la forme apprise n’est pas pris après un libellé technique', () => {
    const connus = ['BAR017', 'TRE204', 'GAG311'].map((valeur) => ({ type: 'MATRICULE', valeur }));
    assert.deepEqual(types('Cédule/ Classe/ Épaisseur : SCH040', { connus }), []);
    assert.deepEqual(types('Employé SCH040 absent', { connus }), ['MATRICULE:SCH040']);
  });

  it('un vrai NAS reste masqué, avec ou sans mot-clé', () => {
    assert.deepEqual(types('NAS : 130 500 028'), ['NAS:130 500 028']);
    assert.deepEqual(types('Son numéro est le 130 500 028.'), ['NAS:130 500 028']);
  });
});

describe('lignes de catalogue : pas de noms dans les descriptions', () => {
  it('libellé bilingue en majuscules : rien n’est masqué ni gardé dans le coffre', () => {
    const coffre = new Coffre();
    const t =
      'Description\tQté\nVERIN JACK PLAT / FLAT BODY JACK HYDRAULIC\t2.00 UN\nCOUTEAU LAME PLAT RÉTRACTABLE\t1.00 UN';
    assert.equal(masquer(t, coffre), normaliser(t));
    assert.deepEqual(coffre.connus(), []);
  });

  it('« prénom + mot » en majuscules n’entre plus dans le coffre', () => {
    const coffre = new Coffre();
    masquer('ACHAT JACK PLAT', coffre);
    assert.deepEqual(coffre.connus(), []);
    assert.equal(masquer('LAVE VITRE PLAT', coffre), 'LAVE VITRE PLAT');
  });

  it('« NOM, Prénom » en majuscules reste fiable', () => {
    const coffre = new Coffre();
    masquer('Payé à TREMBLAY, JULIE', coffre);
    assert.equal(coffre.connus().length, 1);
  });

  it('libellés « Longueur : », « Matériel : »', () => {
    assert.deepEqual(types('Longueur : JEAN QDB33'), []);
  });
});

describe('notes de kilométrage : le mot avant la distance est un lieu', () => {
  it('ville absente de la liste ou nom connu : pas masqué devant « NNN KM »', () => {
    const t = 'Note\tTaux\nTR - TIMMINS 35 KM / LATUQUE 160 KM / DUBUC 335 KM\t0,55';
    assert.deepEqual(types(t, { connus: ['Pierre Dubuc'] }), []);
  });

  it('un nom suivi d’autre chose reste masqué', () => {
    assert.deepEqual(types('Approuvé par Pierre Dubuc pour 35 KM'), ['PERSONNE:Pierre Dubuc']);
  });
});

describe('grille de taux (OCR)', () => {
  it('« Pipefitter Foreman » d’un ancien coffre n’est plus propagé', () => {
    const coffre = Coffre.depuisJSON({
      version: 1,
      entrees: [
        {
          jeton: '[PERSONNE_94]',
          type: 'PERSONNE',
          valeur: 'Pipefitter Foreman',
          canonique: 'pipefitter foreman',
          fiable: true,
        },
      ],
    });
    assert.equal(
      masquer('Contremaître Tuvauteur  Pipefitter Foreman', coffre),
      'Contremaître Tuvauteur  Pipefitter Foreman',
    );
  });

  it('sigles de métier identiques en français et en anglais', () => {
    assert.deepEqual(types('Agent SST / SST Agent\nCoordonnateur SST / SST Coordinator', { connus: ['Marc Sst'] }), []);
  });

  it('nom d’entreprise mal lu par l’OCR : même jeton que le nom connu', () => {
    const t = '--- page 1 (OCR) ---\nMagasinier atelier Groupe Vexo-T inc.   Storekeeper workshop Groune Vexo-T';
    const r = masquer(t);
    assert.ok(!/Groune|Vexo-T/.test(r), r);
    assert.equal(new Set(r.match(/\[ORGANISATION_\d+\]/g)).size, 1);
  });

  it('pas d’approximation hors des pages d’OCR', () => {
    assert.deepEqual(
      types('Groupe Vexo-T inc. et Groune Vexo-T').filter((x) => x.includes('Groune')),
      [],
    );
  });

  it('adresse sans mot de voie, suivie d’une ville : masquée en entier', () => {
    assert.deepEqual(types('4536, L-F Tremblay, Saguenay'), ['ADRESSE:4536, L-F Tremblay']);
    assert.deepEqual(
      types('Siège : 4536, Laflèche Est (Québec) G7H 1A1').filter((x) => x.startsWith('ADRESSE')),
      ['ADRESSE:4536, Laflèche Est'],
    );
  });

  it('un montant suivi d’un nom n’est pas une adresse', () => {
    assert.deepEqual(
      types('Total 1250, Julie Tremblay').filter((x) => x.startsWith('ADRESSE')),
      [],
    );
  });
});

describe('texte déjà masqué', () => {
  it('l’en-tête des copies et les jetons existants ne sont jamais re-masqués', () => {
    const coffre = Coffre.depuisJSON({
      version: 1,
      entrees: [
        { jeton: '[PERSONNE_1]', type: 'PERSONNE', valeur: 'Copie Gagnon', canonique: 'copie gagnon', fiable: true },
      ],
    });
    const t =
      '<!-- Copie masquée par aliasqc ; les jetons comme [PERSONNE_1] remplacent les renseignements personnels. -->\n\nBonjour [PERSONNE_2].';
    assert.equal(masquer(t, coffre), t);
    // Les copies faites par voile, dont aliasqc est dérivé, portent l'ancien en-tête.
    const ancienne = t.replace('Copie masquée par aliasqc', 'Copie voilée par voile');
    assert.equal(masquer(ancienne, coffre), ancienne);
  });
});

describe('diagnostic', () => {
  it('le coffre garde la source de chaque détection', () => {
    const coffre = new Coffre();
    masquer('Nom\tTaux\nJulie Tremblay\t12', coffre);
    assert.equal(coffre.entrees()[0]?.source, 'colonne');
  });
});

describe('deuxième revue', () => {
  it('« RIO TINTO 491 KM » : le lieu reste en clair en entier, même connu comme « Rio Tinto »', () => {
    const t = 'Note\tTaux\nTR - RIO TINTO 491 KM\t0,55\nVisite usine Rio Tinto demain\t0';
    const r = masquer(t);
    assert.match(r, /TR - RIO TINTO 491 KM/);
  });

  it('un lieu appris devant une distance reste en clair ailleurs dans la même colonne', () => {
    const coffre = Coffre.depuisJSON({
      version: 1,
      entrees: [
        {
          jeton: '[PERSONNE_216]',
          type: 'PERSONNE',
          valeur: 'KRUGER',
          canonique: 'kruger',
          fiable: true,
          source: 'prenom-nom',
        },
      ],
    });
    const t =
      'Note\tTaux\nTR - KRUGER 35 KM / LATUQUE 160 KM\t1\nSHERBROOKE KRUGER 157 KM RAYONIER 703 km\t2\nBUS ST APOLINNAIRE EST ENTRE LEVIS ET KRUGER\t3';
    assert.equal(masquer(t, coffre), t);
  });

  it('une vraie personne (colonne de noms) avant une distance n’est pas apprise comme lieu', () => {
    const t = 'Nom\tNote\nPierre Dubuc\tDUBUC 35 KM\nJulie Roy\tvu par Dubuc';
    assert.match(masquer(t), /vu par \[(?:NOM_|PRENOM_)?PERSONNE_\d+\]/);
  });

  it('pouces et fractions : ligne d’article, même pour un mot propagé d’un ancien coffre', () => {
    const coffre = Coffre.depuisJSON({
      version: 1,
      entrees: [{ jeton: '[PERSONNE_61]', type: 'PERSONNE', valeur: 'BLUE', canonique: 'blue', fiable: true }],
    });
    assert.equal(masquer('1 1/2" BLUE GUARD', coffre), '1 1/2" BLUE GUARD');
    assert.deepEqual(types('1 1/2" BLUE GUARD'), []);
  });

  it('« mot mal lu + métier » d’un ancien coffre n’est plus propagé', () => {
    const coffre = Coffre.depuisJSON({
      version: 1,
      entrees: [
        {
          jeton: '[PERSONNE_94]',
          type: 'PERSONNE',
          valeur: 'Pinfit Foreman',
          canonique: 'pinfit foreman',
          fiable: true,
        },
      ],
    });
    assert.equal(masquer('Contremaître Tuvauteur  Pinfit Foreman', coffre), 'Contremaître Tuvauteur  Pinfit Foreman');
  });

  it('adresse avec initiales de voie, sans ville sur la ligne', () => {
    assert.deepEqual(
      types('4536, L-F Laurent').filter((x) => x.startsWith('ADRESSE')),
      ['ADRESSE:4536, L-F Laurent'],
    );
  });

  it('adresse dont la ville est sur la ligne suivante', () => {
    assert.deepEqual(
      types('Siège : 88, Laurent Est\nSaguenay (Québec)').filter((x) => x.startsWith('ADRESSE')),
      ['ADRESSE:88, Laurent Est'],
    );
  });
});
