// Génère src/core/noms/prenoms.ts à partir de la Banque de prénoms de Retraite Québec (CC BY 4.0).
// Fichiers (Données Québec) : « Banque de prénoms - Filles » et « Banque de prénoms - Garçons », CSV 1980-…
// Utilisation : node scripts/generer-prenoms.ts filles.csv garcons.csv
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SEUIL = 20; // naissances au total depuis 1980
// Mots courants qui existent aussi comme prénoms : retirés du dictionnaire.
const MOTS_COURANTS = new Set(
  `ELLE ELLES ILS NOUS VOUS SON SES SA LEUR LEURS MON MES TON TES NOTRE VOTRE CETTE CES CELA CECI QUI QUE QUOI DONT
  POUR PAR SUR SOUS DANS AVEC SANS CHEZ VERS ENTRE APRES AVANT DEPUIS PENDANT CONTRE SELON MAIS DONC CAR PUIS AINSI
  BONJOUR BONSOIR MERCI SALUT CORDIALEMENT OUI NON TRES BIEN BON BONNE TOUT TOUS TOUTE TOUTES AUSSI ENCORE JAMAIS
  DATE TOTAL TAUX HEURES HEURE SALAIRE MONTANT BRUT NET PAIE NOM NOMS PRENOM ADRESSE VILLE PROVINCE PAYS CODE TEL
  ANNEE MOIS JOUR SEMAINE LUNDI MARDI MERCREDI JEUDI VENDREDI SAMEDI DIMANCHE JANVIER FEVRIER MARS AVRIL MAI JUIN
  JUILLET AOUT SEPTEMBRE OCTOBRE NOVEMBRE DECEMBRE QUEBEC CANADA MONTREAL LAVAL FRANCE PARIS AMERIQUE
  AMOUR DIEU ROI REINE PRINCE PRINCESSE ANGE CIEL TERRE MER OCEAN LUNE SOLEIL ETOILE FLEUR ROSE BELLE BEAU JOLI
  CLAIRE BLANCHE OLIVE AIME AIMEE DESIRE DESIREE AURORE CELESTE CONSTANCE PRUDENCE PATIENCE GRACE VICTOIRE ESPERANCE
  MARINE BIJOU NOEL NOELLE JUSTE LIBERTE PAIX JOIE HIVER ETE AUTOMNE PRINTEMPS ORANGE CERISE PRUNE AMANDE PERLE
  THE AND FOR WITH FROM THIS THAT HAVE WILL MARK BILL ART JACK GRANT HOPE FAITH JUNE APRIL MAY AUGUST DAWN SUMMER
  WINTER SKY STAR NOVA RIVER MAX ROYAL KING QUEEN NEW YORK DESIGN TEST NOTE NOTES ADMIN USER INFO`
    .split(/\s+/)
    .filter(Boolean),
);

const [filles, garcons] = process.argv.slice(2);
if (!filles || !garcons) {
  console.error('Utilisation : node scripts/generer-prenoms.ts filles.csv garcons.csv');
  process.exit(2);
}

const totaux = new Map<string, number>();
for (const fichier of [filles, garcons]) {
  const lignes = readFileSync(fichier, 'utf8').replace(/^﻿/, '').split(/\r?\n/).slice(1);
  for (const ligne of lignes) {
    const [nom = '', ...annees] = ligne.split(',');
    const total = annees.reduce((s, x) => s + (/^\d+$/.test(x) ? Number(x) : x === '<5' ? 2 : 0), 0);
    totaux.set(nom.trim(), (totaux.get(nom.trim()) ?? 0) + total);
  }
}

const prenoms = [...totaux]
  .filter(([nom, total]) => total >= SEUIL && /^[A-Z]{3,}(?:[-'][A-Z]+)*$/.test(nom) && !MOTS_COURANTS.has(nom))
  .map(([nom]) => nom)
  .sort();

const sortie = `// Généré par scripts/generer-prenoms.ts — ne pas modifier à la main.
// Source : Banque de prénoms, Retraite Québec (1980 et après), CC BY 4.0, via Données Québec.
// ${prenoms.length} prénoms donnés au moins ${SEUIL} fois, en majuscules et sans accents.
export const PRENOMS = '${prenoms.join(' ')}';
`;
writeFileSync(join(import.meta.dirname, '..', 'src', 'core', 'noms', 'prenoms.ts'), sortie);
console.log(`${prenoms.length} prénoms écrits.`);
