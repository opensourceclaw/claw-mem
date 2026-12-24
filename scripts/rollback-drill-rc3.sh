#!/usr/bin/env bash
# claw-mem v8.0.0-rc.3 — rollback drill (rc.3 -> v7.12.1 -> rc.3).
#
# Implements docs/plan/v8-plan/rc.3-design.md §2 (five steps):
#   STEP1 install leg: isolated npm install @opensourceclaw/claw-mem@7.12.1;
#         record dist-tags; latest MUST still be 7.12.1 (publish-surface anomaly
#         = stop immediately).
#   STEP2 write leg: install the rc.3 artifact in an isolated env and write
#         real data (a plain record + a facts/bitemporal record) to a fresh
#         workspace; snapshot/backup it.
#   STEP3a read leg: downgrade (v7.12.1 env) read the rc.3-written workspace;
#         no throw, old fields readable.
#   STEP3b write-back leg (V-C2 heart): v7 writes one new record; re-read and
#         assert _clawmem_facts / _clawmem_* envelopes are still present and
#         byte-identical (cmp/hash anchors). Any loss/corruption = BLOCKER.
#         Two honest reds are expected, not papered over:
#           - v7 strict rejection on unknown fact key  -> 3a records HONEST-RED;
#           - v7 lenient drop of unknown keys          -> 3b records BLOCKER.
#   STEP4 migration reverse leg: scripts/migrate-bitemporal.ts --write creates
#         a consent backup of a v7-era fixture copy, then --rollback restores
#         it; restored files are cmp'd byte-identical against the backup.
#   STEP5 forward again: with v7-written data restored, install rc.3 again and
#         write one more record (both directions alive).
#
# Output (default): <repo>/.devclaw/evidence/rollback-drill-rc3-<timestamp>/
#   summary.txt                  five PASS/FAIL lines + command/log paths
#   step*/...                    raw command logs and JSON evidence
#   unreachable-evidence/        three falsifiable "unreachable" slots (V-C1):
#     01-network.log, 02-npm-resolution.log, 03-local-repo.log
#
# Usage:
#   scripts/rollback-drill-rc3.sh [--out-dir DIR] [--workspace DIR]
#       [--rc3-spec local|@opensourceclaw/claw-mem@8.0.0-rc.3|/path/pkg.tgz]
#       [--claw-ctx-dir DIR]
#
# Exit: 0 all five steps PASS; 1 any FAIL/BLOCKER (see summary.txt).

set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT_DIR="${REPO_ROOT}/.devclaw/evidence/rollback-drill-rc3-${STAMP}"
WORKSPACE=""
RC3_SPEC="${RC3_SPEC:-local}"
CLAW_CTX_DIR="${CLAW_CTX_DIR:-${REPO_ROOT}/../claw-ctx}"
V7_VERSION="7.12.1"

usage() {
  sed -n '2,40p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --out-dir) OUT_DIR="$2"; shift 2 ;;
    --workspace) WORKSPACE="$2"; shift 2 ;;
    --rc3-spec) RC3_SPEC="$2"; shift 2 ;;
    --claw-ctx-dir) CLAW_CTX_DIR="$2"; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) echo "unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

mkdir -p "${OUT_DIR}/unreachable-evidence" "${OUT_DIR}/artifacts" "${OUT_DIR}/helpers"
OUT_DIR="$(cd "${OUT_DIR}" && pwd)"
[ -n "${WORKSPACE}" ] || WORKSPACE="${OUT_DIR}/workspace"
mkdir -p "${WORKSPACE}"
WS="$(cd "${WORKSPACE}" && pwd)"

HELPERS="${OUT_DIR}/helpers"
ENV_V7="${OUT_DIR}/env-v7"
ENV_RC3="${OUT_DIR}/env-rc3"
ENV_FWD="${OUT_DIR}/env-rc3-forward"
BACKUP_DIR="${OUT_DIR}/step2-backup"
SUMMARY="${OUT_DIR}/summary.txt"
: > "${SUMMARY}"

