#!/usr/bin/env node
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import { parseArgs } from 'node:util';
import { detecter, leve, pose } from '../core/index.ts';
import type { Entite } from '../core/index.ts';
import { analyser } from './analyse.ts';
import { apercu } from './apercu.ts';
import { cheminCoffre, lireCoffre, modifierCoffre, oublierCoffre } from './coffre-fichier.ts';
import { cheminConfig, ecrireConfig, lireConfig, modeleActif } from './config.ts';
import { resoudreChemin } from './chemins.ts';
import { DOCUMENTS, extraireDocument } from './extraire.ts';
import { traiterEvenement } from './hook.ts';
import { ajouterJamais, cheminJamais, lireJamais } from './jamais-fichier.ts';
import { cheminReglages, desinstaller, installer } from './installation.ts';
import { lancerServeurMcp } from './mcp.ts';
import { mettreAJour, sortieHookMiseAJour, verifierMiseAJour } from './mise-a-jour.ts';
import { autoriser, cheminRapports, lireRapports } from './verrou.ts';
import { decrireRapport } from '../core/index.ts';
import { createInterface } from 'node:readline/promises';

const VERSION: string = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

const AIDE = `aliasqc ${VERSION} — L'IA voit le texte, pas les personnes.

Utilisation :
  aliasqc scan  [fichier] [--json]     liste les renseignements trouvés et leur source (code 1 si trouvé)
  aliasqc pose  [fichier] [--coffre c] masque le texte, garde les vraies valeurs dans le coffre
  aliasqc leve  [fichier] [--coffre c] remet les vraies valeurs dans le texte
  aliasqc oublie          [--coffre c] supprime le coffre
  aliasqc copie <fichier|dossier> [--vers dossier] [--coffre c]
                                     copies masquées (Excel et CSV au même format, PDF et Word en .md),
                                     par exemple pour un dépôt git ; les originaux ne sont jamais modifiés
  aliasqc modele                       télécharge ou vérifie le modèle des noms (110 Mo) et l'OCR français
  aliasqc rapports [--json]            rapports du contrôle du masquage (sans aucune valeur)
  aliasqc autoriser <fichier|dossier>  lit ou copie quand même un fichier au masquage jugé insuffisant
                                     (dans un terminal seulement, avec confirmation ; les suspects
                                     repérés restent masqués) ; un fichier : à refaire s'il change ;
                                     un dossier : tout ce qu'il contient, même modifié ou ajouté
  aliasqc controle [avertir|refuser]   fichier au masquage insuffisant : livré avec un avertissement (défaut)
                                     ou refusé ; « avertir » dans un terminal seulement ; sans
                                     argument, affiche le mode
  aliasqc coffre liste                 entrées du coffre (aperçus seulement)
  aliasqc coffre retirer <valeur|jeton> [--jamais]
                                     retire une entrée ; --jamais : ne plus jamais la masquer

  --sans-modele    noms détectés par dictionnaire et règles seulement (rapide, sans téléchargement)

Avec Claude Code :
  aliasqc installer    [--commande "aliasqc"] [--reglages s] [--avec-hook] [--sans-mcp] [--sans-modele]
                       [--sans-verification]
                                     ajoute l'outil aliasqc (MCP) ; --avec-hook : ajoute aussi le hook
                                     qui bloque la lecture directe des documents et fichiers sensibles ;
                                     télécharge le modèle (sauf --sans-modele, retenu ensuite) ;
                                     --sans-verification : pas d'avis de nouvelle version
  aliasqc desinstaller [--reglages s] [--sans-mcp]
                                     retire tout ce qu’aliasqc a ajouté
  aliasqc mcp                          serveur MCP (lancé par Claude Code)
  aliasqc hook                         hook de lecture (lancé par Claude Code)
  aliasqc verifier-mise-a-jour         avis de nouvelle version (hook lancé par Claude Code)
  aliasqc mettre-a-jour                git pull, npm install et npm run build dans le dossier d'aliasqc

Fichiers : texte, CSV, PDF (OCR si scanné), Word (.docx, .docm), Excel (.xlsx, .xlsm).
Sans fichier, le texte est lu sur l'entrée standard.
Mots jamais masqués comme nom ou entreprise : ~/.aliasqc/jamais.txt (un par ligne).
Coffre par défaut : ~/.aliasqc/coffre.json (ou la variable ALIASQC_COFFRE).
`;

