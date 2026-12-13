// Chargé avant chaque fichier de test (npm test) : les rapports et les autorisations du contrôle du masquage
// vont dans un dossier temporaire, jamais dans le ~/.aliasqc de la machine. Les processus enfants en héritent.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (!process.env['ALIASQC_RAPPORTS']) {
  const dossier = mkdtempSync(join(tmpdir(), 'aliasqc-isole-'));
  process.env['ALIASQC_RAPPORTS'] = join(dossier, 'rapports.jsonl');
  process.env['ALIASQC_AUTORISATIONS'] = join(dossier, 'autorisations.json');
  process.on('exit', () => rmSync(dossier, { recursive: true, force: true }));
}
