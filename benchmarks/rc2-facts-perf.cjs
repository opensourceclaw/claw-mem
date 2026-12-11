#!/usr/bin/env node
/**
 * rc.2 performance baseline — CLOSED-FIXTURE harness.
 *
 * Designed after the 2026-12-07 incident in which a positional-argument bug
 * (`new MemoryManager(ws)`) fell back to the production workspace at
 * `~/.openclaw/workspace` and wrote 1200 synthetic facts into the live store.
 *
 * Hard rules encoded here:
 *   1. Constructor takes an OPTIONS OBJECT, never a bare string.
 *   2. autoDetect is explicitly disabled so the workspace can never be inferred.
 *   3. The workspace MUST live under os.tmpdir(); asserted before AND after.
 *   4. Data is seeded, so cross-stage runs compare code, not data drift.
 *
 * Usage:
 *   node benchmarks/rc2-facts-perf.cjs [--facts N] [--queries N] [--runs N]
 */
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const argv = process.argv.slice(2);
function arg(name, dflt) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? Number(argv[i + 1]) : dflt;
}
const FACTS = arg('facts', 300);
const QUERIES = arg('queries', 100);
const RUNS = arg('runs', 3);
const SEED = 20261207;

// ---- seeded PRNG (mulberry32) so the fixture is identical across stages ----
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function assertTmp(ws, label) {
  const tmp = fs.realpathSync(os.tmpdir());
  const real = fs.existsSync(ws) ? fs.realpathSync(ws) : path.resolve(ws);
  const ok = real === tmp || real.startsWith(tmp + path.sep);
  if (!ok) {
    throw new Error(`REFUSING TO RUN — ${label} workspace escaped tmpdir: ${real}`);
  }
  const home = process.env.HOME || os.homedir();
  if (real.startsWith(path.join(home, '.openclaw', 'workspace'))) {
    throw new Error(`REFUSING TO RUN — ${label} workspace points at PRODUCTION: ${real}`);
  }
}

const { MemoryManager } = require(path.join(__dirname, '..', 'dist', 'src', 'memory_manager.js'));

const results = [];
for (let run = 0; run < RUNS; run++) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'rc2-perf-'));
  assertTmp(ws, 'pre-construct');

  const t0 = process.hrtime.bigint();
  const mgr = new MemoryManager({ workspace: ws, autoDetect: false });
  const initMs = Number(process.hrtime.bigint() - t0) / 1e6;

  // Assert the manager actually landed where we said (the incident's root cause)
  const actual = fs.realpathSync(mgr.workspace);
  const expect = fs.realpathSync(ws);
  if (actual !== expect) {
    throw new Error(`WORKSPACE MISMATCH — asked ${expect}, got ${actual}. Aborting.`);
  }
  assertTmp(mgr.workspace, 'post-construct');

  const rng = mulberry32(SEED + run);
  for (let i = 0; i < FACTS; i++) {
    const k = Math.floor(rng() * 1000);
    mgr.store(`user preference ${k} likes option ${k}`, 'fact', ['perf'], { pref_key: 'k' + k });
  }

  const rng2 = mulberry32(SEED + run);
  const lat = [];
  for (let i = 0; i < QUERIES; i++) {
    const k = Math.floor(rng2() * 1000);
    const s = process.hrtime.bigint();
    mgr.search(`preference ${k}`, undefined, 10);
    lat.push(Number(process.hrtime.bigint() - s) / 1e6);
  }
  lat.sort((a, b) => a - b);
  const avg = lat.reduce((a, b) => a + b, 0) / lat.length;

  results.push({
    run,
    workspace: mgr.workspace,
    initMs: +initMs.toFixed(2),
    avg: +avg.toFixed(2),
    p50: +lat[Math.floor(0.50 * lat.length)].toFixed(2),
    p95: +lat[Math.floor(0.95 * lat.length)].toFixed(2),
    max: +lat[lat.length - 1].toFixed(2),
  });

  fs.rmSync(ws, { recursive: true, force: true });
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? +s[m].toFixed(2) : +((s[m - 1] + s[m]) / 2).toFixed(2);
}

const med = {
  facts: FACTS,
  queries: QUERIES,
  runs: RUNS,
  seed: SEED,
  node: process.version,
  median_initMs: median(results.map(r => r.initMs)),
  median_avg: median(results.map(r => r.avg)),
  median_p50: median(results.map(r => r.p50)),
  median_p95: median(results.map(r => r.p95)),
  median_max: median(results.map(r => r.max)),
  per_run: results,
};
console.log('RESULT ' + JSON.stringify(med, null, 1));
