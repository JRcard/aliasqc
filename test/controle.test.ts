import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { pose } from '../src/core/index.ts';
import { traiterEvenement } from '../src/cli/hook.ts';
import { traiterMessage } from '../src/cli/mcp.ts';
import { autoriser, lireRapports } from '../src/cli/verrou.ts';

const racine = join(import.meta.dirname, '..');
const fixture = join(racine, 'fixtures', 'liste-dossiers-fictive.csv');
const temp = mkdtempSync(join(tmpdir(), 'aliasqc-controle-'));
after(() => rmSync(temp, { recursive: true, force: true }));
process.env['ALIASQC_JAMAIS'] = join(temp, 'jamais-absent.txt');
const options = { coffre: join(temp, 'coffre.json'), version: 'test', modele: false };

/** Valeurs inventées du jeu fictif que la détection seule laisse passer. */
const FUITES = ['Zéphyr', 'Intact', 'Zéphyria', 'Qwerty', 'Zorblax', 'Vandelay'];

let id = 0;
async function outil(name: string, args: Record<string, unknown>) {
  const r = (await traiterMessage(
    { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } },
    options,
  )) as { result: { content: { text: string }[]; isError?: boolean } };
  return { texte: r.result.content[0]?.text ?? '', erreur: r.result.isError ?? false };
}

/** Une colonne « Partie adverse » dont la moitié des noms échappe à la détection. */
function colonneTrouee(): string {
  const lignes = ['Dossier;Partie adverse'];
  const connus = ['Julie Tremblay', 'Marc Gagnon', 'Pierre Côté', 'Nadia Roy', 'Luc Fortin'];
  const inconnus = ['Zorblax Bricolo', 'Quixa Vandelay', 'Brindle Oxworth', 'Pyke Mernauld', 'Tolvy Quenshaw'];
  connus.forEach((n, i) => lignes.push(`A-${i};${n}`, `B-${i};${inconnus[i]}`));
  return lignes.join('\n') + '\n';
}

describe('contrôle du masquage (cœur)', () => {
  it('masque les suspects forts du jeu fictif, sans valeur dans le rapport', () => {
    const r = pose(readFileSync(fixture, 'utf8'));
    assert.equal(r.controle?.verdict, 'suspects-masques');
    for (const f of FUITES) assert.doesNotMatch(r.texte, new RegExp(f), f);
    assert.match(r.texte, /\[SUSPECT_\d+\]/);
    const rapport = JSON.stringify(r.controle?.rapport);
    for (const f of FUITES) assert.doesNotMatch(rapport, new RegExp(f), f);
    assert.match(rapport, /colonne-de-noms/);
    assert.match(rapport, /entre-parentheses/);
    assert.match(rapport, /organisme/);
    assert.match(r.texte, /cabinet-fictif\.ca/); // un nom de domaine n'est pas un suspect
  });

  it('les suspects ont leurs jetons dans le coffre (ecrire les remet)', () => {
    const r = pose('Partie adverse : Intact Assurance.');
    const jeton = r.texte.match(/\[SUSPECT_\d+\]/)?.[0];
    assert.ok(jeton);
    assert.equal(r.coffre.valeur(jeton!), 'Intact Assurance');
  });

  it('insuffisant quand une colonne de noms reste à moitié en clair', () => {
    const r = pose(colonneTrouee());
    assert.equal(r.controle?.verdict, 'insuffisant');
    assert.match(r.controle?.motif ?? '', /partie adverse/);
    assert.doesNotMatch(r.controle?.motif ?? '', /Zorblax|Vandelay/);
  });

  it('la ville avant le code postal reste en clair, sans rien au rapport', () => {
    const r = pose('Bureau de Granby, J2G 5B6, ouvert le lundi.');
    assert.deepEqual(r.controle?.rapport, []);
    assert.equal(r.controle?.verdict, 'suffisant');
  });

  it('aucun suspect fort dans le corpus d’évaluation', () => {
    const dossier = join(racine, 'eval', 'corpus');
    for (const f of readdirSync(dossier)) {
      const r = pose(readFileSync(join(dossier, f), 'utf8'));
      assert.equal(r.controle?.forts.length, 0, f);
    }
  });

  it('controle: false le coupe', () => {
    const r = pose('Partie : Université Zéphyria', { controle: false });
    assert.equal(r.controle, undefined);
    assert.match(r.texte, /Zéphyria/);
  });
});

