import { parRegex } from './outils.ts';

const LOCAL = '[\\p{L}\\p{N}._%+\\-]+';
const DOMAINE = '[\\p{L}\\p{N}\\-]+(?:\\.[\\p{L}\\p{N}\\-]+)*\\.\\p{L}{2,}';

export const courriel = parRegex({
  type: 'COURRIEL',
  regex: new RegExp(`(?<![\\p{L}\\p{N}._%+\\-])${LOCAL}@${DOMAINE}(?![\\p{L}\\p{N}\\-])`, 'gu'),
  canonique: (v) => v.toLowerCase(),
});