# Structured unreachable-evidence slots (V-C1): created even when no error is
# observed, with the probe command + raw output; never "didn't try" as evidence.
UN_NET="${OUT_DIR}/unreachable-evidence/01-network.log"
UN_NPM="${OUT_DIR}/unreachable-evidence/02-npm-resolution.log"
UN_REPO="${OUT_DIR}/unreachable-evidence/03-local-repo.log"
printf 'class=network\nprobe=dist-tags/install/npm commands during drill\n' > "${UN_NET}"
printf 'class=npm-version-resolution\nprobe=npm view %s@%s version\n' "@opensourceclaw/claw-mem" "${V7_VERSION}" > "${UN_NPM}"
printf 'class=local-repo-missing-or-checkout-failure\nprobe=claw-ctx dir %s\n' "${CLAW_CTX_DIR}" > "${UN_REPO}"

RESULT_S1=""
RESULT_S2=""
RESULT_S3A=""
RESULT_S3B=""
RESULT_S4=""
RESULT_S5=""

record() { printf '%s\n' "$*" | tee -a "${SUMMARY}"; }
finish() {
  record ""
  record "rollback-drill-rc3 summary (out_dir=${OUT_DIR})"
  record "STEP1  ${RESULT_S1:-NOT-RUN}"
  record "STEP2  ${RESULT_S2:-NOT-RUN}"
  record "STEP3a ${RESULT_S3A:-NOT-RUN}"
  record "STEP3b ${RESULT_S3B:-NOT-RUN}"
  record "STEP4  ${RESULT_S4:-NOT-RUN}"
  record "STEP5  ${RESULT_S5:-NOT-RUN}"
  if [ -f "${OUT_DIR}/rollback-drill-result.env" ]; then
    record "details: ${OUT_DIR}/rollback-drill-result.env"
  fi
  if [ "$1" != "0" ]; then
    record "VERDICT: BLOCKED/FAIL — see ${SUMMARY} and step logs"
  else
    record "VERDICT: PASS"
  fi
}

# ── helper scripts (written into OUT_DIR/helpers) ──────────────────────────
cat > "${HELPERS}/lib.js" <<'JSEOF'
"use strict";
const path = require("path");
const { createRequire } = require("module");
function loadPkg(envDir) {
  const req = createRequire(path.join(envDir, "package.json"));
  return req("@opensourceclaw/claw-mem");
}
module.exports = { loadPkg };
JSEOF

cat > "${HELPERS}/pkg-version.js" <<'JSEOF'
"use strict";
const path = require("path");
const fs = require("fs");
const envDir = process.argv[2];
const pkg = JSON.parse(fs.readFileSync(path.join(envDir, "node_modules/@opensourceclaw/claw-mem/package.json"), "utf8"));
process.stdout.write(String(pkg.version));
JSEOF

cat > "${HELPERS}/rc3-write.js" <<'JSEOF'
"use strict";
const fs = require("fs");
const { loadPkg } = require("./lib.js");
const envDir = process.argv[2];
const ws = process.argv[3];
const outJson = process.argv[4];
fs.mkdirSync(require("path").join(ws, "memory"), { recursive: true });
const mod = loadPkg(envDir);
const { MemoryManager, resetMemoryManager } = mod;
if (typeof MemoryManager !== "function") throw new Error("rc.3 package has no MemoryManager export");
if (typeof resetMemoryManager === "function") resetMemoryManager();
const m = new MemoryManager({ workspace: ws, autoDetect: false });
const alphaText = "rollback-drill rc3 alpha record (plain old fields)";
const betaText = "rollback-drill rc3 beta record (facts + bitemporal keys)";
const ok1 = m.store(alphaText, "episodic", ["rollback-drill"], { source: "rollback-drill" });
const ok2 = m.store(
  betaText,
  "episodic",
  ["rollback-drill"],
  { source: "rollback-drill" },
  {
    eventTime: "2026-12-22",
    facts: [{ subject: "rollback-drill", predicate: "survives_downgrade", object: "true" }],
  },
);
if (!ok1 || !ok2) {
  throw new Error(`rc.3 write failed: ok1=${ok1} ok2=${ok2}`);
}
const items = typeof m.listMemories === "function" ? m.listMemories({ layer: "episodic", limit: 100 }) : [];
const ids = { alpha: null, beta: null };
for (const it of items) {
  if (!ids.alpha && String(it.title || "").includes("rc3 alpha")) ids.alpha = it.id;
  if (!ids.beta && String(it.title || "").includes("rc3 beta")) ids.beta = it.id;
}
let factCount = null;
if (typeof m.queryFacts === "function") {
  const q = m.queryFacts({ subject: "rollback-drill" });
  if (q && q.ok) factCount = q.matched;
}
fs.writeFileSync(outJson, JSON.stringify({ ok1, ok2, alphaText, betaText, ids, factCount, listCount: items.length }, null, 2));
if (!ids.alpha || !ids.beta) throw new Error("rc.3 wrote records but listMemories could not find them");
if (factCount === 0) throw new Error("rc.3 facts record not queryable after write");
JSEOF

