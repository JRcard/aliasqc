/**
 * Retire les accents en gardant exactement la même longueur (positions inchangées).
 * « Lévesque » → « Levesque ». Le texte doit être en NFC.
 */
export function plier(texte: string): string {
  let sortie = '';
  for (const c of texte) {
    const d = c.normalize('NFD');
    sortie += d.length > c.length ? d.slice(0, c.length) : c;
  }
  return sortie;
}

/** Forme canonique d'un nom : sans accents, minuscules, espaces et traits d'union unifiés. */
export function canoniqueNom(nom: string): string {
  return plier(nom)
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[\s\-–]+/g, ' ')
    .trim();
}
