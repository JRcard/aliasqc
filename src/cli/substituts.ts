// Option --substituts de « aliasqc copie » : des valeurs fictives de même format à la place des jetons,
// pour qu'un analyseur ou une interface en développement reçoive des données qui ont l'air vraies.
// Toujours les mêmes pour un même jeton ; choisies pour être reconnaissables comme fictives.
import type { Coffre, EntreeCoffre } from '../core/index.ts';

const PRENOMS = [
  'Alix',
  'Basile',
  'Céleste',
  'Dorian',
  'Élodie',
  'Félix',
  'Gaëlle',
  'Hugo',
  'Inès',
  'Jules',
  'Katia',
  'Léon',
  'Maëlle',
  'Noé',
  'Océane',
  'Paulin',
];
const NOMS = ['Exemple', 'Fictif', 'Modèle', 'Témoin', 'Essai', 'Prototype', 'Échantillon', 'Spécimen'];
const LETTRES = 'XQZ';

/** Remplace les chiffres d'une valeur par ceux de `chiffres`, en gardant espaces, tirets et parenthèses. */
function memesChiffres(original: string, chiffres: string): string {
  let k = 0;
  return original.replace(/\d/g, () => chiffres[k++] ?? '0');
}

function luhnComplete(debut: string): string {
  for (let c = 0; c <= 9; c++) {
    const n = debut + c;
    let somme = 0;
    for (let i = 0; i < n.length; i++) {
      let d = Number(n[n.length - 1 - i]);
      if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
      somme += d;
    }
    if (somme % 10 === 0) return n;
  }
  return debut + '0';
}

const pad = (n: number, l: number) => String(n).padStart(l, '0').slice(-l);

/** Nom fictif de la personne n : « Basile Exemple ». */
const nomFictif = (n: number) =>
  `${PRENOMS[n % PRENOMS.length]} ${NOMS[Math.floor(n / PRENOMS.length) % NOMS.length]}${n >= PRENOMS.length * NOMS.length ? ` ${n}` : ''}`;

export function substitut(e: EntreeCoffre): string {
  const n = Number(/_(\d+)\]$/.exec(e.jeton)?.[1] ?? 0);
  const v = e.valeur;
  const casse = (t: string) => (v === v.toUpperCase() ? t.toUpperCase() : t);
  switch (e.type) {
    case 'PERSONNE': {
      if (e.role) {
        // Jeton lié : la même partie du nom fictif de la personne (« Exemple » pour le nom de « Basile Exemple »).
        const [prenom = '', ...nom] = nomFictif(n).split(' ');
        return casse(e.role === 'PRENOM' ? prenom : nom.join(' '));
      }
      return casse(nomFictif(n));
    }
    case 'ORGANISATION':
      return `Entreprise Fictive ${n}${/inc\.?$/i.test(v) ? ' inc.' : ''}`;
    case 'ADRESSE':
      return `${100 + n} rue de l'Exemple`;
    case 'NAS':
      return memesChiffres(v, luhnComplete('0' + pad(n, 7))); // commence par 0 : jamais attribué
    case 'CARTE_CREDIT': {
      const longueur = v.replace(/\D/g, '').length;
      return memesChiffres(v, luhnComplete('4' + pad(n, longueur - 2)));
    }
    case 'TELEPHONE': {
      const chiffres = v.replace(/\D/g, '');
      const base = chiffres.length >= 11 && chiffres.startsWith('1') ? '1' : '';
      const indicatif = chiffres.slice(base.length, base.length + 3) || '418';
      return memesChiffres(v, base + indicatif + '55501' + pad(n, 2) + chiffres.slice(base.length + 10)); // 555-01xx : réservés à la fiction
    }
    case 'CODE_POSTAL':
      return v.includes(' ') ? `H0H 0H${n % 10}` : `H0H0H${n % 10}`;
    case 'RAMQ':
      return memesChiffres(v.replace(/^[A-Za-z]{4}/, 'FICT'), '800101' + pad(n, 2));
    case 'COURRIEL':
      return `personne${n}@exemple.com`;
    case 'MATRICULE': {
      let k = 0;
      const chiffres = pad(n, (v.match(/\d/g) ?? []).length || 3);
      let d = 0;
      return v.replace(/\p{L}/gu, () => LETTRES[k++ % LETTRES.length]!).replace(/\d/g, () => chiffres[d++] ?? '0');
    }
    default:
      return e.jeton;
  }
}

/** Remplace chaque jeton connu du coffre par son substitut. */
export function appliquerSubstituts(texte: string, coffre: Coffre): string {
  const parJeton = new Map(coffre.entrees().map((e) => [e.jeton, e]));
  return texte.replace(/\[[A-Z][A-Z0-9_]*_\d+\]/g, (j) => {
    const e = parJeton.get(j);
    return e ? substitut(e) : j;
  });
}
