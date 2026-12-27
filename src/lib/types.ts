export type VerificationStatus = "exact" | "fuzzy" | "unverified";

export interface CitationRef {
  key: string;
  number: string;
  rawText: string;
  title: string;
  authors?: string;
  year?: number;
  venue?: string;
  citationCount?: number;
  abstract?: string;
  url?: string;
  arxivId?: string;
  source: "paper" | "openalex" | "semantic-scholar" | "crossref" | "arxiv";
}

export interface PaperParagraph {
  id: string;
  text: string;
  html?: string;
  citations: string[];
  isEquation?: boolean;
}

export interface PaperSection {
  id: string;
  number: string;
  title: string;
  level: number;
  isRelatedWork?: boolean;
  paragraphs: PaperParagraph[];
}

export interface PaperFigure {
  id: string;
  label: string;
  caption: string;
  imageUrl?: string;
  imageUrls?: string[];
  tableHtml?: string;
  sectionId?: string;
  kind: "figure" | "table";
}

export interface AcronymEntry {
  term: string;
  expansion: string;
  sectionId: string;
  paragraphId: string;
}

export interface GroundedClaim {
  text: string;
  quote: string;
  sectionId?: string;
  paragraphId?: string;
  sectionLabel?: string;
  verified: VerificationStatus;
}

export interface RelatedWorkEntry {
  refKey: string;
  refLabel: string;
  methodSummary: string;
  limitationCited: string;
  priority: "core" | "skim" | "skip";
  quote: string;
  sectionId?: string;
  paragraphId?: string;
  sectionLabel?: string;
  verified: VerificationStatus;
}

export interface RelatedWorkGroup {
  groupName: string;
  summary: string;
  entries: RelatedWorkEntry[];
}

export interface LineageNode {
  stage: number;
  label: string;
  refKey?: string;
  note: string;
  quote?: string;
  sectionId?: string;
  paragraphId?: string;
  verified?: VerificationStatus;
}

export interface GroundedMatrixField {
  value: string;
  quote?: string;
  sectionId?: string;
  paragraphId?: string;
  verified?: VerificationStatus;
}

export interface SuggestedComparison {
  id: string;
  kind: "cross-citation" | "shared-benchmark" | "baseline-focus" | "ai-clash";
  title: string;
  summary: string;
  source: "deterministic" | "ai";
  paperAId: string;
  paperBId?: string;
  targetRefKey?: string;
  sectionId?: string;
  paragraphId?: string;
  mentionParagraphIds?: string[];
  quote?: string;
  verified?: VerificationStatus;
}

export interface PaperAIAnalysis {
  model: string;
  analyzedAt: string;
  triage: {
    problem: GroundedClaim;
    coreIdea: GroundedClaim;
    keyResults: GroundedClaim;
    limitations: GroundedClaim;
    computeCost: GroundedClaim;
  };
  relatedWorkGroups: RelatedWorkGroup[];
  lineage: LineageNode[];
  matrixFields: {
    backbone: GroundedMatrixField;
    trainableParams: GroundedMatrixField;
    datasets: GroundedMatrixField;
    handlesWeather: GroundedMatrixField;
    handlesOpenWorld: GroundedMatrixField;
    batchSize: GroundedMatrixField;
    mainFailureMode: GroundedMatrixField;
  };
  suggestedComparisons: SuggestedComparison[];
}

export interface PaperAnnotation {
  id: string;
  kind: "question" | "comment";
  text: string;
  sectionId?: string;
  sectionLabel: string;
  paragraphId?: string;
  excerpt?: string;
  resolved?: boolean;
  createdAt: string;
}

export interface SectionDigest {
  sectionId: string;
  skim: string;
  summaryBullets: string[];
  keyTakeaway: string;
}

export interface SymbolEntry {
  symbol: string;
  meaning: string;
}

export interface PaperReadingDigest {
  model: string;
  generatedAt: string;
  abstractSkim: string;
  abstractSummary: string[];
  abstractKeepSentences?: number[];
  foldedParagraphs?: Record<string, string>;
  keepSentences?: Record<string, number[]>;
  sections: Record<string, SectionDigest>;
  symbols: SymbolEntry[];
}

