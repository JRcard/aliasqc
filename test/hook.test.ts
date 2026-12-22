import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { traiterEvenement } from '../src/cli/hook.ts';
import { desinstaller, installer, REGLES_REFUS } from '../src/cli/installation.ts';

const racine = join(import.meta.dirname, '..');
const temp = mkdtempSync(join(tmpdir(), 'aliasqc-hook-'));
after(() => rmSync(temp, { recursive: true, force: true }));
process.env['ALIASQC_JAMAIS'] = join(temp, 'jamais-absent.txt'); // pas la liste personnelle de la machine

const evenement = (e: object) => traiterEvenement(JSON.stringify(e));
const lecture = (file_path: string) =>
  evenement({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path } });
const decision = (r: ReturnType<typeof traiterEvenement>) =>
  (r.sortie as { hookSpecificOutput?: Record<string, string> } | undefined)?.hookSpecificOutput;

describe('hook PreToolUse (Read)', () => {
  it('redirige un fichier texte sensible vers aliasqc, sans en répéter les valeurs', () => {
    const d = decision(lecture(join(racine, 'fixtures', 'courriel-client.txt')));
    assert.equal(d?.['permissionDecision'], 'deny');
    assert.match(d?.['permissionDecisionReason'] ?? '', /mcp__aliasqc__lire/);
    assert.match(d?.['permissionDecisionReason'] ?? '', /1 NAS/);
    assert.doesNotMatch(d?.['permissionDecisionReason'] ?? '', /046 454 286/);
  });

  it('redirige toujours les documents PDF, Word et Excel', () => {
    for (const nom of ['dossier.pdf', 'lettre.DOCX', 'clients.xlsx', 'budget.xlsm', 'gabarit.docm']) {
      const chemin = join(temp, nom);
      writeFileSync(chemin, 'peu importe');
      assert.equal(decision(lecture(chemin))?.['permissionDecision'], 'deny', nom);
    }
  });

  it('laisse lire un fichier propre, introuvable ou binaire', () => {
    const propre = join(temp, 'propre.ts');
    writeFileSync(propre, 'export const x = 1;');
    const binaire = join(temp, 'image.png');
    writeFileSync(binaire, Buffer.from([0x89, 0x50, 0x00, 0x34, 0x36]));
    assert.deepEqual(lecture(propre), { code: 0 });
    assert.deepEqual(lecture(join(temp, 'absent.pdf')), { code: 0 });
    assert.deepEqual(lecture(binaire), { code: 0 });
  });

  it('« Claude » dans CLAUDE.md, CLAUDE.local.md ou Claude Code n’est pas une personne', () => {
    const notes = join(temp, 'AVANCEMENT.md');
    writeFileSync(notes, 'Voir CLAUDE.md et CLAUDE.local.md.\nAvec Claude Code, on installe le hook.\n');
    assert.deepEqual(lecture(notes), { code: 0 });
    writeFileSync(notes, 'Claude a fait 40 h cette semaine.\n'); // un prénom seul reste détecté
    assert.equal(decision(lecture(notes))?.['permissionDecision'], 'deny');
  });

  it('dans les fichiers de Claude Code, cherche les identifiants mais pas les noms', () => {
    mkdirSync(join(temp, 'projet', '.claude'), { recursive: true });
    const regles = join(temp, 'projet', '.claude', 'regles.md');
    writeFileSync(regles, 'Appelle l’utilisateur Ismaël Tremblay.\n');
    assert.deepEqual(lecture(regles), { code: 0 });
    const claudeMd = join(temp, 'projet', 'CLAUDE.md');
    writeFileSync(claudeMd, 'Ismaël Tremblay\n');
    assert.deepEqual(lecture(claudeMd), { code: 0 });
    writeFileSync(regles, 'NAS 046 454 286\n');
    assert.equal(decision(lecture(regles))?.['permissionDecision'], 'deny');
  });

  it('respecte la liste personnelle jamais.txt', () => {
    const notes = join(temp, 'PLAN.md');
    writeFileSync(notes, 'Ismaël préfère les réponses courtes.\n');
    assert.equal(decision(lecture(notes))?.['permissionDecision'], 'deny');
    const jamais = join(temp, 'jamais.txt');
    writeFileSync(jamais, 'Ismaël\n');
    const avant = process.env['ALIASQC_JAMAIS'];
    process.env['ALIASQC_JAMAIS'] = jamais;
    try {
      assert.deepEqual(lecture(notes), { code: 0 });
    } finally {
      process.env['ALIASQC_JAMAIS'] = avant;
    }
  });

  it('ignore les autres outils et événements, dont les messages de l’utilisateur', () => {
    assert.deepEqual(evenement({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } }), {
      code: 0,
    });
    assert.deepEqual(evenement({ hook_event_name: 'UserPromptSubmit', prompt: 'NAS 046 454 286' }), { code: 0 });
  });

  it('JSON illisible : code 1 (non bloquant)', () => {
    assert.equal(traiterEvenement('pas du json').code, 1);
  });

  it('bout en bout : Claude Code envoie un événement, aliasqc répond en JSON', () => {
    const r = spawnSync(process.execPath, [join(racine, 'src', 'cli', 'index.ts'), 'hook'], {
      input: JSON.stringify({
        hook_event_name: 'PreToolUse',
        tool_name: 'Read',
        tool_input: { file_path: join(temp, 'dossier.pdf') },
      }),
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny');
  });
});

describe('installer / desinstaller', () => {
  it('ajoute hook et permission sans toucher au reste, sans doublon, et se retire proprement', () => {
    const reglages = join(temp, 'settings.json');
    const origine = {
      model: 'opus',
      permissions: { allow: ['Bash(git status)'] },
      hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'mon-script.sh' }] }] },
    };
    writeFileSync(reglages, JSON.stringify(origine));
    const o = { reglages, commande: 'aliasqc', mcp: false, hook: true };

    installer(o);
    installer(o); // deux fois : pas de doublon
    const installe = JSON.parse(readFileSync(reglages, 'utf8'));
    assert.equal(installe.model, 'opus');
    assert.deepEqual(installe.permissions.allow, ['Bash(git status)', 'mcp__aliasqc__lire']);
    assert.deepEqual(
      installe.hooks.PreToolUse.map((g: { matcher: string }) => g.matcher),
      ['Bash', 'Read|Grep|Bash'],
    );
    assert.deepEqual(installe.permissions.deny, [
      'Read(~/.aliasqc/**)',
      'Edit(~/.aliasqc/**)',
      'Bash(aliasqc leve)',
      'Bash(aliasqc leve *)',
      'Bash(aliasqc autoriser)',
      'Bash(aliasqc autoriser *)',
      'Bash(aliasqc controle avertir)',
    ]);
    assert.equal(installe.hooks.PreToolUse[1].hooks[0].command, 'aliasqc hook');

    desinstaller(o);
    assert.deepEqual(JSON.parse(readFileSync(reglages, 'utf8')), origine);
    assert.deepEqual(JSON.parse(readFileSync(reglages + '.aliasqc.bak', 'utf8')), origine);
  });

  it('crée settings.json s’il n’existe pas, et le vide en désinstallant', () => {
    const reglages = join(temp, 'settings-neuf.json');
    installer({ reglages, commande: 'node /x/cli/index.js', mcp: false, hook: true });
    const r = JSON.parse(readFileSync(reglages, 'utf8'));
    assert.equal(r.hooks.PreToolUse[0].hooks[0].command, 'node /x/cli/index.js hook');
    desinstaller({ reglages, mcp: false });
    assert.deepEqual(JSON.parse(readFileSync(reglages, 'utf8')), {});
  });

  it('sans l’option hook, n’ajoute que la permission et retire un hook déjà installé', () => {
    const reglages = join(temp, 'settings-sans-hook.json');
    installer({ reglages, commande: 'aliasqc', mcp: false, hook: true });
    installer({ reglages, commande: 'aliasqc', mcp: false, verification: false });
    assert.deepEqual(JSON.parse(readFileSync(reglages, 'utf8')), {
      permissions: { allow: ['mcp__aliasqc__lire'], deny: REGLES_REFUS },
    });
  });
});

