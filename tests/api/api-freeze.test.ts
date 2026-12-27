/**
 * rc.1 API freeze (T6) — Z1 semantic match + Z2 byte lock (design §5, §8).
 *
 * Frozen surface: bridge action names (68), plugin tools + parameter KEY sets
 * (22), and runtime exports of src/index.ts (86). Parameter/return TYPES,
 * optionality and nested shapes are deliberately NOT frozen (Vision V-3 / Q4).
 *
 * UNFREEZE PROCEDURE — from rc.1 to GA, changing this snapshot (or the surface
 * it locks) requires an ADR + Peter's approval (design §5). Both the snapshot
 * and the sha256 constant below must change in the same commit: the double
 * edit is the deliberate act.
 *
 * Regenerate with `node scripts/gen-api-freeze.ts` (idempotent on one tree).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { createHash } from "crypto";
import plugin from "../../openclaw_plugin/index";
import { resetMemoryManager } from "../../src/memory_manager.js";

interface RegisteredTool {
  name: string;
  parameters?: any;
  execute: (id: string, params: any) => Promise<any>;
}

const SNAPSHOT_PATH = path.resolve(__dirname, "../fixtures/api-freeze.snapshot.json");

/** Byte lock of the committed snapshot (shasum -a 256 after generation). */
const SNAPSHOT_SHA256 = "d3ec4339805d0ea864e02aefd14a3a88197cf34d9c046bf5d451946c7a0a6c5b";

interface ApiFreezeSnapshot {
  capturedFrom: string;
  bridgeActions: string[];
  tools: Array<{ name: string; paramKeys: string[] }>;
  indexExports: string[];
}

function loadSnapshot(): ApiFreezeSnapshot {
  return JSON.parse(fs.readFileSync(SNAPSHOT_PATH, "utf-8")) as ApiFreezeSnapshot;
}

/** Same harness as tests/plugin/navigation-tools.test.ts (registerTool → Map). */
function registerPlugin(tmpDir: string): Map<string, RegisteredTool> {
  const tools = new Map<string, RegisteredTool>();
  const api = {
    pluginConfig: { workspaceDir: tmpDir },
    config: { workspaceDir: tmpDir },
    logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    on: () => {},
    registerTool: (tool: RegisteredTool) => tools.set(tool.name, tool),
    registerService: () => {},
    registerMemoryCapability: () => {},
  };
  (plugin as any).register(api);
  return tools;
}

/** Same extraction as scripts/gen-api-freeze.ts (source regex, unique, sorted). */
function scanBridgeActions(): string[] {
  const source = fs.readFileSync(path.resolve(__dirname, "../../src/bridge.ts"), "utf-8");
  const actions = new Set<string>();
  // `[^"]+` covers dotted actions (system.health / stats / integrityCheck);
  // a narrower class would leave them outside the freeze (T6 errata).
  for (const match of source.matchAll(/case "([^"]+)":/g)) actions.add(match[1]);
  return [...actions].sort();
}

describe("rc.1 API freeze", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-api-freeze-test-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  it("Z1: live surface matches the committed snapshot (actions, tool param keys, exports)", async () => {
    const snapshot = loadSnapshot();
    const tools = registerPlugin(tmpDir);

    const actual = {
      bridgeActions: scanBridgeActions(),
      tools: [...tools.keys()].sort().map((name) => ({
        name,
        paramKeys: Object.keys(tools.get(name)!.parameters?.properties ?? {}).sort(),
      })),
      indexExports: Object.keys(await import("../../src/index.js")).sort(),
    };

    expect(actual).toEqual({
      bridgeActions: snapshot.bridgeActions,
      tools: snapshot.tools,
      indexExports: snapshot.indexExports,
    });
  });

  it("Z2: snapshot bytes are locked by sha256", () => {
    const bytes = fs.readFileSync(SNAPSHOT_PATH);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(SNAPSHOT_SHA256);
  });
});
