// Error Pattern Card Strategy (v7.6.0, ADR-003)

import type { StorageStrategy, StrategyContext, StoreResult, RetrieveOptions, StrategyStats } from "../strategy-registry.js";
import type { MemoryRecord } from "../../types.js";
import type { ErrorPatternCard, ErrorSignature, CardEffectiveness, CardType, SuccessStrategyPayload } from "../../types.js";
import { RECORDED_AT_META_KEY, VALID_FROM_META_KEY } from "../bi-temporal.js";

/** Fixed tags on every card entry (findByCardId anchor, category filter) */
export const ERROR_PATTERN_TAG = "error_pattern_card";
export const CARD_SCHEMA_VERSION = "1";

// ── structured <-> storage-face metadata (ADR-003 §2) ───────────────────────
// MEMORY.md HTML comments hold flat string values; nested structures are
// JSON-stringified per key (retention precedent). Values containing "; " would
// break the comment splitter — same accepted limitation as retention.
export function encodeCardMetadata(
  card: Pick<ErrorPatternCard, "errorSignature" | "rootCauseCategory" | "verification" | "provenance" | "effectiveness"> &
    { cardId: string; cardType?: CardType; successStrategy?: SuccessStrategyPayload },
): Record<string, string> {
  const meta: Record<string, string> = {
    card_id: card.cardId,
    card_schema_version: CARD_SCHEMA_VERSION,
    error_signature: JSON.stringify(card.errorSignature),
    root_cause_category: card.rootCauseCategory,
    provenance: JSON.stringify(card.provenance),
    effectiveness: JSON.stringify(card.effectiveness),
  };
  if (card.verification) meta.verification = card.verification;
  // v7.8.0 additive — keys written ONLY for success cards so v7.6/v7.7 error-card
  // metadata stays byte-identical (absent card_type = "error-pattern").
  if (card.cardType === "success-strategy") meta.card_type = card.cardType;
  if (card.successStrategy) meta.success_strategy = JSON.stringify(card.successStrategy);
  return meta;
}

function decodeMeta<T>(raw: unknown): T | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

/** Decode a stored entry into a structured card; null when schema is invalid. */
export function decodeErrorPatternCard(
  entry: { id?: string; timestamp: string; content: string; tags: string[]; metadata: Record<string, string> },
): ErrorPatternCard | null {
  const meta = entry.metadata;
  const cardId = meta["card_id"];
  const category = meta["root_cause_category"];
  const signature = decodeMeta<ErrorSignature>(meta["error_signature"]);
  const provenance = decodeMeta<{ source: string; author?: string }>(meta["provenance"]);
  if (!cardId || !category || !signature || !provenance) return null;
  const effectiveness = decodeMeta<CardEffectiveness>(meta["effectiveness"]) ?? {
    hitCount: 0,
    avoidedCount: 0,
    inactive: false,
  };
  const card: ErrorPatternCard = {
    cardId,
    errorSignature: signature,
    rootCauseCategory: category,
    resolution: entry.content,
    verification: meta["verification"],
    effectiveness,
    provenance,
    createdAt: entry.timestamp,
    updatedAt: meta["updated_at"],
  };
  // v7.8.0 additive decode (tolerant): absent = "error-pattern", field omitted so
  // v7.6/v7.7 cards round-trip unchanged.
  const cardType = meta["card_type"];
  if (cardType === "success-strategy" || cardType === "error-pattern") card.cardType = cardType;
  const successStrategy = decodeMeta<SuccessStrategyPayload>(meta["success_strategy"]);
  if (successStrategy) card.successStrategy = successStrategy;
  return card;
}

/**
 * Error pattern card strategy — overwrite-with-version-chain on the semantic
 * surface, mirroring the preference pattern but with its own chain directory
 * (`memory/error-pattern-cards/{cardId}.json`) so card history never shares a
 * chain with preferences. Same cardId rewrite = edit (archive old, store new).
 */
export class ErrorPatternCardStrategy implements StorageStrategy {
  readonly name = "error-pattern-card";
  readonly memoryTypes = ["error_pattern_card"];

