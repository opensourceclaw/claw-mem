#!/usr/bin/env node
/**
 * rc.2 V-9 A/B regression harness — SAME-SESSION INTERLEAVED comparison.
 *
 * Vision V-9 (receipt 2026-12-07): cross-session medians can differ ≈2×,
 * which swamps the ±20% binding criterion. This runner therefore loads the
 * rc.1 dist and the rc.2 dist into the SAME process and interleaves their
 * runs A,B,A,B… on identical seeded fixtures, so both sides see the same
 * machine load and warm JIT.
 *
 * Usage:
 *   node benchmarks/rc2-ab-compare.cjs --dist-a <rc1/dist> --dist-b <rc2/dist> \
 *        [--runs 5] [--facts 300] [--queries 100]
 */
const os = require('os');
const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
function argStr(name, dflt) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
}
function arg(name, dflt) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? Number(argv[i + 1]) : dflt;
}
const DIST_A = argStr('dist-a', '');
const DIST_B = argStr('dist-b', '');
const RUNS = arg('runs', 5);
const FACTS = arg('facts', 300);
const QUERIES = arg('queries', 100);
const SEED = 20261207;

if (!DIST_A || !DIST_B) {
  console.error('USAGE: --dist-a <path> --dist-b <path> are required');
  process.exit(2);
}
for (const d of [DIST_A, DIST_B]) {
  if (!fs.existsSync(path.join(d, 'src', 'memory_manager.js'))) {
    console.error(`REFUSING — ${d}/src/memory_manager.js missing`);
    process.exit(2);
  }
}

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
  if (!(real === tmp || real.startsWith(tmp + path.sep))) {
    throw new Error(`REFUSING TO RUN — ${label} workspace escaped tmpdir: ${real}`);
  }
  const home = process.env.HOME || os.homedir();
  if (real.startsWith(path.join(home, '.openclaw', 'workspace'))) {
    throw new Error(`REFUSING TO RUN — ${label} workspace points at PRODUCTION: ${real}`);
  }
}

// Same-process, same-session: two independent module graphs (A = rc.1, B = rc.2).
const MgrA = require(path.join(DIST_A, 'src', 'memory_manager.js')).MemoryManager;
const MgrB = require(path.join(DIST_B, 'src', 'memory_manager.js')).MemoryManager;

function oneRun(Mgr, label, seed) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'rc2-ab-'));
  assertTmp(ws, label);
  const t0 = process.hrtime.bigint();
  const mgr = new Mgr({ workspace: ws, autoDetect: false });
  const initMs = Number(process.hrtime.bigint() - t0) / 1e6;
  if (fs.realpathSync(mgr.workspace) !== fs.realpathSync(ws)) {
    throw new Error(`WORKSPACE MISMATCH (${label})`);
  }
  assertTmp(mgr.workspace, label + ' post');
  const rng = mulberry32(seed);
  for (let i = 0; i < FACTS; i++) {
    const k = Math.floor(rng() * 1000);
    mgr.store(`user preference ${k} likes option ${k}`, 'fact', ['perf'], { pref_key: 'k' + k });
  }
  const rng2 = mulberry32(seed);
  const lat = [];
  for (let i = 0; i < QUERIES; i++) {
    const k = Math.floor(rng2() * 1000);
    const s = process.hrtime.bigint();
    mgr.search(`preference ${k}`, undefined, 10);
    lat.push(Number(process.hrtime.bigint() - s) / 1e6);
  }
  lat.sort((a, b) => a - b);
  const out = {
    initMs: +initMs.toFixed(2),
    avg: +(lat.reduce((a, b) => a + b, 0) / lat.length).toFixed(2),
    p50: +lat[Math.floor(0.5 * lat.length)].toFixed(2),
    p95: +lat[Math.floor(0.95 * lat.length)].toFixed(2),
    max: +lat[lat.length - 1].toFixed(2),
  };
  fs.rmSync(ws, { recursive: true, force: true });
  return out;
}

const runsA = [];
const runsB = [];
for (let r = 0; r < RUNS; r++) {
  const seed = SEED + r;
  runsA.push(oneRun(MgrA, 'A(rc.1)', seed));
  runsB.push(oneRun(MgrB, 'B(rc.2)', seed));
  console.error(`interleave ${r + 1}/${RUNS}: A avg=${runsA[r].avg} B avg=${runsB[r].avg}`);
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? +s[m].toFixed(2) : +((s[m - 1] + s[m]) / 2).toFixed(2);
}
function relDiff(a, b) {
  return a === 0 ? (b === 0 ? 0 : Infinity) : +(((b - a) / a) * 100).toFixed(1);
}

const medA = {
  initMs: median(runsA.map((r) => r.initMs)),
  avg: median(runsA.map((r) => r.avg)),
  p50: median(runsA.map((r) => r.p50)),
  p95: median(runsA.map((r) => r.p95)),
  max: median(runsA.map((r) => r.max)),
};
const medB = {
  initMs: median(runsB.map((r) => r.initMs)),
  avg: median(runsB.map((r) => r.avg)),
  p50: median(runsB.map((r) => r.p50)),
  p95: median(runsB.map((r) => r.p95)),
  max: median(runsB.map((r) => r.max)),
};
const verdict = {
  facts: FACTS,
  queries: QUERIES,
  runs: RUNS,
  seedBase: SEED,
  node: process.version,
  distA: DIST_A,
  distB: DIST_B,
  medianA: medA,
  medianB: medB,
  relDiffPct: {
    initMs: relDiff(medA.initMs, medB.initMs),
    avg: relDiff(medA.avg, medB.avg),
    p50: relDiff(medA.p50, medB.p50),
    p95: relDiff(medA.p95, medB.p95),
  },
  bindingCriterion: 'B within +20% of A on avg and p95 (medians, same-session interleaved)',
  verdict:
    relDiff(medA.avg, medB.avg) <= 20 && relDiff(medA.p95, medB.p95) <= 20
      ? 'PASS — no regression beyond ±20% bandwidth'
      : 'FAIL — regression beyond the ±20% binding bandwidth',
  perRunA: runsA,
  perRunB: runsB,
};
console.log('RESULT ' + JSON.stringify(verdict, null, 1));
