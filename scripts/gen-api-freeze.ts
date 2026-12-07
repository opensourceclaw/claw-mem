#!/usr/bin/env node
/**
 * rc.1 (T6): generate tests/fixtures/api-freeze.snapshot.json — the frozen
 * public surface (bridge actions / plugin tools + parameter keys / index
 * exports). Run with `node scripts/gen-api-freeze.ts`; idempotent on one tree.
 *
 * Node 24 strips this entry's TS types. The source tree uses NodeNext-style
 * "./x.js" specifiers that do not exist on disk (only "./x.ts" does), so a
 * registerHooks fallback maps them before ts-node/register compiles the .ts
 * modules to CommonJS for require().
 *
 * Freeze scope (Vision V-3 / Q4): names + per-tool parameter KEYS only —
 * parameter/return TYPES, optionality and nested shapes are NOT frozen.
 */

const { registerHooks } = require("node:module");
registerHooks({
  resolve(specifier: string, context: unknown, nextResolve: (s: string, c: unknown) => unknown) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (typeof specifier === "string" && specifier.endsWith(".js")) {
        try {
          return nextResolve(specifier.slice(0, -3) + ".ts", context);
        } catch {
          /* fall through to the original error */
        }
      }
      throw err;
    }
  },
});
require("ts-node/register");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const SNAPSHOT_PATH = path.join(ROOT, "tests", "fixtures", "api-freeze.snapshot.json");

/**
 * Bridge action names: every `case "<name>":` label in the source, unique +
 * sorted. The name class is `[^"]+` (not `[a-z_]+`) so dotted actions
 * (`system.health`, `system.stats`, `system.integrityCheck`) are frozen too —
 * a narrower class silently left a backdoor in the freeze surface (T6 errata).
 */
function bridgeActions(): string[] {
  const source = fs.readFileSync(path.join(ROOT, "src", "bridge.ts"), "utf-8");
  const actions = new Set<string>();
  for (const match of source.matchAll(/case "([^"]+)":/g)) actions.add(match[1]);
  return [...actions].sort();
}

/**
 * Plugin tool table via the same harness the navigation-tools test uses
 * (`(plugin as any).register(api)` with registerTool collecting into a Map).
 * paramKeys reads `tool.parameters.properties` — the accessor already proven
 * by the existing green test on memory_store.metadata.
 */
function pluginTools(): Array<{ name: string; paramKeys: string[] }> {
  const pluginModule = require(path.join(ROOT, "src", "plugin.ts"));
  const plugin = pluginModule.default ?? pluginModule;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-api-freeze-"));
  try {
    const tools = new Map<string, any>();
    const api = {
      pluginConfig: { workspaceDir: tmpDir },
      config: { workspaceDir: tmpDir },
      logger: { info() {}, warn() {}, error() {}, debug() {} },
      on() {},
      registerTool(tool: { name: string; parameters?: any }) {
        tools.set(tool.name, tool);
      },
      registerService() {},
      registerMemoryCapability() {},
    };
    (plugin as any).register(api);
    return [...tools.keys()].sort().map((name) => ({
      name,
      paramKeys: Object.keys(tools.get(name)?.parameters?.properties ?? {}).sort(),
    }));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/** Runtime exports of src/index.ts, sorted (same surface as ESM namespace). */
function indexExports(): string[] {
  const indexModule = require(path.join(ROOT, "src", "index.ts"));
  return Object.keys(indexModule).sort();
}

/** Absolute /usr/bin/git: the PATH git is a broken agent shim on this host. */
function headSha(): string {
  return execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf-8" }).trim();
}

const snapshot = {
  capturedFrom: headSha(),
  bridgeActions: bridgeActions(),
  tools: pluginTools(),
  indexExports: indexExports(),
};
fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(snapshot, null, 2) + "\n", "utf-8");
console.log(
  `wrote ${path.relative(ROOT, SNAPSHOT_PATH)} ` +
    `(${snapshot.bridgeActions.length} actions, ${snapshot.tools.length} tools, ${snapshot.indexExports.length} exports)`,
);
process.exit(0);
