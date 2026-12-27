#!/usr/bin/env node
/**
 * MemoryAgentBench retrieval bridge for claw-mem.
 *
 * The MemoryAgentBench harness (HUST-AI-HYZ/MemoryAgentBench) delivers a
 * context to an agent as 4096-token chunks, then asks multiple questions per
 * context. For a RAG-style memory method the method's job is to return the
 * top-k chunks for each question; a reader LLM answers from those chunks.
 *
 * This script is the claw-mem half only: it ingests one context's chunks into
 * a fresh workspace as episodic memories, then runs every query through
 * memory search. The reader / scoring step lives in run.py.
 *
 * Usage:
 *   node benchmarks/memoryagentbench/retrieve.mjs \
 *     --jobs /tmp/jobs.json --out /tmp/retrieval.json [--topk N]
 *
 * jobs.json:
 *   { "topK": 10, "contexts": [
 *       { "id": "0", "chunks": ["..."], "queries": [{ "id": 0, "query": "..." }] } ] }
 *
 * Requires: npm run build (imports dist/src/memory_manager.js).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");

const { MemoryManager } = await import(
  path.join(repoRoot, "dist", "src", "memory_manager.js")
);

// ── args ─────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const val = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
    out[key] = val;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const jobsFile = args.jobs;
const outFile = args.out;
if (!jobsFile || !outFile) {
  console.error("usage: node retrieve.mjs --jobs <jobs.json> --out <out.json> [--topk N]");
  process.exit(2);
}

const jobs = JSON.parse(fs.readFileSync(jobsFile, "utf-8"));
const topK = Number(args.topk || jobs.topK || 10);
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf-8"));
let commit = "unknown";
try {
  commit = execSync("git rev-parse HEAD", { cwd: repoRoot }).toString().trim();
} catch { /* ignore */ }

const hr = () => process.hrtime.bigint();
const msSince = (t0) => Number(hr() - t0) / 1e6;
const round = (x) => Math.round(x * 1000) / 1000;

const contextsOut = [];
const startedAt = new Date().toISOString();

for (const ctx of jobs.contexts) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), `claw-mem-mab-`));
  const tStart = hr();

  const mgr = new MemoryManager({ workspace: ws, autoDetect: false });

  // The index build is queued on a 10 ms timer, so the synchronous store loop
  // below runs before it. We build the index explicitly afterwards, which is
  // also the realistic "after ingest" state.
  const storeTimes = [];
  let stored = 0;
  let failed = 0;
  for (let i = 0; i < ctx.chunks.length; i++) {
    const s = hr();
    const ok = mgr.store(ctx.chunks[i], "episodic", ["memoryagentbench"], {
      chunk_index: i,
      benchmark: ctx.id,
    });
    storeTimes.push(msSince(s));
    if (ok) stored++;
    else failed++;
  }

  const tAfterStore = hr();
  mgr.buildIndex();
  const tAfterIndex = hr();

  const stats = mgr.getStats();
  const constructionMs = round(msSince(tStart));
  const storeTotalMs = round(Number(tAfterStore - tStart) / 1e6);
  const indexBuildMs = round(Number(tAfterIndex - tAfterStore) / 1e6);
  const avgStoreMs = storeTimes.length
    ? round(storeTimes.reduce((a, b) => a + b, 0) / storeTimes.length)
    : 0;

  const queriesOut = [];
  for (const q of ctx.queries) {
    const s = hr();
    const results = mgr.search(q.query, "episodic", topK);
    const searchMs = round(msSince(s));
    queriesOut.push({
      id: q.id,
      searchMs,
      results: results.map((r) => ({
        id: r?.id ?? null,
        content: String(r?.content ?? ""),
        timestamp: r?.timestamp ?? null,
      })),
    });
  }

  contextsOut.push({
    id: ctx.id,
    chunks: ctx.chunks.length,
    stored,
    failed,
    storeTotalMs,
    avgStoreMs,
    indexBuildMs,
    memoryConstructionMs: constructionMs,
    episodicCount: stats.episodicCount,
    bm25DocCount: stats.bm25DocCount,
    queries: queriesOut,
  });

  console.error(
    `[ctx ${ctx.id}] chunks=${ctx.chunks.length} stored=${stored} failed=${failed} ` +
      `construct=${constructionMs}ms index=${indexBuildMs}ms queries=${queriesOut.length}`,
  );

  fs.rmSync(ws, { recursive: true, force: true });
}

const payload = {
  meta: {
    clawMemVersion: pkg.version,
    clawMemCommit: commit,
    topK,
    jobsFile,
    startedAt,
    finishedAt: new Date().toISOString(),
    harness: "benchmarks/memoryagentbench/retrieve.mjs",
  },
  contexts: contextsOut,
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(payload));
console.error(`wrote ${outFile} (${contextsOut.length} contexts)`);
