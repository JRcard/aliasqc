import { MUNICIPALITES } from './municipalites.ts';
import { plier } from './pli.ts';

/**
 * Mots qui ne sont jamais, à eux seuls, un nom de personne ou d'entreprise. Trois groupes :
 * - MOTS : petits mots, en-têtes de colonnes, termes de paie, de dépenses et d'affaires ;
 * - METIERS : métiers de la construction et de l'industrie, en français et en anglais ;
 * - LIEUX : les 1 330 municipalités, MRC et régions du Québec (données ouvertes), plus quelques autres.
 * Comparaison sans accents ni majuscules. Les utilisateurs en ajoutent dans ~/.aliasqc/jamais.txt.
 */
const MOTS = `
le la les de du des et ou est un une au aux en a l d par pour sur sous avec sans chez vers entre selon dans
bonjour bonsoir merci salut cordialement salutations objet re madame monsieur mesdames messieurs
date dates total totaux sous-total soustotal somme solde montant montants brut net taux heures heure hres hrs hr
quantite qte qty unite unites prix cout couts tarif tarifs frais facture factures fact transaction trans commande
numero no num code codes id identifiant reference ref description details detail note notes remarque remarques
po bc rc ts td tm sommaire resume conciliation requisition requisitions rapport annexe page pages feuille
periode semaine semaines mois annee jour jours soir nuit quart quarts horaire debut fin
paie paye salaire salaires prime primes vacances ferie feries maladie conge conges temps regulier reguliere
supplementaire supplementaires overtime banque deduction deductions retenue retenues cotisation cotisations
impot impots rrq rqap ae cnesst csst ccq tps tvq tvh syndical syndicale syndique syndiquee syndiques
usine usines groupe groupes transport transports location locations construction constructions entreprise
entreprises compagnie compagnies societe services service division departement succursale bureau siege
region regions secteur secteurs chantier chantiers projet projets sous-projet equipe equipes atelier ateliers
entrepot garage magasin client clients cliente clientes fournisseur fournisseurs employe employes employee
employees salarie salaries personnel equipement equipements machinerie materiel materiaux camion camions
remorque roulotte roulottes outillage outils outil achat achats depense depenses fourniture fournitures
essence carburant diesel repas hebergement deplacement deplacements distance kilometrage km kms
inc ltee ltd enr senc corp cie coop limitee
nord sud est ouest centre haut bas grand grande petit petite
lundi mardi mercredi jeudi vendredi samedi dimanche janvier fevrier mars avril mai juin juillet aout
septembre octobre novembre decembre
total hours hour rate rates week day night shift straight double time travel allowance diem bonus holiday
vacation pay gross amount qty item items cost costs labour labor material materials equipment rental
sst hse sse qhse ehs qa qc cq
`;

const METIERS = `
journalier journaliere operateur operatrice mecanicien mecanicienne soudeur soudeuse chauffeur chauffeuse
camionneur electricien electricienne menuisier charpentier charpentier-menuisier contremaitre contremaitresse
superviseur superviseure directeur directrice gerant gerante adjoint adjointe commis technicien technicienne
ingenieur ingenieure manoeuvre manoeuvres apprenti apprentie compagnon compagne president presidente
vice-president comptable secretaire reception receptionniste surintendant surintendante estimateur estimatrice
arpenteur arpenteuse briqueteur briqueteur-macon macon calorifugeur carreleur chaudronnier chaudronniers
cimentier cimentier-applicateur couvreur ferblantier frigoriste grutier grutiere monteur monteuse
monteur-assembleur assembleur acier structure peintre platrier poseur serrurier tuyauteur tuyauteurs
foreur boutefeu ferrailleur echafaudeur greeur conducteur conductrice inspecteur inspectrice coordonnateur
coordonnatrice magasinier magasiniere preventionniste secouriste cuisinier gardien concierge
boilermaker boilermakers foreman foremen forewoman superintendent super welder welders millwright millwrights
pipefitter pipefitters steamfitter steamfitters ironworker ironworkers rodman rigger riggers electrician
electricians carpenter carpenters labourer labourers laborer laborers operator operators crane craneman
mechanic mechanics insulator insulators scaffolder scaffolders sheetmetal tinsmith painter painters plumber
plumbers bricklayer mason roofer roofers apprentice apprentices journeyman journeymen helper helpers fitter
fitters fabricator machinist driver drivers teamster supervisor supervisors manager managers engineer engineers
technician technicians inspector surveyor estimator coordinator safety officer clerk timekeeper warehouse
attendant cook cleaner janitor watchman guard medic nurse senior junior lead chief head assistant deputy
general agent agente agents prepose preposee preposes commissionnaire gardien gardienne surveillant surveillante
pompier secouriste infirmier infirmiere operateur-grutier conducteur-operateur instrumentation instrumentiste
sprinkler sprinklerfitter firefitter linesman lineman insulation instrument tech techs engineer-in-training
`;

