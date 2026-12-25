// claw-mem v5.0.0 — Global Type Definitions

/** Memory types supported by storage strategies */
export type MemoryType = "episodic" | "semantic" | "procedural" | "session_snapshot" | "fact" | "preference" | "session_recap" | "error_pattern_card" | string;

// ============================================================================
// Error Pattern Card Types (v7.6.0, ADR-003/004)
// ============================================================================

/**
 * Dominant component attribution for an error pattern card (ADR-004).
 * Semantics mapped from Recuris E/W/rho/C (arXiv 2608.24876 v1) onto the
 * claw-mem operation surface — the layer the fix must touch:
 *   skill-defect        (E): card/resolution content wrong or missing → fix card content
 *   state-defect        (W): runtime state not recorded/updated → fix state records
 *   invocation-timing   (rho): card exists but recall timing/condition misfires → fix recall rules
 *   transition-judgment (C): completion/verification predicate wrong → fix verification standard
 * One card carries ONE dominant category; multi-cause failures explain the rest
 * in the narrative and enumerate the main fix target.
 * Alignment note: claw-rsi's card contract (T3) is not finalized — claw-mem is
 * the source of truth; the stub alignment test locks both sides against drift.
 */
export type RootCauseCategory =
  | "skill-defect"
  | "state-defect"
  | "invocation-timing"
  | "transition-judgment"
  | (string & {}); // tolerant future extension, same convention as MemoryType

export function isRootCauseCategory(v: unknown): v is RootCauseCategory {
  return (
    typeof v === "string" &&
    (v === "skill-defect" ||
      v === "state-defect" ||
      v === "invocation-timing" ||
      v === "transition-judgment")
  );
}

/** Trigger/symptom signature: when the card should be recalled, and how the error looks. */
export interface ErrorSignature {
  trigger: string; // 触发条件(何时该想起这张卡)
  symptom: string; // 表象(错误的可观察特征)
}

/**
 * v7.11 additive (SIM, arXiv 2611.18856): one predicted → fixed/missed attempt.
 * Host write-back only — callers cannot supply attempts (forgery guard, the
 * memory-layer mirror of the acceptance-discipline §5).
 */
export interface CardAttempt {
  /** Triggering run id. */
  runId: string;
  /** Issues the card predicted it would resolve before adoption. */
  predictedIssueIds: string[];
  /** Post-hoc backfill: issues actually fixed. */
  fixedIds: string[];
  /** Post-hoc backfill: predicted issues that were missed. */
  missedIds: string[];
  /** Honest backfill flag. false attempts never enter effectiveness stats. */
  backfilled: boolean;
  /** ISO-8601 event time (ADR-007 semantics). */
  observedAt: string;
}

/** Card effectiveness evidence (ADR-005). System-writable only; never caller-set. */
export interface CardEffectiveness {
  hitCount: number;
  avoidedCount: number;
  lastHitAt?: string; // ISO-8601
  inactive: boolean; // demotion flag — never deleted
  inactivatedAt?: string; // ISO-8601
  /** v7.8.0 additive lifecycle stats (host writeback, contract §3; system-written, never caller-set). */
  lifecycle?: {
    stableRuns?: number; // 纵向稳定性：注入后未再触发同类问题的连续 run 数
    backwardRetention?: number; // 向后保留：跨版本仍被召回的证据计数
    pathAttribution?: string; // 路径归因：该卡被采纳的最近 run 标识（宿主供给透传）
  };
  /**
   * v7.11 additive: predicted → fixed/missed attempt ledger. Host-written only
   * (recordCardAttempt / backfillCardAttempt); caller-supplied attempts are
   * rejected. Absent = legacy card (zero migration). Non-backfilled attempts
   * are excluded from getCardAttemptStats.
   */
  attempts?: CardAttempt[];
}

export const DEFAULT_CARD_EFFECTIVENESS: CardEffectiveness = {
  hitCount: 0,
  avoidedCount: 0,
  inactive: false,
};

/** v7.8.0 card discriminator — absent = "error-pattern" (v7.6.0 cards, zero migration). */
export type CardType = "error-pattern" | "success-strategy";

/** v7.8.0 success-side subtypes (procedural / strategic / tool-usage). */
export type SuccessStrategySubtype = "procedural" | "strategic" | "tool-usage";

