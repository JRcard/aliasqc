import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { installer, desinstaller } from '../src/cli/installation.ts';
import { comparerVersions, sortieHookMiseAJour, verifierMiseAJour } from '../src/cli/mise-a-jour.ts';

const temp = mkdtempSync(join(tmpdir(), 'aliasqc-mise-a-jour-'));
after(() => rmSync(temp, { recursive: true, force: true }));

function git(dossier: string, ...args: string[]): string {
  const r = spawnSync('git', ['-C', dossier, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

const identite = ['-c', 'user.name=essai', '-c', 'user.email=essai@exemple.invalid'];

function publier(clone: string, version: string): void {
  writeFileSync(join(clone, 'package.json'), JSON.stringify({ name: 'aliasqc', version }) + '\n');
  git(clone, 'add', 'package.json');
  git(clone, ...identite, 'commit', '-q', '-m', version);
  git(clone, 'push', '-q', 'origin', 'HEAD:main');
}

let n = 0;
/** Un dépôt nu (GitHub), le clone du poste à 0.3.0 et le clone de l'auteur. */
function depots() {
  const racine = join(temp, `cas-${++n}`);
  mkdirSync(racine);
  const nu = join(racine, 'nu.git');
  const auteur = join(racine, 'auteur');
  const poste = join(racine, 'poste');
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', nu]);
  spawnSync('git', ['clone', '-q', nu, auteur]);
  git(auteur, 'checkout', '-q', '-b', 'main');
  publier(auteur, '0.3.0');
  spawnSync('git', ['clone', '-q', nu, poste]);
  return { auteur, poste, etat: join(racine, 'etat.json') };
}

describe('vérification des mises à jour', () => {
  it('compare les versions', () => {
    assert.ok(comparerVersions('0.4.0', '0.3.9') > 0);
    assert.ok(comparerVersions('0.10.0', '0.9.0') > 0);
    assert.equal(comparerVersions('1.2.3', '1.2.3'), 0);
    assert.ok(comparerVersions('0.3.0', '0.3.1') < 0);
  });

  it('se tait quand le poste est à jour', () => {
    const d = depots();
    assert.equal(verifierMiseAJour({ dossier: d.poste, etat: d.etat }), undefined);
    assert.ok(existsSync(d.etat));
  });

  it('signale une version plus récente poussée, avec un fetch par jour au plus', () => {
    const d = depots();
    const lundi = new Date('2026-12-14T09:00:00Z');
    assert.equal(verifierMiseAJour({ dossier: d.poste, etat: d.etat, maintenant: lundi }), undefined);
    publier(d.auteur, '0.4.0');
    // Le même jour : pas de nouveau fetch, donc rien de nouveau.
    const midi = new Date('2026-12-14T12:00:00Z');
    assert.equal(verifierMiseAJour({ dossier: d.poste, etat: d.etat, maintenant: midi }), undefined);
    const mardi = new Date('2026-12-15T09:30:00Z');
    assert.deepEqual(verifierMiseAJour({ dossier: d.poste, etat: d.etat, maintenant: mardi }), {
      locale: '0.3.0',
      distante: '0.4.0',
    });
    // Le clone n'est jamais modifié par la vérification.
    assert.equal(JSON.parse(readFileSync(join(d.poste, 'package.json'), 'utf8')).version, '0.3.0');
    // Les autres sessions de ces 24 h ne font rien, pas même l'avis ; il revient le lendemain.
    const soir = new Date('2026-12-15T18:00:00Z');
    assert.equal(verifierMiseAJour({ dossier: d.poste, etat: d.etat, maintenant: soir }), undefined);
    const mercredi = new Date('2026-12-16T10:00:00Z');
    assert.ok(verifierMiseAJour({ dossier: d.poste, etat: d.etat, maintenant: mercredi }));
  });

  it('un fetch raté ne compte pas : retenté une heure plus tard, pas à chaque session', () => {
    const d = depots();
    const origine = git(d.poste, 'remote', 'get-url', 'origin');
    git(d.poste, 'remote', 'set-url', 'origin', join(temp, 'hors-ligne.git'));
    const neuf = new Date('2026-12-14T09:00:00Z');
    assert.equal(verifierMiseAJour({ dossier: d.poste, etat: d.etat, maintenant: neuf }), undefined);
    const etat = JSON.parse(readFileSync(d.etat, 'utf8'));
    assert.equal(etat.dernierFetch, undefined);
    assert.equal(etat.dernierEchec, neuf.toISOString());

    git(d.poste, 'remote', 'set-url', 'origin', origine); // de retour en ligne
    publier(d.auteur, '0.4.0');
    const neufTrente = new Date('2026-12-14T09:30:00Z');
    assert.equal(verifierMiseAJour({ dossier: d.poste, etat: d.etat, maintenant: neufTrente }), undefined);
    const dix = new Date('2026-12-14T10:05:00Z');
    assert.deepEqual(verifierMiseAJour({ dossier: d.poste, etat: d.etat, maintenant: dix }), {
      locale: '0.3.0',
      distante: '0.4.0',
    });
    assert.equal(JSON.parse(readFileSync(d.etat, 'utf8')).dernierFetch, dix.toISOString());
  });

  it('se tait hors d’un clone Git, ou sans dépôt distant joignable', () => {
    const dossier = join(temp, 'pas-un-clone');
    mkdirSync(dossier);
    writeFileSync(join(dossier, 'package.json'), '{"version":"0.3.0"}');
    assert.equal(verifierMiseAJour({ dossier, etat: join(temp, 'etat-x.json') }), undefined);
    const d = depots();
    git(d.poste, 'remote', 'set-url', 'origin', join(temp, 'introuvable.git'));
    assert.equal(verifierMiseAJour({ dossier: d.poste, etat: d.etat }), undefined);
  });

  it('écrit un message pour l’utilisateur et un contexte pour Claude', () => {
    assert.equal(sortieHookMiseAJour(undefined), '');
    const sortie = JSON.parse(sortieHookMiseAJour({ locale: '0.3.0', distante: '0.4.0' }));
    assert.match(sortie.systemMessage, /0\.4\.0.*0\.3\.0.*aliasqc mettre-a-jour/);
    assert.equal(sortie.hookSpecificOutput.hookEventName, 'SessionStart');
    assert.match(sortie.hookSpecificOutput.additionalContext, /aliasqc mettre-a-jour/);
  });
});

describe('hook SessionStart dans settings.json', () => {
  it('est ajouté par défaut, une seule fois, et retiré par la désinstallation', () => {
    const reglages = join(temp, 'settings.json');
    writeFileSync(
      reglages,
      JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'autre.sh' }] }] } }),
    );
    installer({ reglages, commande: 'aliasqc', mcp: false });
    installer({ reglages, commande: 'aliasqc', mcp: false });
    const apres = JSON.parse(readFileSync(reglages, 'utf8'));
    const commandes = apres.hooks.SessionStart.flatMap((g: { hooks: { command: string }[] }) =>
      g.hooks.map((h) => h.command),
    );
    assert.deepEqual(commandes, ['autre.sh', 'aliasqc verifier-mise-a-jour']);
    desinstaller({ reglages, mcp: false });
    const fin = JSON.parse(readFileSync(reglages, 'utf8'));
    assert.deepEqual(fin.hooks, { SessionStart: [{ hooks: [{ type: 'command', command: 'autre.sh' }] }] });
  });

  it('n’est pas ajouté avec --sans-verification', () => {
    const reglages = join(temp, 'settings-sans.json');
    installer({ reglages, commande: 'aliasqc', mcp: false, verification: false });
    const apres = JSON.parse(readFileSync(reglages, 'utf8'));
    assert.equal(apres.hooks, undefined);
  });
});
