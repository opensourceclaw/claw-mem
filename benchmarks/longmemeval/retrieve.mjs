#!/usr/bin/env node
/**
 * LongMemEval retrieval harness for claw-mem.
 *
 * Protocol (LongMemEval, Wu et al., ICLR 2025; https://github.com/xiaowu0162/LongMemEval):
 *   - For each of the 500 instances (LongMemEval_S: ~40-62 timestamped chat
 *     sessions), ingest every dialog turn into a fresh claw-mem workspace as an
 *     episodic memory (metadata keeps session id, session date and the official
 *     `has_answer` turn label).
 *   - Ask claw-mem the question text only, top-k; dump the retrieved memories so
 *     answer.py can build the reader context and judge.py can score.
 *
 * Usage:
 *   node benchmarks/longmemeval/retrieve.mjs \
 *     --data /path/to/longmemeval_s_cleaned.json \
 *     --out  /path/to/retrieval.json \
 *     --topk 10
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
const dataFile = args.data;
const outFile = args.out;
const topK = Number(args.topk || 10);
const limit = args.limit ? Number(args.limit) : 0;
const startAt = args.start ? Number(args.start) : 0;
// Benchmark-only: skip rewriting the whole n-gram index file on every store.
// Retrieval results are identical (the index is still updated in memory);
// this only removes I/O from the ingest loop.
const noIndexPersist = args["no-index-persist"] === "true";
if (!dataFile || !outFile) {
  console.error("usage: retrieve.mjs --data <longmemeval_s_cleaned.json> --out <file> [--topk 10] [--limit N] [--start N]");
  process.exit(1);
}

const dataset = JSON.parse(fs.readFileSync(dataFile, "utf-8"));
const datasetSha = crypto.createHash("sha256").update(fs.readFileSync(dataFile)).digest("hex");
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf-8"));

let commit = "unknown";
try {
  commit = execSync("git rev-parse HEAD", { cwd: repoRoot }).toString().trim();
} catch { /* ignore */ }

async function waitForIndex(mgr) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (mgr.getStats().bm25Ready === true && mgr.getStats().indexBuilt === true) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
}

function oneLine(s) {
  return String(s).replace(/\s+/g, " ").trim();
}

const slice = limit ? dataset.slice(startAt, startAt + limit) : dataset.slice(startAt);
const out = [];
const startedAt = new Date().toISOString();

for (const inst of slice) {
  const qid = inst.question_id;
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), `claw-mem-lme-${qid}-`));
  const mgr = new MemoryManager({ workspace: ws, autoDetect: false });
  if (noIndexPersist) {
    // private fields at runtime; see src/storage/index.ts and
    // src/entity/entity-index.ts. Retrieval logic is unchanged — only the
    // per-store full-index file rewrites are skipped.
    mgr._index.enablePersistence = false;
    if (mgr._entityIndex) mgr._entityIndex.autoSave = false;
  }
  if (!(await waitForIndex(mgr))) throw new Error(`index not ready for ${qid}`);

  const sessions = inst.haystack_sessions || [];
  const dates = inst.haystack_dates || [];
  const sids = inst.haystack_session_ids || [];

  let turns = 0;
  let stored = 0;
  for (let si = 0; si < sessions.length; si++) {
    const sess = sessions[si];
    const date = dates[si];
    const sid = sids[si] ?? `session_${si}`;
    for (let ti = 0; ti < sess.length; ti++) {
      const t = sess[ti];
      // claw-mem's episodic storage is line-based (one record per line): a
      // content string with newlines is truncated to its last line on read
      // (v8.0.1). Collapse newlines so the full turn reaches storage.
      const content = oneLine(`${t.role}: ${t.content}`);
      const ok = mgr.store(content, "episodic", ["longmemeval", qid, sid], {
        timestamp: date,
        session_id: sid,
        has_answer: t.has_answer === true,
        role: t.role,
        turn: ti,
      });
      turns++;
      if (ok) stored++;
    }
  }

  const t0 = process.hrtime.bigint();
  const results = mgr.search(inst.question, undefined, topK);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;

  out.push({
    question_id: qid,
    question_type: inst.question_type,
    question: inst.question,
    answer: inst.answer,
    question_date: inst.question_date,
    answer_session_ids: inst.answer_session_ids,
    turns,
    stored,
    retrievalMs: Math.round(ms * 1000) / 1000,
    retrieved: results.map((r) => ({
      session_id: r?.metadata?.session_id ?? null,
      timestamp: r?.metadata?.timestamp ?? null,
      has_answer: r?.metadata?.has_answer === true || r?.metadata?.has_answer === "true",
      role: r?.metadata?.role ?? null,
      turn: r?.metadata?.turn ?? null,
      content: String(r?.content ?? ""),
      id: r?.id ?? null,
    })),
  });

  fs.rmSync(ws, { recursive: true, force: true });
  if (out.length % 25 === 0) {
    console.error(`[${out.length}/${slice.length}] ${qid} turns=${turns} ms=${ms.toFixed(1)}`);
  }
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
    harness: "benchmarks/longmemeval/retrieve.mjs",
  },
  instances: out,
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(payload));
console.error(`wrote ${outFile} (${out.length} instances)`);
