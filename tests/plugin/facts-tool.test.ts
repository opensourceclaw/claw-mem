// v8.0.0-rc.1 (T5) — memory_facts_query tool: existence, residency (not behind
// the navigation switch), write→query round trip, empty guard. Real plugin
// registration + real manager on a temp workspace; no mocks.
// Design: rc.1-design.md §3.7 / §5; Vision Q3 (plugin tool alongside the
// bridge action).

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import plugin from "../../openclaw_plugin/index";
import { getMemoryManager, resetMemoryManager, type MemoryManager } from "../../src/memory_manager.js";

interface RegisteredTool {
  name: string;
  parameters?: any;
  execute: (id: string, params: any) => Promise<any>;
}

function registerPlugin(tmpDir: string, pluginConfig: Record<string, unknown> = {}): Map<string, RegisteredTool> {
  const tools = new Map<string, RegisteredTool>();
  const api = {
    pluginConfig: { workspaceDir: tmpDir, ...pluginConfig },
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

async function call(tools: Map<string, RegisteredTool>, name: string, params: any = {}): Promise<any> {
  const result = await tools.get(name)!.execute("id", params);
  return JSON.parse(result.content[0].text);
}

describe("memory_facts_query tool (rc.1 T5)", () => {
  let tmpDir: string;
  let manager: MemoryManager;
  let tools: Map<string, RegisteredTool>;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-facts-tool-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
    tools = registerPlugin(tmpDir);
    manager = getMemoryManager();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  it("1: registered by default", () => {
    expect(tools.has("memory_facts_query")).toBe(true);
  });

  it("2: resident group — survives tools.navigation=false", () => {
    const disabled = registerPlugin(tmpDir, { tools: { navigation: false } });
    expect(disabled.has("memory_facts_query")).toBe(true);
    // The navigation-only tools are still gated off.
    expect(disabled.has("memory_list")).toBe(false);
  });

  it("3: write → query round trip returns one fact with a 12-hex factId", async () => {
    expect(
      manager.store("paul lives in shanghai", "episodic", [], {}, {
        facts: [{ subject: "paul", predicate: "lives_in", object: "shanghai" }],
      }),
    ).toBe(true);

    const out = await call(tools, "memory_facts_query", { subject: "paul" });
    expect(out.ok).toBe(true);
    expect(out.matched).toBe(1);
    expect(out.facts).toHaveLength(1);
    expect(out.facts[0].factId).toMatch(/^[0-9a-f]{12}$/);
    expect(out.facts[0]).toMatchObject({
      subject: "paul",
      predicate: "lives_in",
      object: "shanghai",
    });
  });

  it("4: empty guard comes back as a result, not a tool-level error", async () => {
    const out = await call(tools, "memory_facts_query", {});
    expect(out.ok).toBe(false);
    expect(out.ruleId).toBe("f-query-empty");
    expect(out.error).toBeUndefined();
  });
});