cat > "${HELPERS}/rc3-forward-write.js" <<'JSEOF'
"use strict";
const fs = require("fs");
const { loadPkg } = require("./lib.js");
const envDir = process.argv[2];
const ws = process.argv[3];
const outJson = process.argv[4];
const seed = JSON.parse(fs.readFileSync(process.argv[5], "utf8"));
const mod = loadPkg(envDir);
const { MemoryManager, resetMemoryManager } = mod;
if (typeof resetMemoryManager === "function") resetMemoryManager();
const m = new MemoryManager({ workspace: ws, autoDetect: false });
const ok = m.store("rollback-drill forward rc3 record after v7 roundtrip", "episodic", ["rollback-drill"], { source: "rollback-drill" });
if (!ok) throw new Error("rc.3 forward write failed");
const items = typeof m.listMemories === "function" ? m.listMemories({ layer: "episodic", limit: 200 }) : [];
const foundAlpha = seed.ids && seed.ids.alpha ? !!m.getMemoryById(seed.ids.alpha) : null;
const foundBeta = seed.ids && seed.ids.beta ? !!m.getMemoryById(seed.ids.beta) : null;
fs.writeFileSync(outJson, JSON.stringify({ ok, listCount: items.length, foundAlpha, foundBeta }, null, 2));
if (!foundAlpha || !foundBeta) throw new Error("rc.3 forward leg could not read pre-existing records");
JSEOF

cat > "${HELPERS}/v7-leg.js" <<'JSEOF'
"use strict";
const fs = require("fs");
const { loadPkg } = require("./lib.js");
const envDir = process.argv[2];
const ws = process.argv[3];
const mode = process.argv[4];
const seed = JSON.parse(fs.readFileSync(process.argv[5], "utf8"));
const mod = loadPkg(envDir);
const { MemoryManager, resetMemoryManager } = mod;
if (typeof resetMemoryManager === "function") resetMemoryManager();
const m = new MemoryManager({ workspace: ws, autoDetect: false });
if (mode === "read") {
  const items = typeof m.listMemories === "function" ? m.listMemories({ layer: "episodic", limit: 200 }) : [];
  const alpha = seed.ids && seed.ids.alpha ? m.getMemoryById(seed.ids.alpha) : null;
  const beta = seed.ids && seed.ids.beta ? m.getMemoryById(seed.ids.beta) : null;
  let statsOk = false;
  try { const st = m.getStats(); statsOk = !!st && typeof st === "object"; } catch (_) { statsOk = false; }
  fs.writeFileSync(process.argv[6], JSON.stringify({ listCount: items.length, alphaReadable: !!alpha, betaReadable: !!beta, statsOk }, null, 2));
  if (!alpha || !beta) throw new Error("v7 read leg could not read rc.3-written records (strict rejection or parse failure)");
  if (!statsOk) throw new Error("v7 getStats() threw");
  console.log("v7 read leg OK");
} else if (mode === "write") {
  const ok = m.store(
    "rollback-drill v7 append after downgrade",
    "episodic",
    ["rollback-drill"],
    { source: "rollback-drill" },
  );
  if (!ok) throw new Error("v7 write leg store() returned false");
  const items = typeof m.listMemories === "function" ? m.listMemories({ layer: "episodic", limit: 200 }) : [];
  fs.writeFileSync(process.argv[6], JSON.stringify({ ok, listCount: items.length }, null, 2));
  console.log("v7 write leg OK");
} else {
  throw new Error(`unknown mode ${mode}`);
}
JSEOF

