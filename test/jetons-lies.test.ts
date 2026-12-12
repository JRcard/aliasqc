import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import lireExcel from 'read-excel-file/node';
import { Coffre, leve, normaliser, pose } from '../src/core/index.ts';
import { copier } from '../src/cli/copie.ts';
import { appliquerSubstituts } from '../src/cli/substituts.ts';
import { xlsxComplet } from './outils/documents.ts';

/** Pose, et vérifie au passage que leve redonne exactement le texte d'origine. */
function masquer(texte: string, coffre = new Coffre()): string {
  const r = pose(texte, { coffre });
  assert.equal(leve(r.texte, coffre), normaliser(texte));
  return r.texte;
}

describe('jetons liés : une même personne, écrite de plusieurs façons dans un document', () => {
  it('nom seul, civilité et prénom seul reliés au nom complet', () => {
    assert.equal(
      masquer('Julie Tremblay a signé. Mme Tremblay a rappelé. Julie est partie.'),
      '[PERSONNE_1] a signé. Mme [NOM_PERSONNE_1] a rappelé. [PRENOM_PERSONNE_1] est partie.',
    );
  });

  it('forme « NOM, Prénom », et un nom seul placé avant le nom complet', () => {
    assert.equal(
      masquer('TREMBLAY, Julie\nSuivi : Tremblay rappelle. Julie confirme.'),
      '[PERSONNE_1]\nSuivi : [NOM_PERSONNE_1] rappelle. [PRENOM_PERSONNE_1] confirme.',
    );
    assert.equal(masquer('Tremblay a signé avant Julie Tremblay.'), '[NOM_PERSONNE_1] a signé avant [PERSONNE_1].');
  });

  it('deux candidats possibles : pas de lien, on ne devine pas', () => {
    assert.equal(
      masquer('Julie Tremblay et Marc Tremblay. Tremblay a signé.'),
      '[PERSONNE_1] et [PERSONNE_2]. [PERSONNE_3] a signé.',
    );
  });

  it('jamais d’un document à l’autre : sans le nom complet dans le texte, jeton ordinaire', () => {
    const coffre = new Coffre();
    masquer('Julie Tremblay a signé.', coffre);
    assert.equal(masquer('Tremblay a rappelé.', coffre), '[PERSONNE_2] a rappelé.');
    assert.equal(masquer('Julie Tremblay, puis Tremblay.', coffre), '[PERSONNE_1], puis [NOM_PERSONNE_1].');
  });

  it('dans un tableau : la note « Voir avec Tremblay » vise la personne de la colonne', () => {
    assert.equal(
      masquer('Employé\tNotes\nJulie Tremblay\tAbsente\nMarc Gagnon\tVoir avec Tremblay'),
      'Employé\tNotes\n[PERSONNE_1]\tAbsente\n[PERSONNE_2]\tVoir avec [NOM_PERSONNE_1]',
    );
  });

  it('coffre : relu du JSON, un jeton lié reste lié ; le retirer avec son nom complet', () => {
    const coffre = new Coffre();
    masquer('Julie Tremblay, puis Tremblay.', coffre);
    const relu = Coffre.depuisJSON(JSON.parse(JSON.stringify(coffre)));
    assert.equal(relu.valeur('[NOM_PERSONNE_1]'), 'Tremblay');
    assert.equal(
      masquer('Marc Gagnon. Julie Tremblay et Tremblay.', relu),
      '[PERSONNE_2]. [PERSONNE_1] et [NOM_PERSONNE_1].',
    );
    assert.deepEqual(
      relu
        .retirer('[PERSONNE_1]')
        .map((e) => e.jeton)
        .sort(),
      ['[NOM_PERSONNE_1]', '[PERSONNE_1]'],
    );
  });

  it('substituts : la même partie du nom fictif', () => {
    const coffre = new Coffre();
    const masque = masquer('Julie Tremblay a signé. Mme Tremblay a rappelé. Julie est partie.', coffre);
    const fictif = appliquerSubstituts(masque, coffre);
    const [prenom, nom] = fictif.split(' a signé')[0]!.split(' ');
    assert.equal(fictif, `${prenom} ${nom} a signé. Mme ${nom} a rappelé. ${prenom} est partie.`);
  });
});

describe('jetons liés dans une copie Excel', () => {
  const temp = mkdtempSync(join(tmpdir(), 'aliasqc-lies-'));
  after(() => rmSync(temp, { recursive: true, force: true }));

  it('mêmes jetons dans les cellules et dans les autres parties ; le filet de sécurité passe', async () => {
    const src = join(temp, 'src');
    const vers = join(temp, 'vers');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(src);
    writeFileSync(
      join(src, 'paie.xlsx'),
      xlsxComplet({
        feuilles: [
          {
            nom: 'Paie',
            lignes: [
              ['Employé', 'Notes'],
              ['Julie Tremblay', 'Voir avec Tremblay'],
            ],
          },
        ],
        commentaire: 'Tremblay absente',
      }),
    );
    const [r] = await copier(src, { vers, coffre: new Coffre(), substituts: false, modele: false, jamais: [] });
    assert.equal(r?.statut, 'copie', r?.notes.join(' ') ?? '');
    const [feuille] = await lireExcel(join(vers, 'paie.xlsx'));
    assert.deepEqual(feuille!.data[1], ['[PERSONNE_1]', 'Voir avec [NOM_PERSONNE_1]']);
    const parties = unzipSync(new Uint8Array(readFileSync(join(vers, 'paie.xlsx'))));
    const tout = Object.values(parties)
      .map((o) => strFromU8(o))
      .join('\n');
    assert.doesNotMatch(tout, /Tremblay/);
    assert.match(strFromU8(parties['xl/comments1.xml']!), /\[NOM_PERSONNE_1\] absente/);
  });
});