describe('contrôle du masquage (outils)', () => {
  it('lire : suspects masqués et annoncés, rapport noté sans valeur ni chemin', async () => {
    const avant = lireRapports().length;
    const r = await outil('lire', { chemin: fixture });
    assert.equal(r.erreur, false);
    assert.match(r.texte, /Contrôle du masquage : \d+ renseignement\(s\) suspect\(s\) masqué\(s\)/);
    for (const f of FUITES) assert.doesNotMatch(r.texte, new RegExp(f), f);
    const rapports = lireRapports();
    assert.equal(rapports.length, avant + 1);
    const ligne = JSON.stringify(rapports.at(-1));
    assert.doesNotMatch(ligne, /liste-dossiers|Zorblax|Intact/);
    assert.equal(rapports.at(-1)?.verdict, 'suspects-masques');
  });

  it('lire et tableau refusent un fichier insuffisant, puis l’acceptent une fois autorisé', async () => {
    const chemin = join(temp, 'trouee.csv');
    writeFileSync(chemin, colonneTrouee());
    const refus = await outil('lire', { chemin });
    assert.equal(refus.erreur, true);
    assert.match(refus.texte, /masquage insuffisant/);
    assert.match(refus.texte, /aliasqc autoriser/);
    assert.doesNotMatch(refus.texte, /Zorblax|Tremblay/);
    assert.equal((await outil('tableau', { chemin })).erreur, true);

    autoriser(chemin);
    const ok = await outil('lire', { chemin });
    assert.equal(ok.erreur, false);
    assert.match(ok.texte, /autorisée par l'utilisateur/);
    assert.doesNotMatch(ok.texte, /Zorblax|Vandelay|Tremblay/); // les suspects restent masqués

    writeFileSync(chemin, colonneTrouee() + 'C-9;Julie Tremblay\n'); // modifié : contrôlé de nouveau
    assert.equal((await outil('lire', { chemin })).erreur, true);
  });

  it('les autorisations ne gardent jamais le chemin en clair, et celles d’avant sont converties', async () => {
    const fichier = process.env['ALIASQC_AUTORISATIONS']!;
    const chemin = join(temp, 'Dossier Tremblay', 'trouee.csv');
    spawnSync(process.execPath, ['-e', `require('fs').mkdirSync(${JSON.stringify(join(temp, 'Dossier Tremblay'))})`]);
    writeFileSync(chemin, colonneTrouee());
    autoriser(chemin);
    assert.doesNotMatch(readFileSync(fichier, 'utf8'), /Tremblay|trouee/);
    assert.equal((await outil('lire', { chemin })).erreur, false);

    // Format d'avant : la clé est le chemin en clair.
    const ancien = join(temp, 'Dossier Gagnon.csv');
    writeFileSync(ancien, colonneTrouee());
    const { statSync } = await import('node:fs');
    const s = statSync(ancien);
    const cle = process.platform === 'win32' ? ancien.toLowerCase() : ancien;
    writeFileSync(fichier, JSON.stringify({ [cle]: { empreinte: `${s.size}:${s.mtimeMs}`, date: 'avant' } }));
    assert.equal((await outil('lire', { chemin: ancien })).erreur, false); // toujours autorisé
    assert.doesNotMatch(readFileSync(fichier, 'utf8'), /Gagnon/); // et réécrit sans le chemin
  });

  it('copier refuse un fichier insuffisant', async () => {
    const dossier = join(temp, 'a-copier');
    const vers = join(temp, 'copies');
    spawnSync(process.execPath, ['-e', `require('fs').mkdirSync(${JSON.stringify(dossier)})`]);
    writeFileSync(join(dossier, 'trouee.csv'), colonneTrouee());
    const r = await outil('copier', { chemin: dossier, vers });
    assert.match(r.texte, /REFUSÉ/);
    assert.match(r.texte, /masquage insuffisant/);
    assert.equal(existsSync(join(vers, 'trouee.csv')), false);
  });

  it('le hook refuse « aliasqc autoriser » à Claude', () => {
    const r = traiterEvenement(
      JSON.stringify({
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'aliasqc autoriser x.csv' },
      }),
    );
    const d = (r.sortie as { hookSpecificOutput?: Record<string, string> }).hookSpecificOutput;
    assert.equal(d?.['permissionDecision'], 'deny');
    assert.match(d?.['permissionDecisionReason'] ?? '', /réservés à l'utilisateur/);
    const avertir = traiterEvenement(
      JSON.stringify({
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'aliasqc controle avertir' },
      }),
    );
    assert.equal(
      (avertir.sortie as { hookSpecificOutput?: Record<string, string> }).hookSpecificOutput?.['permissionDecision'],
      'deny',
    );
  });

  it('un dossier autorisé laisse passer ses fichiers, même modifiés ou ajoutés ; pas ceux d’à côté', async () => {
    const dossier = join(temp, 'autorise');
    const voisin = join(temp, 'voisin');
    for (const d of [join(dossier, 'sous'), voisin]) mkdirSync(d, { recursive: true });
    writeFileSync(join(dossier, 'sous', 'a.csv'), colonneTrouee());
    writeFileSync(join(voisin, 'b.csv'), colonneTrouee());
    autoriser(dossier);
    assert.equal((await outil('lire', { chemin: join(dossier, 'sous', 'a.csv') })).erreur, false);
    writeFileSync(join(dossier, 'sous', 'a.csv'), colonneTrouee() + 'C-9;Julie Tremblay\n'); // modifié
    writeFileSync(join(dossier, 'nouveau.csv'), colonneTrouee()); // ajouté
    assert.equal((await outil('lire', { chemin: join(dossier, 'sous', 'a.csv') })).erreur, false);
    assert.equal((await outil('tableau', { chemin: join(dossier, 'nouveau.csv') })).erreur, false);
    assert.equal((await outil('lire', { chemin: join(voisin, 'b.csv') })).erreur, true);
    assert.doesNotMatch(readFileSync(process.env['ALIASQC_AUTORISATIONS']!, 'utf8'), /autorise/);
  });

  it('mode « avertir », par défaut : livré avec ses suspects masqués et un avertissement ; « refuser » refuse', async () => {
    const chemin = join(temp, 'avertir.csv');
    writeFileSync(chemin, colonneTrouee());
    const config = process.env['ALIASQC_CONFIG']!;
    const avant = readFileSync(config, 'utf8');
    try {
      writeFileSync(config, JSON.stringify({ modele: false, controle: 'avertir' }));
      const lu = await outil('lire', { chemin });
      assert.equal(lu.erreur, false);
      assert.match(lu.texte, /Mode « avertir »/);
      assert.match(lu.texte, /Signale-le à l'utilisateur/);
      for (const f of ['Zorblax', 'Vandelay']) assert.doesNotMatch(lu.texte, new RegExp(f), f);
      const t = await outil('tableau', { chemin });
      assert.equal(t.erreur, false);
      assert.match(t.texte, /Mode « avertir »/);
      const vers = join(temp, 'copies-avertir');
      const c = await outil('copier', { chemin, vers });
      assert.match(c.texte, /mode « avertir »/);
      assert.ok(existsSync(join(vers, 'avertir.csv')));
      writeFileSync(config, JSON.stringify({ modele: false })); // sans réglage : « avertir », le défaut
      assert.equal((await outil('lire', { chemin })).erreur, false);
      writeFileSync(config, JSON.stringify({ modele: false, controle: 'refuser' }));
      assert.equal((await outil('lire', { chemin })).erreur, true);
    } finally {
      writeFileSync(config, avant);
    }
  });

  it('« aliasqc autoriser » sans terminal ne fait rien', () => {
    const chemin = join(temp, 'autre.csv');
    writeFileSync(chemin, colonneTrouee());
    const r = spawnSync(process.execPath, [join(racine, 'src', 'cli', 'index.ts'), 'autoriser', chemin], {
      input: 'oui\n',
      encoding: 'utf8',
      env: { ...process.env, ALIASQC_MODELE: '0' },
    });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /terminal/);
    const autorisations = process.env['ALIASQC_AUTORISATIONS']!;
    assert.ok(!existsSync(autorisations) || !readFileSync(autorisations, 'utf8').includes('autre.csv'));
  });
});