cat > "${HELPERS}/envelope-dump.js" <<'JSEOF'
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const ws = process.argv[2];
const outJson = process.argv[3];
const files = [];
function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full);
    else if (ent.isFile() && ent.name.endsWith(".md")) files.push(full);
  }
}
walk(ws);
files.sort();
const entries = [];
for (const f of files) {
  const rel = path.relative(ws, f).split(path.sep).join("/");
  const lines = fs.readFileSync(f, "utf8").split(/\r?\n/);
  lines.forEach((line, index) => {
    if (line.includes("_clawmem_")) entries.push({ file: rel, line: index, text: line });
  });
}
const hash = crypto.createHash("sha256").update(entries.map((e) => `${e.file}\u0000${e.text}`).join("\n"), "utf8").digest("hex");
fs.writeFileSync(outJson, JSON.stringify({ files: files.map((f) => path.relative(ws, f).split(path.sep).join("/")), entries, count: entries.length, hash }, null, 2));
console.log(`envelopes=${entries.length} hash=${hash}`);
JSEOF

cat > "${HELPERS}/compare-envelopes.js" <<'JSEOF'
"use strict";
const fs = require("fs");
const before = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const after = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
const afterSet = new Map();
for (const e of after.entries) afterSet.set(`${e.file}\u0000${e.text}`, e);
const missing = [];
for (const e of before.entries) {
  if (!afterSet.has(`${e.file}\u0000${e.text}`)) missing.push(e);
}
const factsBefore = before.entries.filter((e) => e.text.includes("_clawmem_facts")).length;
const factsAfter = after.entries.filter((e) => e.text.includes("_clawmem_facts")).length;
const result = {
  beforeCount: before.count,
  afterCount: after.count,
  beforeHash: before.hash,
  afterHash: after.hash,
  missingCount: missing.length,
  missing: missing.slice(0, 10),
  factsBefore,
  factsAfter,
  envelopePreserved: missing.length === 0 && factsAfter >= factsBefore,
};
fs.writeFileSync(process.argv[4], JSON.stringify(result, null, 2));
console.log(JSON.stringify({ envelopePreserved: result.envelopePreserved, missing: missing.length, factsBefore, factsAfter, beforeHash: result.beforeHash, afterHash: result.afterHash }));
process.exit(result.envelopePreserved ? 0 : 1);
JSEOF

# ── PROBE: third unreachable-evidence class (claw-ctx local repo) ───────────
{
  echo "+ test -d ${CLAW_CTX_DIR} && git -C ${CLAW_CTX_DIR} rev-parse HEAD"
  if [ -d "${CLAW_CTX_DIR}" ]; then
    echo "repo_dir=present"
    git -C "${CLAW_CTX_DIR}" rev-parse HEAD 2>&1 || true
    git -C "${CLAW_CTX_DIR}" rev-parse --abbrev-ref HEAD 2>&1 || true
  else
    echo "repo_dir=missing"
    echo "evidence: local repo directory not found at ${CLAW_CTX_DIR} (third-class unreachable evidence, V-C1)"
  fi
} > "${UN_REPO}" 2>&1

# ── STEP 1: install leg (v7.12.1) + dist-tags gate ─────────────────────────
S1_LOG="${OUT_DIR}/step1-install-v7.log"
DIST_FILE="${OUT_DIR}/step1-dist-tags.json"
# Trace goes to stderr only; DIST_FILE must contain pure JSON (defect-1 fix,
# Karen receipt §一: leading "+ npm view" polluted JSON.parse).
echo "+ npm view @opensourceclaw/claw-mem dist-tags --json" >&2
npm view @opensourceclaw/claw-mem dist-tags --json > "${DIST_FILE}" 2>&1
DIST_RC=$?
if [ ${DIST_RC} -ne 0 ]; then
  { echo "probe=npm view dist-tags --json"; echo "exit=${DIST_RC}"; cat "${DIST_FILE}"; } >> "${UN_NET}"
  { echo "probe=npm view @opensourceclaw/claw-mem version"; echo "exit=${DIST_RC}"; cat "${DIST_FILE}"; } >> "${UN_NPM}"
  RESULT_S1="FAIL (npm view dist-tags failed rc=${DIST_RC}; see ${DIST_FILE} / unreachable-evidence)"
  finish 1
  exit 1
fi
LATEST="$(node -e 'try{const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String(j.latest||""));}catch(e){process.exit(0);}' "${DIST_FILE}" 2>/dev/null || true)"
{
  echo "probe=npm view @opensourceclaw/claw-mem@${V7_VERSION} version"
  npm view "@opensourceclaw/claw-mem@${V7_VERSION}" version 2>&1 || true
} >> "${UN_NPM}" 2>&1
if [ "${LATEST}" != "${V7_VERSION}" ]; then
  RESULT_S1="FAIL (dist-tags.latest=${LATEST:-<unreadable>} != ${V7_VERSION}; publish-surface anomaly — STOP)"
  finish 1
  exit 1