export interface PaperUserNotes {
  takeaway: string;
  tags: string[];
  readPass: 0 | 1 | 2 | 3;
  matrixOverrides: Record<string, string>;
  annotations?: PaperAnnotation[];
  highlightedParagraphIds?: string[];
}

export interface PaperRecord {
  id: string;
  topicId: string;
  arxivId?: string;
  title: string;
  authors: string[];
  year: number;
  venue?: string;
  abstract: string;
  pdfUrl?: string;
  htmlUrl?: string;
  sourceType: "arxiv-html" | "ar5iv" | "pdf-meta";
  createdAt: string;
  sections: PaperSection[];
  figures: PaperFigure[];
  references: Record<string, CitationRef>;
  acronyms: AcronymEntry[];
  benchmarksDetected: string[];
  aiAnalysis?: PaperAIAnalysis;
  readingDigest?: PaperReadingDigest;
  userNotes: PaperUserNotes;
}

export interface TopicBoard {
  id: string;
  name: string;
  description: string;
  isPublic: boolean;
  shareToken: string;
  createdAt: string;
}

export interface PinItem {
  id: string;
  topicId: string;
  paperId: string;
  paperTitle: string;
  sourceKey?: string;
  kind: "excerpt" | "figure" | "table" | "equation" | "note";
  title: string;
  content: string;
  imageUrl?: string;
  imageUrls?: string[];
  tableHtml?: string;
  sectionId?: string;
  paragraphId?: string;
  sectionLabel?: string;
  color: "sand" | "sage" | "slate" | "amber";
  createdAt: string;
  order: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  zoom?: number;
  zIndex?: number;
}

export interface UserHighlight {
  id: string;
  paperId: string;
  sectionId: string;
  paragraphId: string;
  quote: string;
  note?: string;
  createdAt: string;
}

export interface MatrixColumnDef {
  id: string;
  label: string;
  hint?: string;
}

export interface MatrixTable {
  id: string;
  topicId: string;
  name: string;
  description?: string;
  columns: MatrixColumnDef[];
  /** Optional filter of paperIds assigned to this category; empty/undefined shows all topic papers */
  paperIds?: string[];
  aiCells: Record<string, Record<string, GroundedMatrixField>>;
  manualCells: Record<string, Record<string, string>>;
  createdAt: string;
}

export interface CompareBasketItem {
  key: string;
  paperId: string;
  paperTitle: string;
  kind: "figure" | "table" | "excerpt" | "equation" | "note";
  title: string;
  content: string;
  imageUrl?: string;
  tableHtml?: string;
  sectionId?: string;
  paragraphId?: string;
  sectionLabel?: string;
}

export interface AIHistorySourceRef {
  paperId: string;
  paperTitle: string;
  kind: "figure" | "table" | "excerpt" | "equation" | "note";
  title: string;
  sectionId?: string;
  paragraphId?: string;
  sectionLabel?: string;
}

export interface AIHistoryEntry {
  id: string;
  topicId: string;
  kind: "compare" | "explain";
  question: string;
  lensLabel?: string;
  modelUsed: string;
  answer: string;
  items: AIHistorySourceRef[];
  starred?: boolean;
  createdAt: string;
}

export interface ReadingListItem {
  id: string;
  topicId: string;
  title: string;
  authors?: string;
  year?: number;
  venue?: string;
  citationCount?: number;
  arxivId?: string;
  url?: string;
  sourceNote?: string;
  note?: string;
  status: "to-read" | "done";
  createdAt: string;
}

export interface AppDatabase {
  topics: TopicBoard[];
  papers: PaperRecord[];
  pins: PinItem[];
  highlights: UserHighlight[];
  matrixTables: MatrixTable[];
  aiHistory: AIHistoryEntry[];
  readingList: ReadingListItem[];
}

export interface AppSettings {
  hasServerKey: boolean;
  hasSavedUserKey: boolean;
  keyHint?: string;
  preferredModel: string;
  storageMode: "local" | "supabase";
}
