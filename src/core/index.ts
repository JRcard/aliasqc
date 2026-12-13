export type { Detecteur, Entite, TypeEntite } from './types.ts';
export type { CoffreJSON, EntreeCoffre } from './coffre.ts';
export type { OptionsPose, ResultatPose } from './pose.ts';

export { Coffre } from './coffre.ts';
export { detecter } from './detecter.ts';
export type { Connu, OptionsDetection } from './detecter.ts';
export { canoniqueNom, plier } from './noms/pli.ts';
export { canoniqueOrganisation } from './noms/organisations.ts';
export { canoniqueAdresse } from './adresses.ts';
export { analyserTableaux, estColonneDeNoms } from './tableaux.ts';
export { leve } from './leve.ts';
export { normaliser } from './normaliser.ts';
export { pose } from './pose.ts';
export * as detecteurs from './detecteurs/index.ts';
export { controler, decrireRapport, SEUILS } from './controle.ts';
export type { Controle, LigneRapport, Raison, Signal, Verdict } from './controle.ts';
