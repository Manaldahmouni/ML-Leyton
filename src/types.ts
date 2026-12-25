export type SourceName = 'arxiv' | 'openalex' | 'semantic_scholar' | 'import';

export type AnnotationNote = 0 | 1 | 2;

export const TEAM_MEMBERS = ['Manal', 'Safae', 'Mohamed', 'Adil', 'Mouad'] as const;
export type TeamMember = (typeof TEAM_MEMBERS)[number];

export interface Verrou {
  id: string;
  texte_fr: string;
  requete_en: string;
  mots_cles: string[];
}

export interface ProjectJson {
  titre: string;
  domaine: string;
  objectif: string;
  verrous: Verrou[];
}

/**
 * Exact 8-field exchange schema for publications.jsonl (Safae -> Mohamed, Adil)
 */
export interface PublicationExchange {
  id: string;
  titre: string;
  resume: string;
  auteurs: string[];
  annee: number | null;
  doi: string;
  url: string;
  date_consultation: string;
}

export interface Publication extends PublicationExchange {
  source: SourceName;
  revue: string;
  type: string;
  requete: string;
  verrou_suggere: string;
  hors_sujet_query: boolean;
}

/**
 * Exact 4-column exchange schema for annotations.csv (Tous -> Mohamed)
 */
export interface AnnotationRow {
  row_id: string;
  verrou_id: string;
  publication_id: string;
  note: AnnotationNote | null;
  annotateur: TeamMember | string;
  is_double: boolean;
  pair_group_id?: string;
  commentaire?: string;
}

export interface CollectLog {
  source: string;
  verrou_id: string;
  query: string;
  fetched: number;
  error?: string;
  timestamp?: string;
}

export interface DeduplicationStats {
  raw_total: number;
  dropped_empty_abstract: number;
  dropped_doi_duplicate: number;
  dropped_title_duplicate: number;
  kept_total: number;
  timestamp: string;
}

export interface NearDuplicatePair {
  id_a: string;
  id_b: string;
  titre_a: string;
  titre_b: string;
  similarity: number;
}

export interface DisagreementItem {
  pair_group_id: string;
  verrou_id: string;
  publication_id: string;
  annotateur_a: string;
  note_a: AnnotationNote;
  annotateur_b: string;
  note_b: AnnotationNote;
  ecart: number;
}

export interface KappaResult {
  n_pairs: number;
  n_agreed: number;
  po: number;
  pe: number;
  kappa: number;
  kappa_linear: number;
  kappa_quadratic: number;
  confusion: number[][]; // 3x3 for notes 0, 1, 2
  disagreements: DisagreementItem[];
  passes_threshold: boolean; // >= 0.60
  label_interpretation: string;
}

export type SplitName = 'train' | 'val' | 'test';

export interface SplitSummary {
  seed: number;
  stratified: boolean;
  ratios: {train: number; val: number; test: number};
  publication_to_split: Record<string, SplitName>;
  counts_by_split: {
    train: {publications: number; rows: number; notes: Record<0 | 1 | 2, number>};
    val: {publications: number; rows: number; notes: Record<0 | 1 | 2, number>};
    test: {publications: number; rows: number; notes: Record<0 | 1 | 2, number>};
  };
  per_verrou: Array<{
    verrou_id: string;
    train: number;
    val: number;
    test: number;
  }>;
  leakage: {
    overlapping_publication_ids: string[];
    overlapping_dois: string[];
    overlapping_titles: string[];
    near_duplicate_cross_split: Array<{
      id_a: string;
      split_a: SplitName;
      id_b: string;
      split_b: SplitName;
      similarity: number;
    }>;
    is_clean: boolean;
  };
}

export interface QualityCheckItem {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
  count?: number;
}

export type ActiveTab =
  | 'collecte'
  | 'annotations'
  | 'qualite'
  | 'split'
  | 'scripts';
