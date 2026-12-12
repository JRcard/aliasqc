import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { Coffre, normaliser, pose } from '../src/core/index.ts';
import { traiterMessage } from '../src/cli/mcp.ts';
import { interrogerTableau, nombre } from '../src/cli/tableau.ts';
import { xlsx } from './outils/documents.ts';

const PAIE = [
  '## Feuille : Conciliation',
  'Projet\tSous-projet\tEmployé\tHeures TS\tHeures TD\tMontant',
  '2526P3702\t175\tJulie Tremblay\t8\t2\t1 221,88',
  '2526P3702\t175\tMarc Gagnon\t7,5\t0\t845,50',
  '2526P3702\t180\tJulie Tremblay\t4\t1\t610,00',
  '2526P9999\t010\tMarc Gagnon\t8\t0\t902,10',
].join('\n');

function preparer() {
  const coffre = new Coffre();
  const source = normaliser(PAIE);
  const masque = pose(source, { coffre }).texte;
  return {
    coffre,
    source,
    masque,
    q: (o: Parameters<typeof interrogerTableau>[3]) => interrogerTableau(source, masque, coffre, o),
  };
}

describe('nombres au format québécois et anglais', () => {
  it('lit les formats courants', () => {
    assert.equal(nombre('1 221,88'), 1221.88);
    assert.equal(nombre('1,221.88'), 1221.88);
    assert.equal(nombre('12,50 $'), 12.5);
    assert.equal(nombre('(12,50)'), -12.5);
    assert.equal(nombre('8'), 8);
    assert.ok(Number.isNaN(nombre('2526P3702')));
  });
});

describe('outil tableau', () => {
  it('total des heures par sous-projet', () => {
    const r = preparer().q({
      grouperPar: ['Sous-projet'],
      calculs: [{ op: 'somme', colonne: 'Heures TS' }, { op: 'somme', colonne: 'Heures TD' }, { op: 'nombre' }],
    });
    assert.equal(r.erreur, undefined);
    assert.match(
      r.texte,
      /Sous-projet\tsomme\(Heures TS\)\tsomme\(Heures TD\)\tnombre\n175\t15\.5\t2\t2\n180\t4\t1\t1\n010\t8\t0\t1/,
    );
  });

  it('regroupement par employé : libellés masqués, vrais calculs', () => {
    const r = preparer().q({ grouperPar: ['Employé'], calculs: [{ op: 'somme', colonne: 'Montant' }] });
    assert.match(r.texte, /\[PERSONNE_1\]\t1831\.88\n\[PERSONNE_2\]\t1747\.6/);
    assert.doesNotMatch(r.texte, /Tremblay|Gagnon/);
  });

  it('lignes où Projet = …, colonnes choisies, numéros de ligne', () => {
    const r = preparer().q({
      filtres: [{ colonne: 'projet', op: '=', valeur: '2526P9999' }],
      colonnes: ['Employé', 'Montant'],
    });
    assert.match(r.texte, /1 retenue/);
    assert.match(r.texte, /Ligne\tEmployé\tMontant\n5\t\[PERSONNE_2\]\t902,10/);
  });

  it('filtre par jeton : aliasqc retrouve la vraie valeur sur le poste', () => {
    const r = preparer().q({
      filtres: [{ colonne: 'Employé', op: '=', valeur: '[PERSONNE_1]' }],
      calculs: [{ op: 'somme', colonne: 'Heures TS' }],
    });
    assert.match(r.texte, /2 retenue\(s\)[\s\S]*\n12$/);
  });

  it('refuse de filtrer une colonne de noms par du texte (on pourrait deviner un nom)', () => {
    const r = preparer().q({
      filtres: [{ colonne: 'Employé', op: 'contient', valeur: 'Trem' }],
      calculs: [{ op: 'nombre' }],
    });
    assert.match(r.erreur ?? '', /renseignements masqués/);
    assert.match(
      preparer().q({ filtres: [{ colonne: 'Employé', op: '=', valeur: 'Julie Tremblay' }] }).erreur ?? '',
      /jeton/,
    );
  });

  it('colonne par lettre, erreurs lisibles', () => {
    assert.match(preparer().q({ calculs: [{ op: 'max', colonne: 'F' }] }).texte, /max\(Montant\)\n1221\.88/);
    assert.match(
      preparer().q({ calculs: [{ op: 'somme', colonne: 'Salaire' }] }).erreur ?? '',
      /Colonne introuvable.*A=Projet/,
    );
  });
});

describe('outil tableau par MCP', () => {
  const temp = mkdtempSync(join(tmpdir(), 'aliasqc-tableau-'));
  after(() => rmSync(temp, { recursive: true, force: true }));

  it('sur un vrai classeur, plusieurs feuilles', async () => {
    const chemin = join(temp, 'paie.xlsx');
    writeFileSync(
      chemin,
      xlsx(
        'Conciliation',
        PAIE.split('\n')
          .slice(1)
          .map((l) => l.split('\t')),
      ),
    );
    const r = (await traiterMessage(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'tableau',
          arguments: { chemin, grouper_par: ['Projet'], calculs: [{ op: 'somme', colonne: 'Montant' }] },
        },
      },
      { coffre: join(temp, 'coffre.json'), version: 't', modele: false },
    )) as { result: { content: { text: string }[]; isError?: boolean } };
    assert.equal(r.result.isError, undefined, r.result.content[0]?.text ?? '');
    assert.match(r.result.content[0]!.text, /2526P3702\t2677\.38\n2526P9999\t902\.1/);
  });
});