fi
mkdir -p "${ENV_V7}"
(
  cd "${ENV_V7}" || exit 1
  [ -f package.json ] || npm init -y >/dev/null 2>&1
  echo "+ npm install @opensourceclaw/claw-mem@${V7_VERSION}"
  npm install --no-audit --no-fund --loglevel=error "@opensourceclaw/claw-mem@${V7_VERSION}"
) > "${S1_LOG}" 2>&1
S1_INSTALL_RC=$?
if [ ${S1_INSTALL_RC} -ne 0 ]; then
  { echo "probe=npm install @opensourceclaw/claw-mem@${V7_VERSION}"; cat "${S1_LOG}"; } >> "${UN_NET}"
  RESULT_S1="FAIL (install v7.12.1 failed rc=${S1_INSTALL_RC}; see ${S1_LOG})"
  finish 1
  exit 1
fi
V7_VER="$(node "${HELPERS}/pkg-version.js" "${ENV_V7}" 2>/dev/null || true)"
if [ "${V7_VER}" != "${V7_VERSION}" ]; then
  RESULT_S1="FAIL (installed v7 package version=${V7_VER:-<unreadable>} != ${V7_VERSION})"
  finish 1
  exit 1
fi
RESULT_S1="PASS (latest=${LATEST}; installed @opensourceclaw/claw-mem@${V7_VER}; logs ${S1_LOG} ${DIST_FILE})"

# ── STEP 2: prepare rc.3 artifact and write real data ──────────────────────
S2_LOG="${OUT_DIR}/step2-write-rc3.log"
RC3_INSTALL_SPEC="${RC3_SPEC}"
if [ "${RC3_SPEC}" = "local" ]; then
  {
    echo "+ (cd ${REPO_ROOT} && npm run build)"
    (cd "${REPO_ROOT}" && npm run build)
    echo "+ npm pack --pack-destination ${OUT_DIR}/artifacts"
    (cd "${REPO_ROOT}" && npm pack --pack-destination "${OUT_DIR}/artifacts" --silent)
  } > "${S2_LOG}" 2>&1
  PACK_RC=$?
  if [ ${PACK_RC} -ne 0 ]; then
    { echo "probe=local rc.3 build/pack failed"; cat "${S2_LOG}"; } >> "${UN_NET}"
    RESULT_S2="FAIL (local rc.3 build/pack failed rc=${PACK_RC}; see ${S2_LOG})"
    finish 1
    exit 1
  fi
  TARBALL="$(ls -t "${OUT_DIR}/artifacts"/*.tgz 2>/dev/null | head -1 || true)"
  if [ -z "${TARBALL}" ]; then
    RESULT_S2="FAIL (npm pack produced no tarball in ${OUT_DIR}/artifacts)"
    finish 1
    exit 1
  fi
  RC3_INSTALL_SPEC="${TARBALL}"
fi
mkdir -p "${ENV_RC3}"
(
  cd "${ENV_RC3}" || exit 1
  [ -f package.json ] || npm init -y >/dev/null 2>&1
  echo "+ npm install ${RC3_INSTALL_SPEC}"
  npm install --no-audit --no-fund --loglevel=error "${RC3_INSTALL_SPEC}"
) >> "${S2_LOG}" 2>&1
S2_INSTALL_RC=$?
if [ ${S2_INSTALL_RC} -ne 0 ]; then
  { echo "probe=npm install ${RC3_INSTALL_SPEC}"; tail -60 "${S2_LOG}"; } >> "${UN_NET}"
  { echo "probe=rc3 artifact resolution ${RC3_INSTALL_SPEC}"; tail -60 "${S2_LOG}"; } >> "${UN_NPM}"
  RESULT_S2="FAIL (install rc.3 artifact failed rc=${S2_INSTALL_RC}; see ${S2_LOG})"
  finish 1
  exit 1
fi
RC3_VER="$(node "${HELPERS}/pkg-version.js" "${ENV_RC3}" 2>/dev/null || true)"
SEED_JSON="${OUT_DIR}/step2-seed.json"
node "${HELPERS}/rc3-write.js" "${ENV_RC3}" "${WS}" "${SEED_JSON}" >> "${S2_LOG}" 2>&1
WRITE_RC=$?
if [ ${WRITE_RC} -ne 0 ]; then
  RESULT_S2="FAIL (rc.3 write leg failed rc=${WRITE_RC}; see ${S2_LOG})"
  finish 1
  exit 1
