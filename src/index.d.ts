export type Fournisseur = "gemini" | "mistral" | "claude";
export type Mode = "AUTO" | "GEMINI" | "CLAUDE";
export type CodeErreur = "non_configure" | "annule" | "quota" | "cle" | "credit" | "surcharge" | "reponse_invalide" | "panne" | "reseau" | "autre";

export interface Image { type: string; donnees: string }
export interface Tour { role: "user" | "assistant"; texte: string; images?: Image[]; brut?: unknown }
export interface Demande {
  consignes?: string;
  tours: Tour[];
  format?: "texte" | "json";
  flux?: (morceau: string) => void;
  surReprise?: () => void;
  annulation?: AbortSignal;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  maxJetons?: number;
  temperature?: number;
  essaisSurcharge?: number;
}
export interface Passe { fournisseur: Fournisseur; code: CodeErreur; message: string }
export interface Reponse<T = unknown> {
  texte: string;
  donnees?: T;
  fournisseur: Fournisseur;
  refuse: boolean;
  tronque: boolean;
  passes: Passe[];
  /** À remettre tel quel dans le tour « assistant » suivant (`Tour.brut`). */
  brut?: unknown;
}
export interface OptionsRouteur {
  cles: { gemini?: string | (() => string); mistral?: string | (() => string); claude?: string | (() => string) };
  mode?: Mode | string | (() => Mode | string | Promise<Mode | string>);
  modeles?: { gemini?: string; mistral?: string; claude?: string };
  charger?: { gemini?: () => Promise<unknown>; mistral?: () => Promise<unknown>; claude?: () => Promise<unknown> };
  navigateur?: boolean;
  repliServeur?: boolean;
  /** false : aucun fournisseur payant (voir PAYANTS) n'est jamais appelé, quel que soit le mode. Défaut : true. */
  payant?: boolean | (() => boolean);
  /** Après un quota épuisé (429), ne plus solliciter ce fournisseur avant l'heure de reprise. Défaut : true. */
  memoireQuota?: boolean;
  journal?: (message: string) => void;
  fournisseurs?: Partial<Record<Fournisseur, (req: Demande, ctx: { surTexte: (d: string) => void; annulation?: AbortSignal }) => Promise<{ refuse?: boolean; tronque?: boolean; brut?: unknown }>>>;
}
export interface Routeur {
  demander<T = unknown>(req: Demande): Promise<Reponse<T>>;
  disponibles(): Promise<Fournisseur[]>;
  statut(): Record<Fournisseur, boolean>;
}
export declare function creerRouteurIA(options: OptionsRouteur): Routeur;
export declare const MODES: Readonly<Record<Mode, { libelle: string; aide: string; fournisseurs: Fournisseur[] }>>;
export declare const MODELES: Readonly<Record<Fournisseur, string>>;
export declare const PAYANTS: readonly Fournisseur[];
export declare const LIBELLES: Record<Fournisseur, string>;
export declare function estMode(m: unknown): m is Mode;
export declare class ErreurIA extends Error {
  code: CodeErreur;
  statut: number | null;
  details: Passe[];
  cause?: unknown;
  /** Quota épuisé : heure (ms depuis 1970) à partir de laquelle le fournisseur devrait répondre de nouveau, sinon null. */
  reprise: number | null;
}
export declare class NonConfigure extends Error { fournisseur: Fournisseur }
export declare function codeDe(e: unknown): CodeErreur;
export declare function decrireErreur(fournisseur: Fournisseur, e: unknown): string;
export declare function estIndisponible(e: unknown): boolean;
export declare function estSurcharge(e: unknown): boolean;
export declare function journalErreur(e: unknown): string;
export declare function analyserJson(texte: string): unknown;
