// « aliasqc copie » : des copies masquées d'un dossier de documents, à garder dans un dépôt de développement.
// Excel et CSV gardent leur format (seules les cellules sensibles changent) ; PDF et Word deviennent du Markdown.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { Coffre, normaliser, pose } from '../core/index.ts';
import type { Controle, Entite } from '../core/index.ts';
import { estAutorise, noterRapport } from './verrou.ts';
import { analyser } from './analyse.ts';
import { DOCUMENTS, estBinaire, extraireDocument } from './extraire.ts';
import { lettreColonne } from './lecture.ts';
import { appliquerSubstituts, substitut } from './substituts.ts';
import { Annulation, etape, type Suivi } from './suivi.ts';

const EXCEL = new Set(['.xlsx', '.xlsm', '.xltx', '.xltm']);

export interface OptionsCopie {
  /** Dossier de sortie (créé au besoin ; jamais le dossier source). */
  vers: string;
  /** Coffre en mémoire (tests, bibliothèque). Ignoré si `avecCoffre` est donné. */
  coffre?: Coffre;
  /**
   * Accès au coffre partagé : chaque attribution de jetons passe par là (relecture sous verrou,
   * enregistrement aussitôt). Voir modifierCoffre.
   */
  avecCoffre?: <T>(travail: (coffre: Coffre) => T) => T;
  substituts: boolean;
  modele: boolean;
  /** Avancement fichier par fichier, et annulation (entre deux fichiers ou deux pages d'OCR). */
  suivi?: Suivi;
  jamais: readonly string[];
}

export interface RapportFichier {
  /** Chemin d'origine (relatif) : peut contenir un nom, ne jamais le montrer à une IA. */
  source: string;
  /** Chemin masqué (relatif), même pour un fichier ignoré ou refusé : c'est lui qu'on affiche. */
  nom: string;
  cible?: string;
  statut: 'copie' | 'ignore' | 'refuse';
  parType: Record<string, number>;
  notes: string[];
}

interface Masquage {
  source: string;
  masque: string;
  entites: Entite[];
  /** Jeton posé pour chaque entité (même ordre). */
  jetons: string[];
  avertissement?: string;
  controle?: Controle;
}

/** Liste les fichiers d'un dossier (sans .git ni dossiers cachés, ni le dossier de sortie). */
function lister(racine: string, exclure: string): string[] {
  const res: string[] = [];
  const parcourir = (dossier: string) => {
    for (const nom of readdirSync(dossier).sort()) {
      if (nom.startsWith('.')) continue;
      const chemin = join(dossier, nom);
      if (resolve(chemin) === exclure) continue;
      if (statSync(chemin).isDirectory()) parcourir(chemin);
      else res.push(chemin);
    }
  };
  parcourir(racine);
  return res;
}