fi
mkdir -p "${BACKUP_DIR}"
cp -R "${WS}/." "${BACKUP_DIR}/"
( cd "${WS}" && find . -type f -print | sort | while read -r f; do shasum -a 256 "$f"; done ) > "${OUT_DIR}/step2-workspace-sha256.txt" 2>&1
node "${HELPERS}/envelope-dump.js" "${WS}" "${OUT_DIR}/step3-envelopes-before.json" >> "${S2_LOG}" 2>&1
if [ ! -s "${OUT_DIR}/step3-envelopes-before.json" ]; then
  RESULT_S2="FAIL (rc.3 write produced no _clawmem_* envelope evidence; see ${S2_LOG})"
  finish 1
  exit 1
fi
RESULT_S2="PASS (rc.3 version=${RC3_VER}; wrote 2 records incl facts+bitemporal; backup=${BACKUP_DIR}; seed=${SEED_JSON})"

# ── STEP 3a: v7.12.1 read leg on rc.3-written workspace ────────────────────
S3A_LOG="${OUT_DIR}/step3a-v7-read.log"
S3A_JSON="${OUT_DIR}/step3a-read.json"
node "${HELPERS}/v7-leg.js" "${ENV_V7}" "${WS}" read "${SEED_JSON}" "${S3A_JSON}" > "${S3A_LOG}" 2>&1
S3A_RC=$?
if [ ${S3A_RC} -ne 0 ]; then
  if grep -qiE "unknown|facts|f-fact|malformed|parse|invalid|reject" "${S3A_LOG}" 2>/dev/null; then
    RESULT_S3A="FAIL (HONEST-RED-A: v7.12.1 strict-rejected rc.3-written data; expected possible outcome, not papered over; see ${S3A_LOG})"
  else
    RESULT_S3A="FAIL (v7.12.1 read leg failed rc=${S3A_RC}; see ${S3A_LOG})"
  fi
else
  RESULT_S3A="PASS (v7.12.1 reads rc.3-written records; old fields intact; unknown _clawmem_* keys not destructive; logs ${S3A_LOG} ${S3A_JSON})"
fi

# ── STEP 3b: v7 write-back roundtrip + envelope cmp/hash ───────────────────
S3B_LOG="${OUT_DIR}/step3b-v7-writeback.log"
S3B_JSON="${OUT_DIR}/step3b-write-back.json"
S3B_CMP_JSON="${OUT_DIR}/step3b-envelope-compare.json"
if [ ${S3A_RC} -eq 0 ]; then
  node "${HELPERS}/v7-leg.js" "${ENV_V7}" "${WS}" write "${SEED_JSON}" "${S3B_JSON}" > "${S3B_LOG}" 2>&1
  S3B_RC=$?
  if [ ${S3B_RC} -ne 0 ]; then
    RESULT_S3B="FAIL (v7.12.1 write-back leg failed rc=${S3B_RC}; see ${S3B_LOG})"
  else
    node "${HELPERS}/envelope-dump.js" "${WS}" "${OUT_DIR}/step3-envelopes-after.json" >> "${S3B_LOG}" 2>&1
    node "${HELPERS}/compare-envelopes.js" "${OUT_DIR}/step3-envelopes-before.json" "${OUT_DIR}/step3-envelopes-after.json" "${S3B_CMP_JSON}" >> "${S3B_LOG}" 2>&1
    CMP_RC=$?
    if [ ${CMP_RC} -ne 0 ]; then
      RESULT_S3B="FAIL (BLOCKER: v7 write-back lost/corrupted unknown _clawmem_* envelope keys; see ${S3B_CMP_JSON} ${S3B_LOG})"
    else
      RESULT_S3B="PASS (v7 write-back roundtrip; _clawmem_facts/_clawmem_* envelopes byte-identical; see ${S3B_CMP_JSON})"
    fi
  fi
else
  RESULT_S3B="FAIL (SKIPPED-BLOCKED-BY-3a: v7 read leg failed first; no write-back possible)"
fi

