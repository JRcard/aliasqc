import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { traiterEvenement } from '../src/cli/hook.ts';
import { desinstaller, installer } from '../src/cli/installation.ts';

const racine = join(import.meta.dirname, '..');
const temp = mkdtempSync(join(tmpdir(), 'voile-hook-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const evenement = (e: object) => traiterEvenement(JSON.stringify(e));
const lecture = (file_path: string) => evenement({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path } });
const decision = (r: ReturnType<typeof traiterEvenement>) =>
  (r.sortie as { hookSpecificOutput?: Record<string, string> } | undefined)?.hookSpecificOutput;

describe('hook PreToolUse (Read)', () => {
  it('redirige un fichier texte sensible vers voile, sans en répéter les valeurs', () => {
    const d = decision(lecture(join(racine, 'fixtures', 'courriel-client.txt')));
    assert.equal(d?.['permissionDecision'], 'deny');
    assert.match(d?.['permissionDecisionReason'] ?? '', /mcp__voile__lire/);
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

  it('ignore les autres outils et événements, dont les messages de l’utilisateur', () => {
    assert.deepEqual(evenement({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } }), { code: 0 });
    assert.deepEqual(evenement({ hook_event_name: 'UserPromptSubmit', prompt: 'NAS 046 454 286' }), { code: 0 });
  });

  it('JSON illisible : code 1 (non bloquant)', () => {
    assert.equal(traiterEvenement('pas du json').code, 1);
  });

  it('bout en bout : Claude Code envoie un événement, voile répond en JSON', () => {
    const r = spawnSync(process.execPath, [join(racine, 'src', 'cli', 'index.ts'), 'hook'], {
      input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: join(temp, 'dossier.pdf') } }),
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
    const o = { reglages, commande: 'voile', mcp: false, hook: true };

    installer(o);
    installer(o); // deux fois : pas de doublon
    const installe = JSON.parse(readFileSync(reglages, 'utf8'));
    assert.equal(installe.model, 'opus');
    assert.deepEqual(installe.permissions.allow, ['Bash(git status)', 'mcp__voile__lire']);
    assert.deepEqual(installe.hooks.PreToolUse.map((g: { matcher: string }) => g.matcher), ['Bash', 'Read']);
    assert.equal(installe.hooks.PreToolUse[1].hooks[0].command, 'voile hook');

    desinstaller(o);
    assert.deepEqual(JSON.parse(readFileSync(reglages, 'utf8')), origine);
    assert.deepEqual(JSON.parse(readFileSync(reglages + '.voile.bak', 'utf8')), origine);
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
    installer({ reglages, commande: 'voile', mcp: false, hook: true });
    installer({ reglages, commande: 'voile', mcp: false });
    assert.deepEqual(JSON.parse(readFileSync(reglages, 'utf8')), { permissions: { allow: ['mcp__voile__lire'] } });
  });
});