describe('hook : fichiers internes d’aliasqc et fichiers de données', () => {
  const coffre = join(temp, 'interne', 'coffre.json');
  const avant = process.env['ALIASQC_COFFRE'];
  process.env['ALIASQC_COFFRE'] = coffre;
  after(() => (avant === undefined ? delete process.env['ALIASQC_COFFRE'] : (process.env['ALIASQC_COFFRE'] = avant)));
  const COFFRE = JSON.stringify({
    version: 1,
    entrees: [{ jeton: '[PERSONNE_1]', type: 'PERSONNE', valeur: 'Julie Tremblay', canonique: 'julie tremblay' }],
  });
  const ecrire = (nom: string, contenu: string) => {
    const chemin = join(temp, nom);
    writeFileSync(chemin, contenu);
    return chemin;
  };

  it('le coffre (où qu’il soit), ~/.aliasqc et une copie renommée du coffre ne se lisent pas', () => {
    mkdirSync(join(temp, 'interne'), { recursive: true });
    writeFileSync(coffre, COFFRE);
    for (const chemin of [
      coffre,
      `${coffre}.verrou`,
      join(homedir(), '.aliasqc', 'config.json'),
      ecrire('sauvegarde.json', COFFRE),
    ]) {
      const d = decision(lecture(chemin));
      assert.equal(d?.['permissionDecision'], 'deny', chemin);
      assert.match(d?.['permissionDecisionReason'] ?? '', /fichier interne d’aliasqc/);
      assert.doesNotMatch(d?.['permissionDecisionReason'] ?? '', /Tremblay/);
    }
  });

  it('un fichier de données (.json, .yaml) est vérifié en entier, noms compris ; la configuration reste du code', () => {
    assert.equal(
      decision(lecture(ecrire('clients.json', '{"employe": "Julie Tremblay"}')))?.['permissionDecision'],
      'deny',
    );
    assert.equal(decision(lecture(ecrire('equipe.yaml', 'responsable: Marc Gagnon')))?.['permissionDecision'], 'deny');
    mkdirSync(join(temp, 'projet'), { recursive: true });
    assert.deepEqual(lecture(ecrire('projet/package.json', '{"author": "Julie Tremblay"}')), { code: 0 });
    assert.deepEqual(lecture(ecrire('tests.ts', "const nom = 'Julie Tremblay';")), { code: 0 });
  });

  const bash = (command: string) =>
    evenement({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: temp });

  it('Bash : rien qui touche au dossier .aliasqc ou au coffre, pas de « aliasqc leve »', () => {
    for (const commande of [
      'cat ~/.aliasqc/coffre.json',
      'type %USERPROFILE%\\.aliasqc\\coffre.json',
      'Get-Content "$HOME/.aliasqc/projets/x.json"',
      `python -c "print(open('${coffre.replace(/\\/g, '/')}').read())"`,
      'aliasqc leve reponse.txt',
      'cd /tmp && aliasqc leve < reponse.txt',
      'node C:/outils/aliasqc/src/cli/index.ts leve reponse.txt',
    ]) {
      assert.equal(decision(bash(commande))?.['permissionDecision'], 'deny', commande);
    }
  });

  it('Bash : cat, head ou grep sur un fichier sensible est refusé comme Read ; le reste passe', () => {
    ecrire('notes.txt', 'NAS du client : 046 454 286');
    ecrire('propre.txt', 'Rien de personnel ici.');
    for (const commande of [
      'cat notes.txt',
      'head -n 5 "notes.txt"',
      'ls && grep -n NAS notes.txt',
      `cat ${join(temp, 'clients.json')}`,
    ]) {
      assert.equal(decision(bash(commande))?.['permissionDecision'], 'deny', commande);
    }
    for (const commande of [
      'cat propre.txt',
      'git status && ls -la',
      'aliasqc coffre retirer "Date" --jamais',
      'cp settings.json.aliasqc.bak settings.json',
      'grep -rn Tremblay src/',
      'aliasqc pose notes.txt > masque.txt',
    ]) {
      assert.deepEqual(bash(commande), { code: 0 }, commande);
    }
  });

  it('Grep sur un fichier sensible est refusé ; sur un dossier, permis', () => {
    const grep = (path: string) =>
      evenement({ hook_event_name: 'PreToolUse', tool_name: 'Grep', tool_input: { pattern: 'NAS', path }, cwd: temp });
    assert.equal(decision(grep('notes.txt'))?.['permissionDecision'], 'deny');
    assert.deepEqual(grep(temp), { code: 0 });
  });
});
