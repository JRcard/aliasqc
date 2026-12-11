// Génère src/core/noms/municipalites.ts à partir du Répertoire des municipalités du Québec
// (ministère des Affaires municipales et de l'Habitation, CC BY 4.0, via Données Québec).
// Seuls les noms de municipalités, de MRC et de régions sont gardés (pas les élus ni les coordonnées).
// Utilisation : node scripts/generer-municipalites.ts MUN.csv
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Découpe une ligne CSV entre guillemets. */
function champs(ligne: string): string[] {
  const res: string[] = [];
  let courant = '';
  let guillemets = false;
  for (const c of ligne) {
    if (c === '"') guillemets = !guillemets;
    else if (c === ',' && !guillemets) {
      res.push(courant);
      courant = '';
    } else courant += c;
  }
  res.push(courant);
  return res;
}

const plier = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’]/g, "'").trim();

const [fichier] = process.argv.slice(2);
if (!fichier) {
  console.error('Utilisation : node scripts/generer-municipalites.ts MUN.csv');
  process.exit(2);
}
const lignes = readFileSync(fichier, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
const entete = champs(lignes[0]!);
const col = (nom: string) => entete.indexOf(nom);
const [iNom, iRegion, iMrc] = [col('munnom'), col('regadm'), col('mrc')];

const noms = new Set<string>();
for (const ligne of lignes.slice(1)) {
  const c = champs(ligne);
  for (const i of [iNom, iRegion, iMrc]) {
    const v = (c[i] ?? '').replace(/\s*\(\d+\)\s*$/, '').trim(); // « Saguenay--Lac-Saint-Jean (02) »
    if (!v) continue;
    noms.add(plier(v));
    for (const partie of v.split(/--/)) noms.add(plier(partie)); // « Saguenay », « Lac-Saint-Jean »
  }
}
const liste = [...noms].filter((n) => n.length >= 3).sort();
writeFileSync(
  join(import.meta.dirname, '..', 'src', 'core', 'noms', 'municipalites.ts'),
  `// Généré par scripts/generer-municipalites.ts — ne pas modifier à la main.
// Source : Répertoire des municipalités du Québec, MAMH, CC BY 4.0, via Données Québec.
// ${liste.length} noms de municipalités, MRC et régions, sans accents, en minuscules, séparés par « | ».
export const MUNICIPALITES = ${JSON.stringify(liste.join('|'))};
`,
);
console.log(`${liste.length} noms écrits.`);
