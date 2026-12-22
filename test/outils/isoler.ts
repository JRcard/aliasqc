// Chargé avant chaque fichier de test (npm test) : les rapports et les autorisations du contrôle du masquage,
// la configuration (sans modèle, contrôle « refuser ») et l'état de la vérification des mises à jour, vont dans un dossier temporaire, jamais dans le ~/.aliasqc de la machine. Les processus enfants en héritent.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (!process.env['ALIASQC_RAPPORTS']) {
  const dossier = mkdtempSync(join(tmpdir(), 'aliasqc-isole-'));
  process.env['ALIASQC_RAPPORTS'] = join(dossier, 'rapports.jsonl');
  process.env['ALIASQC_AUTORISATIONS'] = join(dossier, 'autorisations.json');
  process.env['ALIASQC_MISE_A_JOUR'] = join(dossier, 'mise-a-jour.json');
  process.env['ALIASQC_CONFIG'] = join(dossier, 'config.json');
  writeFileSync(process.env['ALIASQC_CONFIG'], JSON.stringify({ modele: false, controle: 'refuser' }));
  process.on('exit', () => rmSync(dossier, { recursive: true, force: true }));
}