# ── STEP 4: migration script reverse leg (--write backup -> --rollback cmp) ─
S4_LOG="${OUT_DIR}/step4-migrate-rollback.log"
S4_WS="${OUT_DIR}/step4-workspace"
S4_BACKUP="${OUT_DIR}/step4-backup"
rm -rf "${S4_WS}" "${S4_BACKUP}"
mkdir -p "${S4_WS}/memory"
cp "${REPO_ROOT}/tests/fixtures/v7-daily-sample.md" "${S4_WS}/memory/2026-01-15.md"
cp "${S4_WS}/memory/2026-01-15.md" "${OUT_DIR}/step4-original.md"
TS_NODE_BIN="${REPO_ROOT}/node_modules/.bin/ts-node"
if [ ! -x "${TS_NODE_BIN}" ]; then
  TS_NODE_BIN="$(command -v ts-node || true)"
fi
if [ -z "${TS_NODE_BIN}" ]; then
  RESULT_S4="FAIL (ts-node not found; cannot run scripts/migrate-bitemporal.ts)"
else
  {
    echo "+ migrate-bitemporal.ts --write --workspace ${S4_WS} --backup-dir ${S4_BACKUP}"
    "${TS_NODE_BIN}" --transpile-only "${REPO_ROOT}/scripts/migrate-bitemporal.ts" --write --workspace "${S4_WS}" --backup-dir "${S4_BACKUP}"
    echo "+ migrate-bitemporal.ts --rollback ${S4_BACKUP} --workspace ${S4_WS}"
    "${TS_NODE_BIN}" --transpile-only "${REPO_ROOT}/scripts/migrate-bitemporal.ts" --rollback "${S4_BACKUP}" --workspace "${S4_WS}"
  } > "${S4_LOG}" 2>&1
  S4_RC=$?
  if [ ${S4_RC} -ne 0 ]; then
    RESULT_S4="FAIL (migrate-bitemporal write/rollback failed rc=${S4_RC}; see ${S4_LOG})"
  else
    node "${OUT_DIR}/helpers/envelope-dump.js" "${S4_WS}" "${OUT_DIR}/step4-restored-envelopes.json" >> "${S4_LOG}" 2>&1
    if cmp -s "${OUT_DIR}/step4-original.md" "${S4_WS}/memory/2026-01-15.md" \
       && cmp -s "${OUT_DIR}/step4-original.md" "${S4_BACKUP}/memory/2026-01-15.md"; then
      RESULT_S4="PASS (migrate --write backup then --rollback restored v7 fixture byte-identical via cmp; see ${S4_LOG})"
    else
      RESULT_S4="FAIL (BLOCKER: rollback restored file != original/backup byte-for-byte; see ${S4_LOG})"
    fi
  fi
fi

# ── STEP 5: forward again (v7-written data -> rc.3 installs + writes) ──────
S5_LOG="${OUT_DIR}/step5-forward-rc3.log"
S5_WS="${OUT_DIR}/step5-workspace"
rm -rf "${S5_WS}" "${ENV_FWD}"
mkdir -p "${S5_WS}" "${ENV_FWD}"
cp -R "${WS}/." "${S5_WS}/"
(
  cd "${ENV_FWD}" || exit 1
  [ -f package.json ] || npm init -y >/dev/null 2>&1
  echo "+ npm install ${RC3_INSTALL_SPEC}"
  npm install --no-audit --no-fund --loglevel=error "${RC3_INSTALL_SPEC}"
  node "${HELPERS}/rc3-forward-write.js" "${ENV_FWD}" "${S5_WS}" "${OUT_DIR}/step5-forward.json" "${SEED_JSON}"
) > "${S5_LOG}" 2>&1
S5_RC=$?
if [ ${S5_RC} -ne 0 ]; then
  RESULT_S5="FAIL (forward rc.3 write/read after v7 roundtrip failed rc=${S5_RC}; see ${S5_LOG})"
else
  RESULT_S5="PASS (re-installed rc.3 can still write and read pre-existing records after v7 roundtrip; see ${S5_LOG})"
fi

# ── final verdict ──────────────────────────────────────────────────────────
OVERALL=0
for r in "${RESULT_S1}" "${RESULT_S2}" "${RESULT_S3A}" "${RESULT_S3B}" "${RESULT_S4}" "${RESULT_S5}"; do
  case "${r}" in PASS*) ;; *) OVERALL=1 ;; esac
done
finish "${OVERALL}"
exit "${OVERALL}"