class ErreurUtilisateur extends Error {}

/**
 * Demande « oui » à l'utilisateur. Une IA qui lance des commandes n'a pas de terminal : c'est ce qui réserve
 * ces commandes (autoriser, controle avertir) à l'utilisateur lui-même.
 */
async function confirmer(commande: string, question: string): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new ErreurUtilisateur(`« aliasqc ${commande} » se lance dans un terminal, par l’utilisateur lui-même.`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const reponse = await rl.question(question);
  rl.close();
  if (reponse.trim().toLowerCase() === 'oui') return true;
  process.stderr.write('Rien n’a été changé.\n');
  return false;
}

async function lireEntree(fichier: string | undefined): Promise<string> {
  if (fichier) {
    fichier = resoudreChemin(fichier);
    if (!existsSync(fichier)) throw new ErreurUtilisateur(`Fichier introuvable : ${fichier}`);
    // PDF (avec OCR), Word, Excel : même extraction que l'outil aliasqc de Claude.
    if (DOCUMENTS.has(extname(fichier).toLowerCase())) return (await extraireDocument(fichier)).texte;
    return readFileSync(fichier, 'utf8');
  }
  if (process.stdin.isTTY)
    throw new ErreurUtilisateur('Donnez un fichier ou envoyez du texte sur l’entrée standard.\n\n' + AIDE);
  const morceaux: Buffer[] = [];
  for await (const m of process.stdin) morceaux.push(m as Buffer);
  return Buffer.concat(morceaux).toString('utf8');
}

function position(texte: string, index: number): { ligne: number; colonne: number } {
  let ligne = 1;
  let debutLigne = 0;
  for (let i = texte.indexOf('\n'); i !== -1 && i < index; i = texte.indexOf('\n', i + 1)) {
    ligne++;
    debutLigne = i + 1;
  }
  return { ligne, colonne: index - debutLigne + 1 };
}

async function scan(
  texte: string,
  fichier: string | undefined,
  json: boolean,
  avecModele: boolean,
  cheminC: string,
): Promise<number> {
  const { source, supplementaires, avertissement } = await analyser(texte, avecModele);
  if (avertissement) process.stderr.write(`Attention : ${avertissement}.\n`);
  // Avec les noms du coffre : « propagation » dit qu'un jeton vient d'un autre document.
  const entites = detecter(source, {
    supplementaires,
    jamais: lireJamais(),
    connus: lireCoffre(cheminC)?.connus() ?? [],
  });
  const lignes = entites.map((e: Entite) => ({
    ...position(source, e.debut),
    type: e.type,
    apercu: apercu(e.valeur),
    source: e.source ?? 'format',
    fiable: e.fiable === true,
  }));

  if (json) {
    process.stdout.write(JSON.stringify(lignes, null, 2) + '\n');
  } else if (lignes.length === 0) {
    process.stderr.write('Rien trouvé.\n');
  } else {
    const nom = fichier ?? '<entrée>';
    for (const l of lignes) {
      process.stdout.write(
        `${nom}:${l.ligne}:${l.colonne}  ${l.type.padEnd(12)}  ${l.apercu.padEnd(24)}  ${l.source}${l.fiable ? ', reconnu partout' : ''}\n`,
      );
    }
    process.stderr.write(`${lignes.length} renseignement(s) trouvé(s).\n`);
  }
  return lignes.length > 0 ? 1 : 0;
}

/** Télécharge la langue française de l'OCR (quelques Mo), pour les PDF scannés. */
async function preparerOcr(): Promise<void> {
  try {
    const { chargerOcr, dossierOcr } = await import('./ocr.ts');
    process.stderr.write(`OCR français dans ${dossierOcr()}…\n`);
    await chargerOcr();
    process.stderr.write('OCR prêt.\n');
  } catch (err) {
    process.stderr.write(
      `OCR non préparé (${err instanceof Error ? err.message.split('\n')[0] : String(err)}). Les PDF scannés ne pourront pas être lus.\n`,
    );
  }
}

