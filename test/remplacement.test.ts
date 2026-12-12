import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { Coffre } from '../src/core/index.ts';
import { installer, remplacerVoile, voilePresent } from '../src/cli/installation.ts';

const temp = mkdtempSync(join(tmpdir(), 'aliasqc-remplacement-'));
after(() => rmSync(temp, { recursive: true, force: true }));

let n = 0;
/** Un poste de test : settings.json, ~/.voile et ~/.aliasqc dans un dossier à part. */
function poste(reglages: object | undefined) {
  const racine = join(temp, `poste-${++n}`);
  mkdirSync(racine);
  const chemins = {
    reglages: join(racine, 'settings.json'),
    dossierVoile: join(racine, '.voile'),
    dossierAliasqc: join(racine, '.aliasqc'),
  };
  if (reglages) writeFileSync(chemins.reglages, JSON.stringify(reglages));
  return chemins;
}

/** Un coffre écrit par voile 0.1.0 : sans compteurs. */
const coffreVoile = {
  version: 1,
  entrees: [{ jeton: '[PERSONNE_1]', type: 'PERSONNE', valeur: 'Julie Tremblay', canonique: 'julie tremblay' }],
};

const reglagesVoile = {
  model: 'opus',
  permissions: {
    allow: ['Bash(git status)', 'mcp__voile__lire'],
    deny: ['Read(./secret)', 'Read(~/.voile/**)', 'Edit(~/.voile/**)', 'Bash(voile leve)', 'Bash(voile leve *)'],
  },
  hooks: {
    PreToolUse: [
      { matcher: 'Bash', hooks: [{ type: 'command', command: 'mon-script.sh' }] },
      { matcher: 'Read', hooks: [{ type: 'command', command: 'voile hook', timeout: 10 }] },
    ],
  },
};

describe('remplacer voile', () => {
  it('retire les réglages de voile, garde les autres, et signale son hook', () => {
    const p = poste(reglagesVoile);
    const r = remplacerVoile({ ...p, mcp: false });
    assert.equal(r.avaitHook, true);
    const apres = JSON.parse(readFileSync(p.reglages, 'utf8'));
    assert.equal(apres.model, 'opus');
    assert.deepEqual(apres.permissions, { allow: ['Bash(git status)'], deny: ['Read(./secret)'] });
    assert.deepEqual(apres.hooks.PreToolUse, [reglagesVoile.hooks.PreToolUse[0]]);
    assert.deepEqual(JSON.parse(readFileSync(p.reglages + '.aliasqc.bak', 'utf8')), reglagesVoile);
  });

  it('reconnaît un hook de voile lancé par node depuis son dossier', () => {
    const p = poste({
      hooks: {
        PreToolUse: [
          { matcher: 'Read', hooks: [{ type: 'command', command: 'node "D:/outils/voile/dist/cli/index.js" hook' }] },
        ],
      },
    });
    assert.equal(remplacerVoile({ ...p, mcp: false }).avaitHook, true);
    assert.deepEqual(JSON.parse(readFileSync(p.reglages, 'utf8')), {});
  });

  it('déplace les données de voile ; son coffre se lit et continue sa numérotation', () => {
    const p = poste(reglagesVoile);
    mkdirSync(join(p.dossierVoile, 'modeles'), { recursive: true });
    writeFileSync(join(p.dossierVoile, 'modeles', 'poids.bin'), 'x');
    writeFileSync(join(p.dossierVoile, 'coffre.json'), JSON.stringify(coffreVoile));
    remplacerVoile({ ...p, mcp: false });
    assert.equal(existsSync(p.dossierVoile), false);
    assert.equal(readFileSync(join(p.dossierAliasqc, 'modeles', 'poids.bin'), 'utf8'), 'x');
    const coffre = Coffre.depuisJSON(JSON.parse(readFileSync(join(p.dossierAliasqc, 'coffre.json'), 'utf8')));
    assert.equal(coffre.jetonPour('PERSONNE', 'Julie Tremblay', 'julie tremblay'), '[PERSONNE_1]');
    assert.equal(coffre.jetonPour('PERSONNE', 'Paul Roy', 'paul roy'), '[PERSONNE_2]');
  });

  it('ne fusionne jamais deux coffres : celui de voile reste à sa place, le reste passe', () => {
    const p = poste(undefined);
    mkdirSync(p.dossierVoile);
    mkdirSync(p.dossierAliasqc);
    writeFileSync(join(p.dossierVoile, 'coffre.json'), JSON.stringify(coffreVoile));
    writeFileSync(join(p.dossierVoile, 'jamais.txt'), 'Ismaël\n');
    writeFileSync(join(p.dossierAliasqc, 'coffre.json'), '{"version":1,"entrees":[]}');
    const r = remplacerVoile({ ...p, mcp: false });
    assert.equal(readFileSync(join(p.dossierAliasqc, 'coffre.json'), 'utf8'), '{"version":1,"entrees":[]}');
    assert.equal(readFileSync(join(p.dossierVoile, 'coffre.json'), 'utf8'), JSON.stringify(coffreVoile));
    assert.equal(readFileSync(join(p.dossierAliasqc, 'jamais.txt'), 'utf8'), 'Ismaël\n');
    assert.ok(r.lignes.some((l) => l.includes('coffre.json')));
  });

  it('voilePresent : par ses réglages ou son dossier ; un poste propre, non', () => {
    const p = poste({ permissions: { allow: ['Bash(git status)'] } });
    assert.equal(voilePresent(p.reglages, p.dossierVoile), false);
    mkdirSync(p.dossierVoile);
    assert.equal(voilePresent(p.reglages, p.dossierVoile), true);
    const q = poste(reglagesVoile);
    assert.equal(voilePresent(q.reglages, q.dossierVoile), true);
  });

  it('puis installer : aliasqc à la place de voile, sans doublon', () => {
    const p = poste(reglagesVoile);
    const r = remplacerVoile({ ...p, mcp: false });
    installer({ reglages: p.reglages, commande: 'aliasqc', mcp: false, hook: r.avaitHook });
    const apres = JSON.parse(readFileSync(p.reglages, 'utf8'));
    assert.deepEqual(apres.permissions.allow, ['Bash(git status)', 'mcp__aliasqc__lire']);
    assert.ok(!JSON.stringify(apres).includes('voile'));
    assert.equal(apres.hooks.PreToolUse[1].hooks[0].command, 'aliasqc hook');
  });
});
