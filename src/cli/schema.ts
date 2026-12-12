// Validation des arguments d'un outil MCP contre son inputSchema : le sous-ensemble de JSON Schema qu'utilise
// aliasqc (types, entiers, bornes, valeurs permises, obligatoires, aucun paramètre inconnu). Les messages sont
// écrits pour que Claude puisse corriger son appel.

export interface Schema {
  type?: string | readonly string[];
  description?: string;
  properties?: Record<string, Schema>;
  required?: readonly string[];
  additionalProperties?: boolean;
  items?: Schema;
  enum?: readonly (string | number)[];
  minimum?: number;
  maximum?: number;
}

const NOMS_DE_TYPES: Record<string, string> = {
  string: 'du texte',
  number: 'un nombre',
  integer: 'un nombre entier',
  boolean: 'true ou false',
  array: 'une liste',
  object: 'un objet',
};

const estObjet = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function accepte(type: string, v: unknown): boolean {
  switch (type) {
    case 'integer':
      return Number.isInteger(v);
    case 'number':
      return typeof v === 'number' && Number.isFinite(v);
    case 'array':
      return Array.isArray(v);
    case 'object':
      return estObjet(v);
    case 'null':
      return v === null;
    default:
      return typeof v === type;
  }
}

/** « ligne_début » → « ligne_debut » : sans accents ni majuscules, tiret ou espace pour souligné. */
const rapprocher = (cle: string) =>
  cle
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

const sous = (chemin: string, cle: string) => (chemin ? `${chemin}.${cle}` : cle);

/** Erreurs de validation (vide si la valeur est valide). `chemin` : où se trouve la valeur, pour les messages. */
export function valider(schema: Schema, valeur: unknown, chemin = ''): string[] {
  const nom = chemin || 'arguments';
  if (schema.type !== undefined) {
    const types = typeof schema.type === 'string' ? [schema.type] : schema.type;
    if (!types.some((t) => accepte(t, valeur))) {
      return [`« ${nom} » doit être ${types.map((t) => NOMS_DE_TYPES[t] ?? t).join(' ou ')}`];
    }
  }
  const erreurs: string[] = [];
  if (schema.enum && !schema.enum.includes(valeur as string | number)) {
    erreurs.push(`« ${nom} » doit valoir ${schema.enum.map((e) => `« ${e} »`).join(', ')}`);
  }
  if (typeof valeur === 'number') {
    if (schema.minimum !== undefined && valeur < schema.minimum)
      erreurs.push(`« ${nom} » doit être au moins ${schema.minimum}`);
    if (schema.maximum !== undefined && valeur > schema.maximum)
      erreurs.push(`« ${nom} » doit être au plus ${schema.maximum}`);
  }
  if (Array.isArray(valeur) && schema.items) {
    valeur.forEach((v, i) => erreurs.push(...valider(schema.items!, v, `${nom}[${i}]`)));
  }
  if (estObjet(valeur)) {
    const connus = Object.keys(schema.properties ?? {});
    for (const cle of schema.required ?? []) {
      if (valeur[cle] === undefined) erreurs.push(`« ${sous(chemin, cle)} » est obligatoire`);
    }
    for (const [cle, v] of Object.entries(valeur)) {
      const sousSchema = schema.properties?.[cle];
      if (sousSchema) erreurs.push(...valider(sousSchema, v, sous(chemin, cle)));
      else if (schema.additionalProperties === false) {
        const proche = connus.find((c) => rapprocher(c) === rapprocher(cle));
        erreurs.push(
          `paramètre inconnu « ${sous(chemin, cle)} »${proche ? ` (vouliez-vous dire « ${proche} » ?)` : ''}`,
        );
      }
    }
  }
  return erreurs;
}
