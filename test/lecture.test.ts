import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { nettoyerFeuille } from '../src/cli/extraire.ts';
import { extraire } from '../src/cli/lecture.ts';
import { traiterMessage } from '../src/cli/mcp.ts';
import { dossierOcr, fermerOcr } from '../src/cli/ocr.ts';
import { pdf, xlsx } from './outils/documents.ts';

const racine = join(import.meta.dirname, '..');
const temp = mkdtempSync(join(tmpdir(), 'aliasqc-lecture-'));
after(async () => {
  await fermerOcr(); // le processus d'OCR garderait les tests ouverts
  rmSync(temp, { recursive: true, force: true });
});
const options = { coffre: join(temp, 'coffre.json'), version: 'test', modele: false };

let id = 0;
async function lire(args: Record<string, unknown>) {
  const r = (await traiterMessage(
    { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name: 'lire', arguments: args } },
    options,
  )) as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  return { texte: r.result.content[0]?.text ?? '', erreur: r.result.isError ?? false };
}

describe('Excel : feuilles nettoyées', () => {
  it('retire colonnes vides à droite, lignes vides à la fin, et fusionne les lignes vides', () => {
    assert.deepEqual(nettoyerFeuille([['a', 'b', '', ''], ['', '', ''], ['', ''], ['c'], [''], ['', '']]), [
      'a\tb',
      '',
      'c',
    ]);
  });
});

describe('lecture par morceaux', () => {
  const texte = ['## Feuille : Paie', 'l1', 'l2', 'l3', '', '## Feuille : Régie', 'r1', 'r2'].join('\n');

  it('une feuille', () => {
    assert.equal(extraire(texte, { feuille: 'régie' }).texte, '## Feuille : Régie\nr1\nr2');
    assert.match(extraire(texte, { feuille: 'Autre' }).erreur ?? '', /Feuille introuvable.*Paie, Régie/);
    assert.match(extraire(texte).notes.join(' '), /Feuilles : Paie, Régie/);
  });

  it('plage de lignes et limite de taille, avec la suite indiquée', () => {
    assert.equal(extraire(texte, { feuille: 'Paie', ligneDebut: 2, ligneFin: 3 }).texte, 'l1\nl2');
    const coupe = extraire(texte, { limite: 20 });
    assert.equal(coupe.texte, '## Feuille : Paie');
    assert.match(coupe.notes.join(' '), /ligne_debut=2/);
  });

  it('pages d’un PDF', () => {
    const pdf = ['--- page 1 ---', 'a', '', '--- page 2 ---', 'b', '', '--- page 3 ---', 'c'].join('\n');
    assert.equal(extraire(pdf, { pages: '2-3' }).texte, '--- page 2 ---\nb\n\n--- page 3 ---\nc');
    assert.equal(extraire(pdf, { pages: '1,3' }).texte, '--- page 1 ---\na\n\n--- page 3 ---\nc');
    assert.match(extraire(pdf, { pages: '9' }).erreur ?? '', /3/);
  });

  it('lignes vides ou à zéro omises, numérotation conservée, option pour les inclure', () => {
    const t = [
      '## Feuille : Sommaire',
      'Projet\tHeures\tMontant',
      'A\t8\t100',
      '\t0\t0,00',
      '\t0\t0',
      'B\t2\t-',
      '\t\t',
    ].join('\n');
    const r = extraire(t);
    assert.equal(r.texte, '## Feuille : Sommaire\nProjet\tHeures\tMontant\nA\t8\t100\nB\t2\t-');
    assert.match(r.notes.join(' '), /3 ligne\(s\) vide\(s\) ou à zéro omise\(s\) \(lignes 4 à 5, 7\)/);
    assert.equal(extraire(t, { inclureVides: true }).texte, t);
  });

  it('coordonnées Excel : numéro de ligne et lettres de colonnes', () => {
    const t = ['## Feuille : Paie', '\tDate\tNom', '\t2026-11-02\t[PERSONNE_1]'].join('\n');
    const r = extraire(t, { coordonnees: true, rangees: [undefined, 3, 4] });
    assert.equal(r.texte, '## Feuille : Paie\n3│\tDate\tNom\n4│\t2026-11-02\t[PERSONNE_1]');
    assert.match(r.notes.join(' '), /Colonnes : B=Date, C=Nom/);
  });

  it('outil lire : gros classeur lu par morceaux, mêmes jetons d’un morceau à l’autre', async () => {
    const lignes = [
      ['Employé', 'Heures'],
      ...Array.from({ length: 5000 }, (_, i) => [i % 2 ? 'Marc Gagnon' : 'Julie Tremblay', String(i)]),
    ];
    const chemin = join(temp, 'gros.xlsx');
    writeFileSync(chemin, xlsx('Paie', lignes));
    const premier = await lire({ chemin });
    assert.match(premier.texte, /Réponse coupée/);
    assert.ok(premier.texte.length < 70_000);
    const suite = await lire({ chemin, ligne_debut: 2990 });
    assert.match(suite.texte, /\[PERSONNE_1\]\t2988/);
    assert.match(premier.texte, /\[PERSONNE_1\]\t0/);
  });
});