/** Texte d'un nœud XML : « & », « < », « > », et le retour chariot (sinon le lecteur XML le normalise). */
const echapperTexte = (t: string) =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;');
/** Valeur d'attribut : en plus, guillemets et sauts de ligne (un saut de ligne écrit tel quel deviendrait une espace). */
const echapperAttribut = (t: string) =>
  echapperTexte(t).replace(/"/g, '&quot;').replace(/\n/g, '&#10;').replace(/\t/g, '&#9;');
const ENTITES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
/** Décode un texte XML en une seule passe : entités nommées et références numériques (« &#10; », « &#x41; »). */
export const lireXml = (t: string): string =>
  t.replace(
    /&(?:#(\d{1,7})|#x([0-9a-fA-F]{1,6})|(lt|gt|quot|apos|amp));/g,
    (tout, dec?: string, hex?: string, nom?: string) => {
      if (nom) return ENTITES[nom]!;
      const code = dec !== undefined ? Number(dec) : parseInt(hex!, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : tout;
    },
  );
const echapperRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Une expression qui trouve d'un coup toutes les valeurs données, en mots entiers. */
function motif(valeurs: Iterable<string>, drapeaux = 'gu'): RegExp | undefined {
  const liste = [...new Set(valeurs)]
    .filter((v) => v.length >= 3 && /\p{L}|\d{3}/u.test(v))
    .sort((a, b) => b.length - a.length);
  if (liste.length === 0) return undefined;
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${liste.map(echapperRe).join('|')})(?![\\p{L}\\p{N}])`, drapeaux);
}

/** Valeur d'origine → remplacement (jeton ou substitut), pour chaque entité masquée. */
function remplacements(v: Masquage, coffre: Coffre, substituts: boolean): Map<string, string> {
  const res = new Map<string, string>();
  const parJeton = new Map(coffre.entrees().map((x) => [x.jeton, x]));
  v.entites.forEach((e, i) => {
    const jeton = v.jetons[i]!; // le jeton déjà posé dans le texte (lié ou non), jamais un nouveau
    const entree = parJeton.get(jeton);
    res.set(e.valeur, substituts && entree ? substitut(entree) : jeton);
  });
  return res;
}

/**
 * Remplace les valeurs sensibles dans les textes et les attributs d'une partie XML. Un texte ou un attribut
 * sans valeur à remplacer est laissé octet pour octet tel quel (références « &#10; » comprises).
 */
export function nettoyerXml(xml: string, re: RegExp | undefined, table: Map<string, string>): string {
  if (!re) return xml;
  const remplacer = (brut: string, echapper: (t: string) => string) => {
    const texte = lireXml(brut);
    if (texte.search(re) === -1) return brut;
    return echapper(texte.replace(re, (m) => table.get(m) ?? m));
  };
  return xml
    .replace(/>([^<]+)</g, (_, t: string) => `>${remplacer(t, echapperTexte)}<`)
    .replace(/="([^"]*)"/g, (_, t: string) => `="${remplacer(t, echapperAttribut)}"`);
}

/**
 * Excel : on modifie le fichier de l'intérieur. Cellules sensibles → texte masqué (style gardé) ;
 * textes partagés devenus inutiles → vidés ; commentaires, caches de tableaux croisés, noms de feuilles →
 * mêmes remplacements ; auteur du fichier → effacé. Puis un filet de sécurité cherche chaque valeur
 * remplacée dans toutes les parties : s'il en reste une, la copie est refusée.
 */
async function copierExcel(
  chemin: string,
  o: OptionsCopie,
  masquer: (t: string) => Promise<Masquage>,
  sousCoffre: <T>(travail: (coffre: Coffre) => T) => T,
): Promise<{ octets: Uint8Array; v: Masquage }> {
  const doc = await extraireDocument(chemin, o.suivi);
  const v = await masquer(doc.texte);
  const src = v.source.split('\n');
  const msk = v.masque.split('\n');
  if (src.length !== msk.length) throw new Error('alignement des lignes impossible');

  // Cellules à remplacer, par feuille (dans l'ordre du classeur).
  const parFeuille: Map<string, string>[] = [];
  src.forEach((ligne, i) => {
    if (/^## Feuille : /.test(ligne)) {
      parFeuille.push(new Map());
      return;
    }
    const r = doc.rangees?.[i];
    if (r === undefined || parFeuille.length === 0) return;
    const a = ligne.split('\t');
    const b = msk[i]!.split('\t');
    if (a.length !== b.length) throw new Error(`ligne ${r} : un remplacement traverse deux cellules`);
    a.forEach((x, j) => {
      if (x !== b[j]) parFeuille.at(-1)!.set(`${lettreColonne(j)}${r}`, b[j]!);
    });
  });

  const table = sousCoffre((coffre) => remplacements(v, coffre, o.substituts));
  const re = motif(table.keys());
  const parties = unzipSync(new Uint8Array(readFileSync(chemin)));
  const texte = (nom: string) => (parties[nom] ? strFromU8(parties[nom]!) : undefined);
  const ecrire = (nom: string, contenu: string) => (parties[nom] = strToU8(contenu));

  // Feuilles du classeur, dans l'ordre, et leur fichier XML.
  const classeur = texte('xl/workbook.xml') ?? '';
  const liens = texte('xl/_rels/workbook.xml.rels') ?? '';
  const cibles = new Map(
    [...liens.matchAll(/<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"/g)].map((m) => [m[1]!, m[2]!]),
  );
  const feuilles = [...classeur.matchAll(/<sheet\b[^>]*\br:id="([^"]+)"/g)].map((m) => {
    const cible = cibles.get(m[1]!) ?? '';
    return cible.startsWith('/') ? cible.slice(1) : `xl/${cible}`;
  });

  feuilles.forEach((nom, k) => {
    const cellules = parFeuille[k];
    const xml = texte(nom);
    if (!xml || !cellules || cellules.size === 0) return;
    if (/<c\b(?![^>]*\br=)/.test(xml)) throw new Error(`feuille ${k + 1} : cellules sans adresse, copie impossible`);
    ecrire(
      nom,
      xml.replace(
        /<c\b([^>]*?)\br="([A-Z]+\d+)"([^>]*?)(\/>|>[\s\S]*?<\/c>)/g,
        (tout, avant: string, ref: string, apres: string) => {
          const valeur = cellules.get(ref);
          if (valeur === undefined) return tout;
          const attributs = `${avant} r="${ref}"${apres}`
            .replace(/\s+t="[^"]*"/, '')
            .replace(/\s+/g, ' ')
            .trimEnd();
          return `<c${attributs} t="inlineStr"><is><t xml:space="preserve">${echapperTexte(valeur)}</t></is></c>`;
        },
      ),
    );
  });

  // Textes partagés qui ne servent plus à aucune cellule : vidés (ils contenaient les vraies valeurs).
  const partages = texte('xl/sharedStrings.xml');
  if (partages) {
    const utilises = new Set<number>();
    for (const nom of feuilles) {
      for (const m of (texte(nom) ?? '').matchAll(/<c\b[^>]*\bt="s"[^>]*>[\s\S]*?<v>(\d+)<\/v>/g))
        utilises.add(Number(m[1]));
    }
    let i = 0;
    ecrire(
      'xl/sharedStrings.xml',
      partages.replace(/<si>[\s\S]*?<\/si>|<si\/>/g, (si) => (utilises.has(i++) ? si : '<si><t></t></si>')),
    );
  }

  // Auteur et dernier enregistrement : effacés.
  const proprietes = texte('docProps/core.xml');
  if (proprietes)
    ecrire('docProps/core.xml', proprietes.replace(/(<dc:creator>|<cp:lastModifiedBy>)[^<]*(<\/)/g, '$1$2'));

  // Toutes les autres parties XML (commentaires, caches, noms de feuilles…) : mêmes remplacements.
  for (const nom of Object.keys(parties)) {
    if (/\.(xml|rels|vml)$/i.test(nom)) ecrire(nom, nettoyerXml(texte(nom)!, re, table));
  }

  // Filet de sécurité : une valeur remplacée qui traînerait encore quelque part (sauf là où aliasqc l'a laissée visible).
  const visibles = new Set<string>();
  if (re) for (const m of v.masque.matchAll(new RegExp(re.source, 'gu'))) visibles.add(m[0]);
  const filet = motif(
    [...table.keys()].filter((x) => !visibles.has(x)),
    'u',
  );
  if (filet) {
    const fautives = Object.keys(parties).filter(
      (nom) => /\.(xml|rels|vml|txt)$/i.test(nom) && filet.test(lireXml(texte(nom)!)),
    );
    if (fautives.length > 0)
      throw new Error(`des valeurs remplacées restent dans ${fautives.join(', ')} : copie refusée`);
  }
  return { octets: zipSync(parties as Record<string, Uint8Array>), v };
}

/** Compte les remplacements par type. */
const compter = (entites: Entite[]) =>
  entites.reduce<Record<string, number>>((acc, e) => ((acc[e.type] = (acc[e.type] ?? 0) + 1), acc), {});

/** Masque un fichier ou un dossier entier vers `o.vers`. */
export async function copier(source: string, o: OptionsCopie): Promise<RapportFichier[]> {
  const racine = resolve(source);
  const vers = resolve(o.vers);
  const estDossier = statSync(racine).isDirectory();
  const base = estDossier ? racine : dirname(racine);
  if (vers === base || (estDossier && racine.startsWith(vers + sep)) || vers === racine) {
    throw new Error(
      'le dossier de sortie doit être différent du dossier source (les originaux ne sont jamais modifiés)',
    );
  }
  const fichiers = estDossier ? lister(racine, vers) : [racine];

  const memoire = o.coffre ?? new Coffre();
  const sousCoffre = <T>(travail: (coffre: Coffre) => T): T =>
    o.avecCoffre ? o.avecCoffre(travail) : travail(memoire);

  const masquer = async (texte: string): Promise<Masquage> => {
    const a = await analyser(texte, o.modele, o.suivi); // le modèle tourne hors verrou
    const { r, masque } = sousCoffre((coffre) => {
      const r = pose(a.source, { coffre, supplementaires: a.supplementaires, jamais: o.jamais });
      return { r, masque: o.substituts ? appliquerSubstituts(r.texte, coffre) : r.texte };
    });
    return {
      source: a.source,
      masque,
      entites: r.entites,
      jetons: r.jetons,
      ...(a.avertissement ? { avertissement: a.avertissement } : {}),
      ...(r.controle ? { controle: r.controle } : {}),
    };
  };
  /** Un nom de fichier peut contenir un nom : « Paie Julie Tremblay.xlsx ». Dossiers compris. */
  const nomMasque = (chemin: string) =>
    relative(base, chemin)
      .split(sep)
      .map((morceau) => {
        const ext = extname(morceau);
        return sousCoffre((coffre) => {
          const r = pose(normaliser(morceau.slice(0, morceau.length - ext.length)), { coffre, jamais: o.jamais }).texte;
          return (o.substituts ? appliquerSubstituts(r, coffre) : r) + ext;
        });
      })
      .join(sep);

  const rapports: RapportFichier[] = [];
  for (const [k, chemin] of fichiers.entries()) {
    const ext = extname(chemin).toLowerCase();
    const rapport: RapportFichier = {
      source: relative(base, chemin) || basename(chemin),
      nom: nomMasque(chemin),
      statut: 'copie',
      parType: {},
      notes: [],
    };
    await etape(o.suivi, `Copie de « ${rapport.nom} »`, k + 1, fichiers.length); // nom masqué seulement
    rapports.push(rapport);
    try {
      let sortie: Uint8Array | string;
      let cible = nomMasque(chemin);
      let v: Masquage;
      if (EXCEL.has(ext)) {
        ({ octets: sortie, v } = await copierExcel(chemin, o, masquer, sousCoffre));
      } else if (DOCUMENTS.has(ext)) {
        const doc = await extraireDocument(chemin, o.suivi);
        v = await masquer(doc.texte);
        if (doc.pagesOcr.length > 0) rapport.notes.push(`pages lues par OCR : ${doc.pagesOcr.join(', ')}`);
        cible += '.md';
        sortie = `<!-- Copie masquée par aliasqc ; les jetons comme [PERSONNE_1] remplacent les renseignements personnels. -->\n\n${v.masque}\n`;
      } else if (!estBinaire(readFileSync(chemin))) {
        v = await masquer((await extraireDocument(chemin)).texte);
        sortie = v.masque;
      } else {
        rapport.statut = 'ignore';
        rapport.notes.push('format non pris en charge (image, binaire) : non copié');
        continue;
      }
      if (v.controle) noterRapport(chemin, v.controle, v.source.length);
      if (v.controle?.verdict === 'insuffisant' && !estAutorise(chemin)) {
        rapport.statut = 'refuse';
        rapport.notes.push(
          `masquage insuffisant (${v.controle.motif}) : non copié ; l'utilisateur seul peut passer outre, dans un terminal (aliasqc autoriser)`,
        );
        continue;
      }
      if (v.avertissement) rapport.notes.push(v.avertissement);
      rapport.parType = compter(v.entites);
      rapport.cible = cible;
      const destination = join(vers, cible);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, sortie);
    } catch (err) {
      if (err instanceof Annulation || o.suivi?.signal?.aborted) throw err; // annulé : on arrête tout, rien n'est refusé
      rapport.statut = 'refuse';
      rapport.notes.push(err instanceof Error ? err.message.split('\n')[0]! : String(err));
    }
  }
  return rapports;
}
