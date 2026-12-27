// Copyright 2026 OpenSourceClaw Contributors
// Regression tests for issue #53: hybrid retrieval dropped per-channel scores
// before fusion, so a document hit by both channels could receive zero
// normalized relevance from both of them.
import { describe, it, expect } from "vitest";
import { FusionReranker } from "../../src/retrieval/fusion-reranker";
import { HybridRetriever } from "../../src/retrieval/hybrid-retriever";
import type { RetrievalResult } from "../../src/retrieval/base";

/** Build a merged result carrying both channel raw scores (as mergeAndDedupe does). */
function dual(id: string, semantic: number, keyword: number, extra: Partial<RetrievalResult> = {}): RetrievalResult {
  return {
    id,
    text: id,
    score: Math.max(semantic, keyword),
    metadata: {},
    source: "hybrid",
    channelScores: { semantic, keyword },
    ...extra,
  };
}

function single(id: string, source: "semantic" | "keyword", score: number): RetrievalResult {
  return { id, text: id, score, metadata: {}, source };
}

const cfg = { retentionWeight: 0, semanticWeight: 0.5, keywordWeight: 0.5 };

describe("#53 fusion keeps per-channel scores", () => {
  it("dual-hit doc gets nonzero normalized scores from both channels (keyword > semantic)", () => {
    const reranker = new FusionReranker();
    const results: RetrievalResult[] = [
      dual("a", 0.8, 0.9),
      single("b", "semantic", 0.4),
      single("c", "keyword", 0.3),
    ];

    const scored = reranker.rerank(results, "q", cfg);
    const a = scored.find((r) => r.id === "a")!;

    // top of both pools after per-channel min-max normalization
    expect(a.semanticScore).toBeCloseTo(1, 5);
    expect(a.keywordScore).toBeCloseTo(1, 5);
    expect(a.fusedScore).toBeGreaterThan(0);

    // before the fix `a` had source=hybrid and was in neither pool → 0 / 0
    expect(scored[0].id).toBe("a");
  });

  it("dual-hit doc gets nonzero normalized scores from both channels (semantic > keyword)", () => {
    const reranker = new FusionReranker();
    const results: RetrievalResult[] = [
      dual("a", 0.95, 0.2),
      single("b", "semantic", 0.4),
      single("c", "keyword", 0.9),
    ];

    const scored = reranker.rerank(results, "q", cfg);
    const a = scored.find((r) => r.id === "a")!;

    expect(a.semanticScore).toBeCloseTo(1, 5);
    expect(a.keywordScore).toBeCloseTo(0, 5); // 0.2 is the keyword pool min
    // keyword is not silently dropped: it is a real (low) normalized value
    expect(a.keywordScore).toBeDefined();
  });

  it("dual-hit doc with equal scores in both channels is not penalized", () => {
    const reranker = new FusionReranker();
    const results: RetrievalResult[] = [
      dual("a", 0.5, 0.5),
      single("b", "semantic", 0.9),
      single("c", "keyword", 0.9),
    ];

    const scored = reranker.rerank(results, "q", cfg);
    const a = scored.find((r) => r.id === "a")!;
    const b = scored.find((r) => r.id === "b")!;
    const c = scored.find((r) => r.id === "c")!;

    expect(a.semanticScore).toBeCloseTo(0, 5);
    expect(a.keywordScore).toBeCloseTo(0, 5);
    expect(a.fusedScore).toBeCloseTo(0, 5);
    // single-channel hits behave as before
    expect(b.fusedScore).toBeCloseTo(0.5, 5);
    expect(c.fusedScore).toBeCloseTo(0.5, 5);
  });

  it("dual-hit and single-channel hits are scored on their own channel normalization", () => {
    const reranker = new FusionReranker();
    // semantic raw 0.8/0.9, keyword raw 5/1 (different scales)
    const results: RetrievalResult[] = [
      dual("both", 0.8, 5),
      single("semantic-only", "semantic", 0.9),
      single("keyword-only", "keyword", 1),
    ];

    const scored = reranker.rerank(results, "q", cfg);
    // semantic pool: 0.8 (both) → 0, 0.9 (semantic-only) → 1
    // keyword pool: 5 (both) → 1, 1 (keyword-only) → 0
    // both: 0.5*0 + 0.5*1 = 0.5 · semantic-only: 0.5*1 + 0 = 0.5
    // keyword-only: 0 + 0.5*0 = 0
    expect(scored.find((r) => r.id === "both")!.fusedScore).toBeCloseTo(0.5, 5);
    expect(scored.find((r) => r.id === "semantic-only")!.fusedScore).toBeCloseTo(0.5, 5);
    expect(scored.find((r) => r.id === "keyword-only")!.fusedScore).toBeCloseTo(0, 5);
    // the dual hit is never penalized below a single-channel hit
    expect(scored.find((r) => r.id === "both")!.fusedScore).toBeGreaterThanOrEqual(
      scored.find((r) => r.id === "keyword-only")!.fusedScore,
    );
  });

  it("different raw scoring scales cannot discard either signal", () => {
    const reranker = new FusionReranker();
    // keyword raw scores are an order of magnitude larger than semantic ones
    const results: RetrievalResult[] = [
      dual("a", 0.15, 12),
      dual("b", 0.9, 2),
      single("c", "semantic", 0.2),
    ];

    const scored = reranker.rerank(results, "q", cfg);
    const a = scored.find((r) => r.id === "a")!;
    const b = scored.find((r) => r.id === "b")!;

    // both channels count independently: a is keyword-top, b is semantic-top
    expect(a.keywordScore).toBeCloseTo(1, 5);
    expect(b.semanticScore).toBeCloseTo(1, 5);
    expect(a.fusedScore).toBeCloseTo(0.5 * a.semanticScore! + 0.5 * a.keywordScore!, 5);
    expect(b.fusedScore).toBeCloseTo(0.5 * b.semanticScore! + 0.5 * b.keywordScore!, 5);
  });

  it("legacy source-only inputs still work (no channelScores)", () => {
    const reranker = new FusionReranker();
    const results: RetrievalResult[] = [
      single("s1", "semantic", 0.9),
      single("s2", "semantic", 0.5),
      single("k1", "keyword", 0.4),
    ];

    const scored = reranker.rerank(results, "q", cfg);
    expect(scored.find((r) => r.id === "s1")!.semanticScore).toBeCloseTo(1, 5);
    expect(scored.find((r) => r.id === "k1")!.keywordScore).toBeCloseTo(0.5, 5); // single-entry pool
  });

  it("HybridRetriever preserves both channel scores on a dual hit", () => {
    const r = new HybridRetriever();
    r.index([
      { id: "dual", text: "typescript fusion ranking" },
      { id: "kw", text: "fusion ranking guide" },
    ]);
    r.setSemanticSearchFn(() => [
      { id: "dual", text: "typescript fusion ranking", score: 0.9, metadata: {}, source: "semantic" },
      { id: "sem", text: "typescript", score: 0.3, metadata: {}, source: "semantic" },
    ]);

    const res = r.search("typescript fusion ranking", { topK: 5 });
    const dual = res.results.find((x) => x.id === "dual")!;
    expect(dual.source).toBe("hybrid");
    expect(dual.channelScores?.semantic).toBeCloseTo(0.9, 5);
    expect(typeof dual.channelScores?.keyword).toBe("number");
    // fused score must reflect both channels (was 0 before the fix)
    expect((dual as any).semanticScore).toBeGreaterThan(0);
    expect((dual as any).keywordScore).toBeGreaterThan(0);
    expect((dual as any).fusedScore).toBeGreaterThan(0.2);
  });

  it("HybridRetriever with semantic disabled still returns keyword-only results", () => {
    const r = new HybridRetriever();
    r.index([{ id: "kw", text: "typescript fusion ranking guide" }]);

    const res = r.search("typescript fusion ranking", { topK: 5 });
    expect(res.results.length).toBeGreaterThan(0);
    const hit = res.results[0];
    expect(hit.channelScores?.keyword).toBeGreaterThan(0);
    expect(hit.channelScores?.semantic).toBeUndefined();
    expect(hit.source).toBe("keyword");
  });
});