/** v7.8.0 success-side payload — required iff cardType = "success-strategy" (V1' 双向校验). */
export interface SuccessStrategyPayload {
  subtype: SuccessStrategySubtype;
  /** 触发场景——复用 ErrorSignature.trigger 槽（errorSignature 语义按 cardType 切换）。 */
  applicableWhen: string;
  /** 策略步骤（程序性）或决策要点（策略性/工具）；≥1 条。 */
  steps: string[];
}

/** Structured error pattern card (full schema, ADR-003; v7.8.0 additive: cardType/successStrategy). */
export interface ErrorPatternCard {
  cardId: string; // stable id = version-chain primary key (semantic slug `epc:...`)
  errorSignature: ErrorSignature;
  rootCauseCategory: RootCauseCategory;
  resolution: string; // correct-resolution essentials (human readable)
  verification?: string; // optional associated verification command/assertion
  effectiveness: CardEffectiveness;
  provenance: { source: string; author?: string };
  createdAt: string; // ISO-8601
  updatedAt?: string; // ISO-8601
  /** v7.8.0 卡判别：缺省 "error-pattern"（v7.6.0 卡零迁移）；成功卡显式 "success-strategy"。 */
  cardType?: CardType;
  /** cardType = "success-strategy" 时必填（写入校验 V1'）。 */
  successStrategy?: SuccessStrategyPayload;
}

/** Write input for storeErrorPatternCard (effectiveness/createdAt are server-side). */
export interface ErrorPatternCardInput {
  cardId?: string; // semantic slug; system-generated (`epc:...`) when omitted
  errorSignature: ErrorSignature;
  rootCauseCategory: RootCauseCategory;
  resolution: string;
  verification?: string;
  provenance: { source: string; author?: string };
  /** v7.8.0 additive（M1：与 ErrorPatternCard 同步，V1' 覆盖 Input 侧双向校验）。 */
  cardType?: CardType;
  successStrategy?: SuccessStrategyPayload;
  /** v8.0.1 additive (B2): optional effective-time start (same ISO-8601 format as MemoryRecord.eventTime). */
  eventTime?: string;
}

// ============================================================================
// Evidence pointers + event time (v7.10.0, ADR-007)
// ============================================================================

/**
 * Span-level evidence pointer tying a record assertion back to its raw source
 * (transcript id preferred, or daily-note/file path). All fields are additive:
 * records without evidence keep the pre-v7.10 behavior byte-for-byte.
 *
 * `span` is a stable substring of the record text (preferred over offsets,
 * which are fragile after edits). `offset` is an optional aid for locating the
 * span. `eventTime` keeps the source precision (YYYY / YYYY-MM /
 * YYYY-MM-DD).
 */
export interface MemoryEvidence {
  span: string;
  offset?: number;
  eventTime?: string;
  sourceRefs: string[];
}

/**
 * rc.1 (V8 plan 1.4): one subject–predicate–object unit carried by a record.
 * Persisted as base64(JSON({"v":1,"facts":[...]})) under `_clawmem_facts`;
 * the optional `evidence` index points into the record's `evidence[]` (Q2:
 * optional, but a dangling index never reaches storage).
 */
export interface MemoryFact {
  subject: string;
  predicate: string;
  object: string;
  valid_from?: string;
  valid_to?: string;
  /** Index into the record's evidence[] (ADR-007). Optional (Q2). */
  evidence?: number;
}

/** Memory record as stored in all backends. */
export interface MemoryRecord {
  id: string;
  text: string;
  memory_type: MemoryType;
  created_at: string; // ISO-8601
  updated_at?: string;
  metadata: Record<string, unknown>;
  tags: string[];
  /** v7.10.0 (ADR-007): optional span-level evidence pointers. Absent = legacy record. */
  evidence?: MemoryEvidence[];
  /**
   * rc.1 (V8 plan 1.4): decoded facts (read-side field, mirrors `evidence?`).
   * Absent = record carries no facts.
   */
  facts?: MemoryFact[];
  /**
   * v7.10.0 (ADR-007): when the event happened (≠ created_at, when it was
   * recorded). Original precision preserved; absent = fall back to created_at.
   */
  eventTime?: string;
  /** v8.0.0-beta.2 (bi-temporal): effective-time window start.
   *  Default derivation = eventTime ?? created_at. Partial-precision eventTime
   *  (YYYY / YYYY-MM) is treated as the PERIOD START for as-of comparisons
   *  (Vision V-3: "2026-05" is valid from May 1st for the lower bound). */
  valid_from?: string;
  /** v8.0.0-beta.2 (bi-temporal): effective-time window end.
   *  Absent = still valid. Set when a correction supersedes this version. */
  valid_to?: string;
  /** v8.0.0-beta.2 (bi-temporal): when this version was recorded. Legacy (v7)
   *  data backfills to created_at; new writes == created_at.
   *  Authoritative transaction-time stamp for as-of queries. `updated_at`
   *  keeps its loose "last in-place rewrite" meaning (semantic.update /
   *  updateRecord) and is NEVER trusted by the two-axis queries (Vision V-4b).
   *  `created_at` is per record VERSION — a correction lands as a new record
   *  with its own created_at; the logical entity's first-recorded time is the
   *  earliest VersionChain version (Vision V-4a). */
  recorded_at?: string;
  /** v8.0.0-beta.2 (bi-temporal): when this version was superseded.
   *  Absent = never superseded. */
  superseded_at?: string;
}