const AUTRES_LIEUX = `quebec qc canada ontario on nouveau-brunswick nb usa`;
/** Villes voisines hors Québec, fréquentes sur les chantiers (noms de plusieurs mots séparés par « | »). */
const LIEUX_VOISINS = `ottawa|gatineau|cornwall|hawkesbury|timmins|sudbury|north bay|kirkland lake|cochrane|kapuskasing|hearst|
new liskeard|temiskaming shores|haileybury|iroquois falls|sault-sainte-marie|sault ste. marie|thunder bay|toronto|kingston|
moncton|edmundston|bathurst|campbellton|fredericton|saint john|grand falls|grand-sault|labrador city|wabush|goose bay|
happy valley-goose bay|churchill falls|halifax|sydney`;

const separer = (t: string) => t.split(/\s+/).filter(Boolean);

/** Villes et régions : jamais un nom à elles seules ; une adresse s'arrête avant elles. */
export const VILLES: ReadonlySet<string> = new Set([
  ...MUNICIPALITES.split('|'),
  ...separer(AUTRES_LIEUX),
  ...LIEUX_VOISINS.split('|')
    .map((l) => l.trim())
    .filter(Boolean),
]);
const COURANTS = new Set([...separer(MOTS), ...separer(METIERS)]);

export const cleJamais = (mot: string): string => plier(mot).toLowerCase().replace(/[’]/g, "'").trim();

function dans(expression: string, ensembles: (ReadonlySet<string> | undefined)[]): boolean {
  const a = (cle: string) => ensembles.some((e) => e?.has(cle));
  const entiere = cleJamais(expression).replace(/\s+/g, ' ');
  if (a(entiere)) return true; // « Kingsey Falls », « Mécanicien de chantier »
  const mots = expression.split(/[\s,\/]+/).filter(Boolean);
  return mots.length > 0 && mots.every((m) => a(cleJamais(m)));
}

/** Tous les mots sont courants, des métiers ou des lieux : ce n'est pas un nom. */
export function estJamais(expression: string, extra?: ReadonlySet<string>): boolean {
  return dans(expression, [COURANTS, VILLES, extra]);
}

/** Version pour une détection sûre (civilité, colonne) : un lieu peut être un nom de famille (« M. Alma »). */
export function estJamaisCourant(expression: string, extra?: ReadonlySet<string>): boolean {
  return dans(expression, [COURANTS, extra]);
}

export const estLieu = (mot: string): boolean => VILLES.has(cleJamais(mot));

// ── Ressemblance (texte d'OCR) ───────────────────────────────────────────────

/** Distance d'édition bornée : vrai si a et b diffèrent d'au plus `max` lettres (insertion, retrait, remplacement). */
export function proches(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let precedente = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const courante = [i];
    let minimum = i;
    for (let j = 1; j <= b.length; j++) {
      courante[j] = Math.min(
        precedente[j]! + 1,
        courante[j - 1]! + 1,
        precedente[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      minimum = Math.min(minimum, courante[j]!);
    }
    if (minimum > max) return false;
    precedente = courante;
  }
  return precedente[b.length]! <= max;
}

let parLongueur: Map<number, string[]> | undefined;
/** Le vocabulaire ne change pas : une réponse calculée une fois reste vraie (mémoire bornée). */
const dejaVus = new Map<string, boolean>();

/**
 * Un mot courant ou un métier, même mal lu par l'OCR : « Pipefiter », « Forman » ou « Securite » ressemblent,
 * à une lettre près, à un mot de la liste (deux lettres pour les mots longs).
 */
export function ressembleAuVocabulaire(mot: string): boolean {
  const c = cleJamais(mot);
  if (COURANTS.has(c)) return true;
  if (c.length < 6) return false;
  const connu = dejaVus.get(c);
  if (connu !== undefined) return connu;
  const reponse = ressembleSansMemoire(c);
  if (dejaVus.size >= 50_000) dejaVus.clear();
  dejaVus.set(c, reponse);
  return reponse;
}

function ressembleSansMemoire(c: string): boolean {
  if (!parLongueur) {
    parLongueur = new Map();
    for (const m of COURANTS) if (m.length >= 5) parLongueur.set(m.length, [...(parLongueur.get(m.length) ?? []), m]);
  }
  const max = c.length >= 10 ? 2 : 1;
  for (let l = c.length - max; l <= c.length + max; l++) {
    if ((parLongueur.get(l) ?? []).some((m) => proches(c, m, max))) return true;
  }
  return false;
}
