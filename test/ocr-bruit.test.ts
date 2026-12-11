// Troisième rapport : grille de taux lue par OCR (texte bruité, colonnes mal alignées).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canoniqueNom, detecter, normaliser } from '../src/core/index.ts';
import type { Entite } from '../src/core/index.ts';

const modele = (texte: string, valeur: string, fiable = false): Entite => {
  const debut = texte.indexOf(valeur);
  return {
    type: 'PERSONNE',
    debut,
    fin: debut + valeur.length,
    valeur,
    canonique: canoniqueNom(valeur),
    fiable,
    source: 'modele',
  };
};
const types = (texte: string, supplementaires: Entite[] = []) =>
  detecter(normaliser(texte), { supplementaires }).map((e) => `${e.type}:${e.valeur}`);

describe('mot-clé explicite : détection tolérante (erreurs d’OCR)', () => {
  it('« Tél : (819) 155-0142 » est un téléphone, même avec un central en 1xx', () => {
    assert.deepEqual(types('Vexo-T — Tél : (819) 155-0142'), ['TELEPHONE:(819) 155-0142']);
    assert.deepEqual(types('Téléphone: 819.177.7218 poste 4'), ['TELEPHONE:819.177.7218 poste 4']);
    assert.deepEqual(types('Fax 8191777219'), ['TELEPHONE:8191777219']);
  });

  it('sans mot-clé, la règle stricte reste : un numéro de commande n’est pas un téléphone', () => {
    assert.deepEqual(types('Commande (819) 155-0142'), []);
  });

  it('« NAS : » suivi de neuf chiffres est un NAS même si un chiffre a été mal lu', () => {
    assert.deepEqual(types('NAS : 046 454 287'), ['NAS:046 454 287']); // somme de contrôle fausse
    assert.deepEqual(types('No d’assurance sociale de l’employé : 046454287'), ['NAS:046454287']);
    assert.deepEqual(types('Lot 046 454 287'), []);
  });
});

describe('pages lues par OCR : le modèle ne devine plus de noms dans le bruit', () => {
  const page =
    '--- page 1 (OCR) ---\nTAUX MDO 2026\nPipefiter Foreman 62,45 93,68\nAgent Securite 41,20\nGeneral Forman 66,10\n\n--- page 2 ---\nTexte normal.';

  it('métiers mal lus et mots isolés : rien n’est masqué', () => {
    const sup = [
      modele(page, 'Pipefiter Foreman', true),
      modele(page, 'Securite'),
      modele(page, 'General Forman', true),
    ];
    assert.deepEqual(types(page, sup), []);
  });

  it('un vrai nom dans une page OCR reste masqué (prénom connu, ou deux mots hors vocabulaire)', () => {
    const t = '--- page 1 (OCR) ---\nResponsable : Julie Tremblay\nContact : Nkechi Okonkwo';
    assert.deepEqual(types(t, [modele(t, 'Nkechi Okonkwo', true)]), [
      'PERSONNE:Julie Tremblay',
      'PERSONNE:Nkechi Okonkwo',
    ]);
  });

  it('hors OCR, un mot isolé du modèle reste masqué comme avant', () => {
    const t = 'Le dossier a été transmis par Okonkwo hier.';
    assert.deepEqual(types(t, [modele(t, 'Okonkwo')]), ['PERSONNE:Okonkwo']);
  });
});