/** Episodic memory dict (read from Markdown file). */
export interface EpisodicEntry {
  timestamp: string;
  content: string;
  tags: string[];
  session_id?: string;
  id?: string;
  metadata: Record<string, string>;
  type: "episodic";
  source: string;
}

/** Semantic memory dict (read from Markdown file). */
export interface SemanticEntry {
  id?: string;
  timestamp: string;
  content: string;
  tags: string[];
  metadata: Record<string, string>;
  type: "semantic";
  source: string;
}

/** Procedural memory dict (read from Markdown file). */
export interface ProceduralEntry {
  id?: string;
  timestamp: string;
  content: string;
  tags: string[];
  metadata: Record<string, string>;
  type: "procedural";
  source: string;
}

/** Ground truth session record. */
export interface GroundTruthSessionRecord {
  record_id: string;
  session_id: string;
  messages: Array<{ role: string; content: string }>;
  timestamp: number;
  metadata: Record<string, unknown>;
}

/** N-gram index structure. */
export interface NGramIndex {
  version: string;
  ngram_index: Record<string, string[]>;
  bm25: BM25Params;
  timestamp: number;
}

/** BM25 index parameters. */
export interface BM25Params {
  doc_freq: number;
  doc_count: number;
  avg_doc_len: number;
}

/** Raw memory entry for indexing. */
export interface MemoryEntry {
  id: string;
  content: string;
}

// ============================================================================
// Entity-Relation Index Types (v6.30.0)
// ============================================================================

/** Entity types for extraction */
export type EntityType = "person" | "project" | "tool" | "concept" | "file" | "event" | "other";

/** Extracted entity from text */
export interface Entity {
  name: string;
  type: EntityType;
  position: number;    // character offset in text
  confidence: number;  // 0-1
}

/** Extraction rule configuration */
export interface ExtractionRule {
  pattern: RegExp;
  type: EntityType;
  confidence: number;
  nameTransform?: (match: string) => string;
}

/** Entity record stored in index */
export interface EntityRecord {
  name: string;
  type: EntityType;
  memoryIds: string[];       // All memory IDs containing this entity
  firstSeen: number;         // First occurrence timestamp
  lastSeen: number;          // Most recent occurrence timestamp
  occurrenceCount: number;   // Total occurrence count
}

/** Co-occurrence entry */
export interface CoocEntry {
  entityA: string;
  entityB: string;
  count: number;             // Co-occurrence count
  lastCooc: number;          // Last co-occurrence timestamp
}

/** Entity search result */
export interface EntitySearchResult {
  entity: EntityRecord;
  related: string[];         // Co-occurring entity names (sorted by count desc)
}

/** Resolution result */
export interface ResolutionResult {
  canonical: string;        // Normalized name
  alternatives: string[];   // Known aliases
  isNew: boolean;           // Is this a new entity?
}

/** Entity index configuration */
export interface EntityConfig {
  /** Enable entity indexing (default: true) */
  enabled: boolean;
  /** Maximum entities per memory (default: 50) */
  maxEntitiesPerMemory: number;
  /** Custom extraction rules */
  customRules?: ExtractionRule[];
  /** Custom stopwords */
  customStopwords?: string[];
  /** Custom alias mappings */
  customAliases?: Record<string, string[]>;
}

/** Default entity configuration */
export const DEFAULT_ENTITY_CONFIG: EntityConfig = {
  enabled: true,
  maxEntitiesPerMemory: 50,
};
