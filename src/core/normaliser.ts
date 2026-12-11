/**
 * Met le texte en forme NFC.
 * Sur Mac, « é » peut arriver décomposé (e + accent) : sans ça, « Lévesque » ne serait pas reconnu.
 * Les positions des entités se rapportent toujours au texte normalisé.
 */
export function normaliser(texte: string): string {
  return texte.normalize('NFC');
}