const ocrPret = existsSync(join(dossierOcr(), 'fra.traineddata'));

describe('PDF scanné (OCR)', { skip: !ocrPret && 'OCR non préparé (aliasqc modele)' }, () => {
  it('le texte du scan est lu par OCR, puis masqué', async () => {
    const r = await lire({ chemin: join(racine, 'fixtures', 'scan-fictif.pdf') });
    assert.equal(r.erreur, false, r.texte);
    assert.match(r.texte, /lue\(s\) par OCR/);
    assert.match(r.texte, /Employé : \[PERSONNE_\d+\]/);
    assert.match(r.texte, /\[TELEPHONE_\d+\]/);
    assert.match(r.texte, /28,75 \$/);
    assert.doesNotMatch(r.texte, /Gagnon|555-0142/);
  });

  it('tableau scanné : colonnes gardées (tabulations), colonne Employé masquée, métiers et taux intacts', async () => {
    const r = await lire({ chemin: join(racine, 'fixtures', 'scan-tableau-fictif.pdf') });
    assert.equal(r.erreur, false, r.texte);
    assert.match(r.texte, /Employé\tMétier\tTS jour\tTD jour/);
    assert.match(r.texte, /\[PERSONNE_\d+\]\tSurintendant\t62,45\t93,68/);
    assert.match(r.texte, /\[PERSONNE_\d+\]\tSoudeur\t45,99\t68,99/);
    assert.doesNotMatch(r.texte, /Gagnon|Kowalski|Roy/);
  });

  it('PDF sans texte ni image : erreur claire, pas « aucun renseignement »', async () => {
    const chemin = join(temp, 'vide.pdf');
    writeFileSync(chemin, pdf(''));
    const r = await lire({ chemin });
    assert.equal(r.erreur, true);
    assert.match(r.texte, /aucun texte n'a pu être extrait/);
  });
});

describe('aliasqc coffre (ligne de commande)', () => {
  const cli = join(racine, 'src', 'cli', 'index.ts');
  const coffre = join(temp, 'coffre-cli.json');
  const env = { ...process.env, ALIASQC_MODELE: '0', ALIASQC_JAMAIS: join(temp, 'jamais.txt') };
  const aliasqc = (args: string[], input?: string) =>
    spawnSync(process.execPath, [cli, ...args, '--coffre', coffre], { input, encoding: 'utf8', env });

  it('liste n’affiche que des aperçus, retirer --jamais retire et ajoute à la liste', () => {
    aliasqc(['pose'], 'Mme Tremblay et M. Paul Roy');
    const liste = aliasqc(['coffre', 'liste']);
    assert.match(liste.stdout, /\[PERSONNE_1\]/);
    assert.doesNotMatch(liste.stdout, /Tremblay|Paul Roy/);

    const r = aliasqc(['coffre', 'retirer', 'Tremblay', '--jamais']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /1 entrée\(s\) retirée/);
    assert.equal(readFileSync(join(temp, 'jamais.txt'), 'utf8'), 'Tremblay\n');
    assert.equal(aliasqc(['pose'], 'Tremblay').stdout, 'Tremblay');
  });

  it('scan lit aussi les documents (Excel)', () => {
    const chemin = join(temp, 'scan.xlsx');
    writeFileSync(
      chemin,
      xlsx('Clients', [
        ['Client', 'Courriel'],
        ['Julie Tremblay', 'julie@exemple.ca'],
      ]),
    );
    const r = aliasqc(['scan', chemin]);
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stdout, /PERSONNE/);
    assert.match(r.stdout, /COURRIEL/);
  });
});
