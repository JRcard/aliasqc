import { plier } from './noms/pli.ts';

/** Une cellule d'un tableau (Excel extrait ou CSV), avec l'en-tête de sa colonne. */
export interface CelluleTableau {
  debut: number;
  fin: number;
  /** En-tête de la colonne, sans accents, en minuscules. */
  entete: string;
}

interface Plage {
  debut: number;
  fin: number;
}

function decouperLigne(texte: string, debutLigne: number, finLigne: number, sep: string): Plage[] {
  const res: Plage[] = [];
  let debut = debutLigne;
  let guillemets = false;
  for (let i = debutLigne; i <= finLigne; i++) {
    const c = texte[i];
    if (c === '"') guillemets = !guillemets;
    if (i === finLigne || (c === sep && !guillemets)) {
      res.push({ debut, fin: i });
      debut = i + 1;
    }
  }
  return res;
}

/** Réduit une plage à son contenu (sans espaces ni guillemets autour). */
function rogner(texte: string, p: Plage): Plage {
  let { debut, fin } = p;
  while (debut < fin && /[\s"]/.test(texte[debut]!)) debut++;
  while (fin > debut && /[\s"]/.test(texte[fin - 1]!)) fin--;
  return { debut, fin };
}

const cleEntete = (t: string) => plier(t).toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();

/** Une ligne d'en-tête : au moins deux cellules, surtout du texte, peu de chiffres. */
/**
 * « Merci, Gaétan. » finit une phrase ; « # Trans. », « Qté. » ou « Heures rég. » se terminent par une abréviation
 * (dernier mot de quatre lettres au plus, sans virgule dans la cellule) : ce sont des en-têtes.
 */
const finDePhrase = (c: string) => {
  const t = c.trim();
  if (/[?!]$/.test(t)) return true;
  if (!/\.$/.test(t) || t.startsWith('#')) return false;
  const mots = t.slice(0, -1).split(/\s+/);
  return mots.length >= 2 && (t.includes(',') || (mots.at(-1) ?? '').length > 4);
};

function estLigneEntete(cellules: string[]): boolean {
  const pleines = cellules.filter((c) => c.trim() !== '');
  if (pleines.length < 2) return false;
  // Du texte court, sans chiffres en série ni fin de phrase (« Merci, Gaétan. » n'est pas un en-tête).
  const texte = pleines.filter(
    (c) => /\p{L}/u.test(c) && !/\d{3,}/.test(c) && c.trim().length <= 60 && !finDePhrase(c),
  );
  return texte.length === pleines.length;
}

export interface Tableaux {
  /** Cellules de données, avec l'en-tête de leur colonne. */
  cellules: CelluleTableau[];
  /** Lignes d'en-tête : jamais masquées (sauf un identifiant comme un NAS). */
  entetes: Plage[];
}

let dernier: { texte: string; resultat: Tableaux } | undefined;

/**
 * Repère les tableaux (Excel extrait, CSV) : séparateur tabulation, sinon point-virgule, sinon virgule.
 * La première ligne d'un bloc qui ressemble à un en-tête (au moins deux cellules de texte) en est un ;
 * plus loin, une ligne n'est un nouvel en-tête que si elle contient un en-tête connu (« Nom », « Taux »…).
 * Une ligne vide, « ## Feuille » ou « --- page » termine le bloc.
 */
export function analyserTableaux(texte: string): Tableaux {
  if (dernier?.texte === texte) return dernier.resultat;
  const resultat: Tableaux = { cellules: [], entetes: [] };

  // Lignes avec leur séparateur et leurs cellules.
  type Ligne = { debut: number; fin: number; sep: string; plages: Plage[]; valeurs: string[] };
  const lignes: (Ligne | undefined)[] = [];
  for (let debut = 0; debut <= texte.length;) {
    let fin = texte.indexOf('\n', debut);
    if (fin === -1) fin = texte.length;
    const finLigne = texte[fin - 1] === '\r' ? fin - 1 : fin;
    const contenu = texte.slice(debut, finLigne);
    if (contenu.trim() === '' || /^(## Feuille|--- page)/.test(contenu)) lignes.push(undefined);
    else {
      const sep = contenu.includes('\t') ? '\t' : contenu.includes(';') ? ';' : contenu.includes(',') ? ',' : '';
      const plages = sep ? decouperLigne(texte, debut, finLigne, sep) : [{ debut, fin: finLigne }];
      lignes.push({ debut, fin: finLigne, sep, plages, valeurs: plages.map((p) => texte.slice(p.debut, p.fin)) });
    }
    debut = fin + 1;
  }

  /** Un en-tête : la ligne suivante a le même séparateur (et, pour la virgule, le même nombre de cellules). */
  const suiteCoherente = (i: number): boolean => {
    const l = lignes[i]!;
    const s = lignes[i + 1];
    if (!s || s.sep !== l.sep) return false;
    if (l.sep === ',') {
      const connu = l.valeurs.some((v) => estEnteteConnu(cleEntete(v.replace(/^"|"$/g, ''))));
      return (l.plages.length >= 3 || connu) && s.plages.length === l.plages.length;
    }
    return s.plages.length >= 2;
  };

  let entetes: string[] | undefined;
  let sep = '';
  lignes.forEach((l, i) => {
    if (!l) {
      entetes = undefined;
      return;
    }
    if (!l.sep) return;
    const cles = l.valeurs.map((v) => cleEntete(v.replace(/^"|"$/g, '')));
    const ressemble = estLigneEntete(l.valeurs) && suiteCoherente(i);
    if (ressemble && (entetes === undefined || l.sep !== sep || cles.some(estEnteteConnu))) {
      entetes = cles;
      sep = l.sep;
      resultat.entetes.push({ debut: l.debut, fin: l.fin });
    } else if (entetes && l.sep === sep) {
      l.plages.forEach((p, j) => {
        const r = rogner(texte, p);
        if (r.fin > r.debut) resultat.cellules.push({ ...r, entete: entetes![j] ?? '' });
      });
    }
  });
  dernier = { texte, resultat };
  return resultat;
}

/** Compatibilité : les cellules seulement. */
export const cellulesDeTableaux = (texte: string): CelluleTableau[] => analyserTableaux(texte).cellules;

/** La colonne dit qui elle contient : personnes, entreprises, matricules ou adresses. */
export const estColonneDeNoms = (entete: string): boolean =>
  estEntetePersonne(entete) ||
  ENTETE_ORGANISATION.test(entete) ||
  ENTETE_MATRICULE.test(entete) ||
  estEnteteAdresse(entete);

// ── En-têtes reconnus ────────────────────────────────────────────────────────

/** Mots entiers, sans accents ni majuscules : « (a|b|c) » pour une expression régulière. */
const alternatives = (mots: readonly string[]) => mots.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');

/** En-têtes dont chaque cellule est une personne. */
// prettier-ignore
const ROLES_PERSONNE = [
  'employe', "nom de l'employe", 'nom employe', 'travailleurs', 'employe(e)', 'employee', 'employes',
  'salarie', 'salariee', 'beneficiaire', 'patient', 'patiente', 'signataire', 'responsable', 'contact',
  'representant', 'representante', 'conjoint', 'conjointe', 'personne', 'titulaire', 'destinataire',
  'expediteur', 'travailleur', 'travailleuse', 'superviseur', 'superviseure', 'gestionnaire',
];
const ROLE_PERSONNE = new RegExp(`^(${alternatives(ROLES_PERSONNE)})$`);
const PAS_UNE_PERSONNE =
  /entreprise|compagnie|client|fournisseur|societe|organisme|employeur|projet|fichier|produit|ville|rue|article|poste|departement|service|banque|feuille|chantier|usine|equipe|code|numero|\bno\b|#/;

/** « Nom », « Prénom », « Nom de l'employé », « Employé », « Signataire »… mais pas « Nom de l'entreprise ». */
export function estEntetePersonne(cle: string): boolean {
  if (ROLE_PERSONNE.test(cle)) return true;
  return /^(nom|noms|prenom|prenoms)\b/.test(cle) && !PAS_UNE_PERSONNE.test(cle);
}

export const ENTETE_ORGANISATION =
  /^(client|cliente|clients|fournisseur|fournisseurs|entreprise|compagnie|employeur|sous-traitant|organisme|nom de l'entreprise|nom de la compagnie|nom du client|raison sociale|societe)$/;

export const ENTETE_MATRICULE =
  /^(matricule|code (d'|de l')?employe|code emp\.?|n[o°]\.? (d'|de l')?employe|n[o°]\.? emp\.?|# ?employe|# ?emp\.?|numero (d'|de l')?employe|id (d'|de l')?employe|employee (id|no|number|code))$/;

export const ENTETE_TELEPHONE = /(tel|telephone|cell|cellulaire|mobile|phone|fax|telecopieur)/;

/** Colonne d'identifiants : un numéro qui y figure n'est ni un téléphone ni une carte. */
export const ENTETE_IDENTIFIANT =
  /^(#|n[o°]\.?|num\.?|numero|id|identifiant|ref\.?|reference)( |$)|^(# ?)?(fact|facture|trans|transaction|commande|bon|piece|lot|serie|contrat|dossier|projet)\b/;

/**
 * Libellé technique juste avant un nombre (texte sans accents, en minuscules) : ce nombre est un numéro de
 * facture, une cédule, une épaisseur… jamais un NAS ni un matricule. « Cédule/ Classe/ Épaisseur : 40 ».
 */
// prettier-ignore
const LIBELLES_TECHNIQUES = [
  'fact', 'facture', 'invoice', 'cedule', 'schedule', 'sch', 'classe', 'class', 'epaisseur', 'thickness',
  'commande', 'order', 'piece', 'part', 'modele', 'model', 'serie', 'serial', 'lot', 'item', 'article', 'sku',
  'upc', 'bon', 'ref', 'reference', 'diametre', 'longueur', 'grandeur', 'format',
];
export const LIBELLE_TECHNIQUE = new RegExp(
  `(?:^|[^\\p{L}])(?:# ?fact|${alternatives(LIBELLES_TECHNIQUES)})\\.?[^\\p{L}\\p{N}]{0,12}$`,
  'u',
);

/** « Adresse », « Adresse civique », « Domicile », « No civique »… mais pas « Adresse courriel ». */
export function estEnteteAdresse(cle: string): boolean {
  if (/^(domicile|rue|no civique|n[o°]\.? civique|numero civique|civique|app\.?|appartement|residence)$/.test(cle))
    return true;
  return /^adresse/.test(cle) && !/courriel|electronique|email|e-mail|web|ip|url|internet/.test(cle);
}

export const estEnteteConnu = (cle: string): boolean =>
  estEnteteAdresse(cle) ||
  estEntetePersonne(cle) ||
  ENTETE_ORGANISATION.test(cle) ||
  ENTETE_MATRICULE.test(cle) ||
  ENTETE_TELEPHONE.test(cle) ||
  ENTETE_IDENTIFIANT.test(cle);
