#!/usr/bin/env node
/**
 * LoCoMo retrieval harness for claw-mem.
 *
 * Protocol (LoCoMo, Maharana et al. 2024; https://github.com/snap-research/locomo):
 *   - For each of the 10 LoCoMo conversations, ingest every dialog turn into a
 *     fresh claw-mem workspace as an episodic memory.
 *   - For each QA item, query claw-mem with the *question only* and keep the top-k
 *     retrieved memories. The retrieved records are written to JSON so the
 *     answering + scoring step (evaluate.py) can reuse the official LoCoMo prompt
 *     and metrics.
 *
 * Usage:
 *   node benchmarks/locomo/retrieve.mjs \
 *     --data /path/to/locomo10.json \
 *     --out  /path/to/retrieval.json \
 *     --topk 10
 *
 * Requires: npm run build (imports dist/src/memory_manager.js).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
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
const dataFile = args.data || "/Users/petercheng/workspace/benchmark/locomo/data/locomo10.json";
const outFile = args.out || path.join(repoRoot, "benchmarks", "locomo", "results", "retrieval.json");
const topK = Number(args.topk || 10);
const onlyConv = args.conversation ? args.conversation.split(",") : null;

const dataset = JSON.parse(fs.readFileSync(dataFile, "utf-8"));
const datasetSha = crypto.createHash("sha256").update(fs.readFileSync(dataFile)).digest("hex");

const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf-8"));

// Repo SHA (best effort)
let commit = "unknown";
try {
  commit = execSync("git rev-parse HEAD", { cwd: repoRoot }).toString().trim();
} catch { /* ignore */ }

function sessionKeys(conv) {
  return Object.keys(conv)
    .filter((k) => /^session_\d+$/.test(k))
    .sort((a, b) => Number(a.split("_")[1]) - Number(b.split("_")[1]));
}

async function waitForIndex(mgr) {
  // The eager constructor builds the BM25/ngram index on a 10ms timer; wait
  // for it before writing so that every store is added incrementally.
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (mgr.getStats().bm25Ready === true && mgr.getStats().indexBuilt === true) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
}

const conversations = [];
const startedAt = new Date().toISOString();

for (const sample of dataset) {
  const sampleId = sample.sample_id;
  if (onlyConv && !onlyConv.includes(sampleId)) continue;

  const ws = fs.mkdtempSync(path.join(os.tmpdir(), `claw-mem-locomo-${sampleId}-`));
  const mgr = new MemoryManager({ workspace: ws, autoDetect: false });
  const ready = await waitForIndex(mgr);
  if (!ready) throw new Error(`index not ready for ${sampleId}`);

  const conv = sample.conversation;
  let stored = 0;
  let failed = 0;
  let turnIndex = 0;
  for (const sk of sessionKeys(conv)) {
    const sessionDate = conv[`${sk}_date_time`];
    for (const d of conv[sk]) {
      const content =
        `${d.speaker} said, "${d.text}"` +
        (d.blip_caption ? ` and shared ${d.blip_caption}` : "");
      const ok = mgr.store(content, "episodic", ["locomo", sampleId, sk], {
        timestamp: sessionDate,
        dia_id: d.dia_id,
        session: sk,
        turn: turnIndex,
      });
      if (ok) stored++; else failed++;
      turnIndex++;
    }
  }

  const stats = mgr.getStats();
  console.error(
    `[${sampleId}] turns=${turnIndex} stored=${stored} failed=${failed} ` +
    `episodic=${stats.episodicCount} index=${stats.bm25DocCount}`
  );

  const qaOut = [];
  for (let i = 0; i < sample.qa.length; i++) {
    const q = sample.qa[i];
    const t0 = process.hrtime.bigint();
    const results = mgr.search(q.question, undefined, topK);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    qaOut.push({
      index: i,
      category: q.category,
      question: q.question,
      answer: q.answer ?? null,
      adversarial_answer: q.adversarial_answer ?? null,
      evidence: q.evidence ?? [],
      retrieved: results.map((r) => ({
        dia_id: r?.metadata?.dia_id ?? null,
        timestamp: r?.metadata?.timestamp ?? null,
        content: String(r?.content ?? ""),
        id: r?.id ?? null,
      })),
      retrievalMs: Math.round(ms * 1000) / 1000,
    });
  }

  conversations.push({
    sample_id: sampleId,
    sessions: sessionKeys(conv).length,
    turns: turnIndex,
    stored,
    failed,
    qa: qaOut,
  });

  fs.rmSync(ws, { recursive: true, force: true });
}

const payload = {
  meta: {
    datasetFile: dataFile,
    datasetSha256: datasetSha,
    clawMemVersion: pkg.version,
    clawMemCommit: commit,
    topK,
    startedAt,
    finishedAt: new Date().toISOString(),
    harness: "benchmarks/locomo/retrieve.mjs",
  },
  conversations,
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(payload, null, 2));
console.error(`wrote ${outFile} (${conversations.length} conversations)`);