/** aliasqc coffre liste | retirer <valeur|jeton> [--jamais] */
function coffre(action: string | undefined, args: string[], chemin: string, jamais: boolean): number {
  const c = lireCoffre(chemin);
  if (action === 'liste') {
    if (!c || c.taille === 0) {
      process.stderr.write(`Coffre vide (${chemin}).\n`);
      return 0;
    }
    for (const e of c.entrees()) {
      const lien = e.lien ? `  (${e.role === 'PRENOM' ? 'prénom' : 'nom'} de ${e.lien})` : '';
      process.stdout.write(
        `${e.jeton.padEnd(22)} ${apercu(e.valeur).padEnd(28)} ${(e.fiable ? 'reconnu partout' : 'local').padEnd(16)} ${e.source ?? ''}${lien}\n`,
      );
    }
    process.stderr.write(`${c.taille} entrée(s). Aperçus seulement : les vraies valeurs ne s'affichent pas.\n`);
    return 0;
  }
  if (action === 'retirer') {
    const cible = args.join(' ').trim();
    if (!cible)
      throw new ErreurUtilisateur(
        'Indiquez la valeur ou le jeton à retirer, par exemple : aliasqc coffre retirer "Date"',
      );
    if (!c) throw new ErreurUtilisateur(`Aucun coffre à ${chemin}.`);
    const retirees = modifierCoffre(chemin, (coffre) => coffre.retirer(cible));
    process.stderr.write(
      retirees.length > 0
        ? `${retirees.length} entrée(s) retirée(s) : ${retirees.map((e) => e.jeton).join(', ')}\n`
        : `Rien à retirer pour « ${cible} ».\n`,
    );
    if (jamais && !cible.startsWith('[')) {
      ajouterJamais(cible);
      process.stderr.write(`« ${cible} » ne sera plus masqué comme nom ou entreprise (${cheminJamais()}).\n`);
    }
    return 0;
  }
  throw new ErreurUtilisateur('Utilisation : aliasqc coffre liste | aliasqc coffre retirer <valeur|jeton> [--jamais]');
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      coffre: { type: 'string', short: 'c' },
      reglages: { type: 'string' },
      commande: { type: 'string' },
      'sans-mcp': { type: 'boolean' },
      'avec-hook': { type: 'boolean' },
      'sans-modele': { type: 'boolean' },
      'sans-verification': { type: 'boolean' },
      vers: { type: 'string' },
      json: { type: 'boolean' },
      jamais: { type: 'boolean' },
      aide: { type: 'boolean', short: 'h' },
      help: { type: 'boolean' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  const [commande, fichier, ...reste] = positionals;
  if (commande === 'coffre') return coffre(fichier, reste, cheminCoffre(values.coffre), values.jamais ?? false);
  if (values.version) {
    process.stdout.write(VERSION + '\n');
    return 0;
  }
  if (values.aide || values.help || !commande) {
    process.stdout.write(AIDE);
    return 0;
  }
  if (reste.length > 0) throw new ErreurUtilisateur('Un seul fichier à la fois.');
  const coffreChemin = cheminCoffre(values.coffre);

  switch (commande) {
    case 'scan':
      return scan(
        await lireEntree(fichier),
        fichier,
        values.json ?? false,
        modeleActif(values['sans-modele']),
        cheminCoffre(values.coffre),
      );

    case 'pose': {
      // Le modèle tourne hors verrou ; seule l'attribution des jetons se fait sous verrou, sur le coffre relu.
      const a = await analyser(await lireEntree(fichier), modeleActif(values['sans-modele']));
      if (a.avertissement) process.stderr.write(`Attention : ${a.avertissement}.\n`);
      const jamais = lireJamais();
      const resultat = modifierCoffre(coffreChemin, (coffre) =>
        pose(a.source, { coffre, supplementaires: a.supplementaires, jamais }),
      );
      process.stdout.write(resultat.texte);
      process.stderr.write(`${resultat.entites.length} renseignement(s) masqué(s). Coffre : ${coffreChemin}\n`);
      return 0;
    }

    case 'leve': {
      const coffre = lireCoffre(coffreChemin);
      if (!coffre) throw new ErreurUtilisateur(`Aucun coffre à ${coffreChemin}. Lancez d’abord « aliasqc pose ».`);
      process.stdout.write(leve(await lireEntree(fichier), coffre));
      return 0;
    }

    case 'copie': {
      if (!fichier)
        throw new ErreurUtilisateur(
          'Indiquez le fichier ou le dossier à copier : aliasqc copie documents/ --vers documents-masques/',
        );
      const source = resoudreChemin(fichier);
      if (!existsSync(source)) throw new ErreurUtilisateur(`Introuvable : ${fichier}`);
      const vers = values.vers ?? `${source.replace(/[\\/]+$/, '')}-masque`;
      const { copier } = await import('./copie.ts');
      const rapports = await copier(source, {
        vers,
        avecCoffre: (travail) => modifierCoffre(coffreChemin, travail),
        modele: modeleActif(values['sans-modele']),
        jamais: lireJamais(),
      });
      for (const r of rapports) {
        const types = Object.entries(r.parType)
          .map(([t, n]) => `${n} ${t}`)
          .join(', ');
        const etat =
          r.statut === 'copie'
            ? `copié${types ? `  (${types})` : '  (rien à masquer)'}`
            : r.statut === 'ignore'
              ? '— ignoré'
              : '✗ REFUSÉ';
        // Noms masqués seulement : cette sortie peut être lue par une IA qui a lancé la commande.
        process.stdout.write(`${r.nom}  ${etat}${r.notes.length ? `\n    ${r.notes.join('\n    ')}` : ''}\n`);
      }
      const refuses = rapports.filter((r) => r.statut === 'refuse').length;
      process.stderr.write(
        `\n${rapports.filter((r) => r.statut === 'copie').length} copié(s), ${rapports.filter((r) => r.statut === 'ignore').length} ignoré(s), ${refuses} refusé(s) → ${vers}\n` +
          `Coffre : ${coffreChemin} (gardez-le hors du dépôt). Relisez les copies avant de les commiter : un nom raté reste dans l'historique git.\n`,
      );
      return refuses > 0 ? 1 : 0;
    }

    case 'rapports': {
      const rapports = lireRapports();
      if (values.json) {
        process.stdout.write(JSON.stringify(rapports, null, 2) + '\n');
        return 0;
      }
      if (rapports.length === 0) {
        process.stderr.write(`Aucun rapport (${cheminRapports()}).\n`);
        return 0;
      }
      // Ni valeur ni chemin : cette sortie peut être lue par une IA.
      for (const r of rapports) {
        const suspects = decrireRapport(r.signaux);
        process.stdout.write(
          `${r.date.slice(0, 16).replace('T', ' ')}  ${r.fichier}${r.extension}  ${r.verdict}${r.motif ? ` — ${r.motif}` : ''}\n` +
            (suspects ? `    suspects : ${suspects}\n` : ''),
        );
      }
      return 0;
    }

    case 'autoriser': {
      if (!fichier) throw new ErreurUtilisateur('Indiquez le fichier ou le dossier : aliasqc autoriser <chemin>');
      const chemin = resoudreChemin(fichier);
      if (!existsSync(chemin)) throw new ErreurUtilisateur(`Introuvable : ${fichier}`);
      const dossier = statSync(chemin).isDirectory();
      const ok = await confirmer(
        'autoriser',
        dossier
          ? `Autoriser la lecture et la copie de tout ce que contient ce dossier, même les fichiers au masquage jugé insuffisant ?\n` +
              `Des renseignements peuvent rester visibles par l'IA (les suspects repérés restent masqués). Tapez « oui » : `
          : `Le contrôle d'aliasqc juge le masquage de ce fichier insuffisant : des renseignements peuvent rester visibles par l'IA.\n` +
              `Autoriser quand même sa lecture et sa copie (les suspects repérés restent masqués) ? Tapez « oui » : `,
      );
      if (!ok) return 1;
      autoriser(chemin);
      process.stderr.write(
        dossier ? 'Dossier autorisé, avec tout ce qu’il contient.\n' : 'Autorisé, tant que le fichier ne change pas.\n',
      );
      return 0;
    }

    case 'controle': {
      if (!fichier) {
        process.stdout.write(`${lireConfig().controle ?? 'avertir'}\n`);
        return 0;
      }
      if (fichier !== 'refuser' && fichier !== 'avertir')
        throw new ErreurUtilisateur('Utilisation : aliasqc controle [refuser|avertir]');
      // Revenir à « refuser » est toujours permis ; « avertir » relâche la protection : l'utilisateur seul.
      if (
        fichier === 'avertir' &&
        !(await confirmer(
          'controle avertir',
          `Mode « avertir » : un fichier au masquage jugé insuffisant sera lu et copié quand même, avec un avertissement.\n` +
            `Des renseignements peuvent rester visibles par l'IA (les suspects repérés restent masqués). Tapez « oui » : `,
        ))
      )
        return 1;
      ecrireConfig({ controle: fichier });
      process.stderr.write(`Contrôle du masquage : ${fichier}. Réglage : ${cheminConfig()}\n`);
      return 0;
    }

    case 'oublie':
      oublierCoffre(coffreChemin);
      process.stderr.write(`Coffre supprimé : ${coffreChemin}\n`);
      return 0;

    case 'modele': {
      const { chargerModele, dossierModeles, MODELE } = await import('../modele/index.ts');
      process.stderr.write(`Modèle ${MODELE} dans ${dossierModeles()}…\n`);
      await chargerModele({ telecharger: true });
      process.stderr.write('Modèle prêt.\n');
      await preparerOcr();
      return 0;
    }

    case 'mcp':
      await lancerServeurMcp({
        coffre: values.coffre,
        version: VERSION,
        ...(values['sans-modele'] ? { modele: false } : {}),
      });
      return 0;

    case 'hook':
      // Appel par Claude Code : une erreur ne doit jamais bloquer le travail (code 1 = non bloquant).
      try {
        const reponse = traiterEvenement(await lireEntree(undefined));
        if (reponse.sortie) process.stdout.write(JSON.stringify(reponse.sortie));
        if (reponse.erreur) process.stderr.write(reponse.erreur + '\n');
        return reponse.code;
      } catch (err) {
        process.stderr.write(`aliasqc hook : ${err instanceof Error ? err.message : String(err)}\n`);
        return 1;
      }

    case 'verifier-mise-a-jour':
      // Hook SessionStart : ne bloque jamais, ne dit rien en cas d'erreur.
      try {
        process.stdout.write(sortieHookMiseAJour(verifierMiseAJour()));
      } catch {
        // muet
      }
      return 0;

    case 'mettre-a-jour': {
      const { avant, apres } = mettreAJour();
      process.stderr.write(
        avant === apres
          ? `\naliasqc ${apres} : déjà à jour.\n`
          : `\naliasqc ${avant} → ${apres}. Redémarrez Claude Code pour utiliser la nouvelle version.\n`,
      );
      return 0;
    }

    case 'installer': {
      const reglages = cheminReglages(values.reglages);
      const hook = values['avec-hook'] ?? false;
      const rapport = installer({
        reglages,
        commande: values.commande ?? 'aliasqc',
        mcp: !values['sans-mcp'],
        hook,
        verification: !values['sans-verification'],
      });
      process.stderr.write(rapport.lignes.join('\n') + '\n');
      if (values['sans-modele']) {
        ecrireConfig({ modele: false });
        process.stderr.write(`Modèle désactivé (noms par dictionnaire et règles). Réglage : ${cheminConfig()}\n`);
      } else {
        ecrireConfig({ modele: true });
        process.stderr.write('Téléchargement du modèle de détection des noms (110 Mo, une seule fois)…\n');
        try {
          const { chargerModele } = await import('../modele/index.ts');
          await chargerModele({ telecharger: true });
          process.stderr.write('Modèle prêt.\n');
          await preparerOcr();
        } catch (err) {
          process.stderr.write(
            `Modèle non téléchargé (${err instanceof Error ? err.message.split('\n')[0] : String(err)}).\naliasqc fonctionne quand même (dictionnaire et règles). Réessayez plus tard : aliasqc modele\n`,
          );
        }
      }
      if (rapport.aFaire) process.stderr.write(`\nEnregistrez le serveur MCP à la main :\n${rapport.aFaire}\n`);
      process.stderr.write('\nRedémarrez Claude Code pour activer aliasqc.\n');
      return rapport.aFaire ? 1 : 0;
    }

    case 'desinstaller': {
      const rapport = desinstaller({ reglages: cheminReglages(values.reglages), mcp: !values['sans-mcp'] });
      process.stderr.write(rapport.lignes.join('\n') + '\n');
      return 0;
    }

    default:
      throw new ErreurUtilisateur(`Commande inconnue : ${commande}\n\n${AIDE}`);
  }
}

main(process.argv.slice(2)).then(
  async (code) => {
    process.exitCode = code;
    const { fermerOcr } = await import('./ocr.ts');
    await fermerOcr(); // sinon le processus d'OCR garde la commande ouverte
  },
  (err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`aliasqc : ${message}\n`);
    process.exitCode = 2;
  },
);