  store(record: MemoryRecord, context: StrategyContext): StoreResult {
    const cardId = record.metadata?.card_id as string | undefined;
    if (!cardId) {
      throw new Error("[ErrorPatternCardStrategy] missing metadata.card_id — route through storeErrorPatternCard");
    }
    const chain = context.errorPatternVersionChain;
    if (!chain) {
      throw new Error("[ErrorPatternCardStrategy] missing errorPatternVersionChain in strategy context");
    }

    const existing = this.findByCardId(cardId, context);
    const storageMeta = record.metadata as Record<string, string>;
    // v8.0.0-beta.2 (bi-temporal): card records bypass the generic store()
    // stamping path, so the strategy stamps both axes itself. v8.0.1 B2:
    // honor an explicit eventTime (valid_from = eventTime ?? wall-clock);
    // an edit without eventTime takes effect now, a creation without one
    // starts at the card's createdAt.
    const eventTime = typeof record.eventTime === "string" && record.eventTime
      ? record.eventTime
      : undefined;
    const recordedAt = new Date().toISOString();
    const validFrom = eventTime ?? (existing ? recordedAt : (record.recorded_at ?? record.created_at));
    const stampedMeta: Record<string, string> = {
      ...storageMeta,
      ...(eventTime ? { _clawmem_event_time: eventTime } : {}),
      [RECORDED_AT_META_KEY]: recordedAt,
      [VALID_FROM_META_KEY]: validFrom,
    };

    if (existing) {
      // Card hit-chain integrity (locked by error-pattern-effectiveness.test):
      // the edit archives the PREVIOUS value (archive-old semantics), so a
      // hit's completion lands on the chain at the next commit. The bi-temporal
      // layer adapts to this shape in memory_manager (see _archivedVersionsFor).
      // retainHistory=false skips the archive (space over history).
      if (context.retainHistory !== false) {
        const archivedVersion = chain.archive(cardId, existing);
        // v8.0.0-beta.2 (bi-temporal): seal the archived (superseded) version —
        // it stops being valid when the edited value starts (valid_to), and
        // the seal itself happens now (superseded_at).
        chain.sealVersion(cardId, archivedVersion, {
          valid_to: validFrom,
          superseded_at: recordedAt,
        });
      }
      const updated = context.semantic.updateRecord(existing.id!, {
        content: record.text,
        tags: record.tags,
        metadata: stampedMeta,
      });
      if (!updated) {
        throw new Error(`[ErrorPatternCardStrategy] semantic update failed for card ${cardId}`);
      }
      return {
        id: existing.id!,
        strategy: this.name,
        version: chain.getLatestVersion(cardId),
        previousId: existing.id!,
      };
    }

    // New card
    context.semantic.store({
      content: record.text,
      tags: record.tags,
      metadata: stampedMeta,
    });
    const version = chain.archive(cardId, { ...record, metadata: stampedMeta });
    return { id: record.id, strategy: this.name, version };
  }

  retrieve(query: string, options?: RetrieveOptions, context?: StrategyContext): MemoryRecord[] {
    if (!context) return [];
    const all = context.semantic.getAll();
    return all
      .filter((e) => e.tags?.includes(ERROR_PATTERN_TAG))
      .filter((e) => !query || e.content.toLowerCase().includes(query.toLowerCase()))
      .slice(0, options?.limit ?? 10)
      .map((e) => ({
        id: e.id || "",
        text: e.content,
        memory_type: "error_pattern_card",
        created_at: e.timestamp,
        metadata: e.metadata,
        tags: e.tags,
      }));
  }

  getStats(context: StrategyContext): StrategyStats {
    const all = context.semantic.getAll();
    return {
      name: this.name,
      memoryCount: all.filter((e) => e.tags?.includes(ERROR_PATTERN_TAG)).length,
    };
  }

  private findByCardId(cardId: string, context: StrategyContext): MemoryRecord | null {
    const results = context.semantic.searchByTag(`card:${cardId}`);
    if (results.length === 0) return null;
    const r = results[0];
    return {
      id: r.id || "",
      text: r.content,
      memory_type: "error_pattern_card",
      created_at: r.timestamp,
      metadata: r.metadata,
      tags: r.tags,
    };
  }
}
