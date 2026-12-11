import { plier } from './pli.ts';
import { PRENOMS } from './prenoms.ts';

let ensemble: Set<string> | undefined;

/** Prénoms qui sont aussi des mots courants : comptés seulement avec un nom de famille, une civilité ou une colonne. */
export const AMBIGUS = new Set(
  `AMBRE CHARITY EDEN EMERAUDE HARMONIE HONORE IRIS JADE JASMIN LAURIER LOUVE LYS MARGUERITE MAXIME MELODIE OCEANE
  PASCAL PRIMEVERE SAGE SAPHIR STELLA VIOLETTE`
    .split(/\s+/)
    .filter(Boolean),
);

/** Vrai si le mot (une partie d'un prénom composé suffit) est un prénom connu. */
export function estPrenom(mot: string): boolean {
  ensemble ??= new Set(PRENOMS.split(' '));
  const cle = plier(mot).toUpperCase().replace(/[’]/g, "'");
  if (ensemble.has(cle)) return true;
  return cle.includes('-') && cle.split('-').every((p) => ensemble!.has(p));
}

export const estAmbigu = (mot: string): boolean => AMBIGUS.has(plier(mot).toUpperCase());
