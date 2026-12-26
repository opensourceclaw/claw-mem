// Copyright 2026 Peter Cheng
// Licensed under the Apache License, Version 2.0
//
// GHAS Code Scanning alert #17 (js/polynomial-redos): linear-time backtick
// stripping replaces the `/^`+|`+$/` and `/^```(json)?|```$/` regexes.
// Behavior-equivalence tests pin the old semantics (incl. `json` fence tag).

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { performance } from "perf_hooks";
import { stripBackticks, stripCodeFence } from "../../src/utils/backticks.js";
import { parseCardIntentText } from "../../src/storage/error-pattern-card/parse.js";
import { MemoryManager, resetMemoryManager } from "../../src/memory_manager.js";

const LEGACY_BACKTICKS = (s: string): string => s.replace(/^`+|`+$/g, "");
const LEGACY_FENCE = (s: string): string => s.replace(/^```(json)?|```$/g, "");

describe("stripBackticks — alert #17 linear replacement", () => {
  it("matches the legacy regex on empty / mixed / all-backtick inputs", () => {
    const cases = [
      "",
      "plain-id",
      "`session-1`",
      "``double``",
      "```triple```",
      "`leading only",
      "trailing only`",
      "``",
      "`a``b`",
      "```",
      "````",
      "``````",
      "`".repeat(7) + "x" + "`".repeat(2),
      "no`interior`touch",
    ];
    for (const input of cases) {
      expect(stripBackticks(input), JSON.stringify(input)).toBe(LEGACY_BACKTICKS(input));
    }
  });

  it("strips leading + trailing mixed runs", () => {
    expect(stripBackticks("```ref/md```")).toBe("ref/md");
    expect(stripBackticks("`` memory/2026-11-15.md ``")).toBe(" memory/2026-11-15.md ");
  });

  it("handles >=10k backticks in linear time (<50ms regression sentinel)", () => {
    const long = "`".repeat(12_000) + "payload" + "`".repeat(12_000);
    const t0 = performance.now();
    const out = stripBackticks(long);
    const ms = performance.now() - t0;
    expect(out).toBe("payload");
    expect(ms).toBeLessThan(50);

    const all = "`".repeat(20_000);
    const t1 = performance.now();
    expect(stripBackticks(all)).toBe("");
    expect(performance.now() - t1).toBeLessThan(50);
  });
});

describe("stripCodeFence — parse.ts equivalence (```json semantics preserved)", () => {
  it("matches the legacy regex across fence shapes", () => {
    const cases = [
      '{"a":1}',
      '```json\n{"a":1}\n```',
      '```\n{"a":1}\n```',
      '```{"a":1}```',
      '```json{"a":1}```',
      '```JSON\n{"a":1}\n```',
      "```json",
      "```",
      "````json\n{\"a\":1}\n````",
      "```json```",
      "``````",
    ];
    for (const input of cases) {
      expect(stripCodeFence(input), JSON.stringify(input)).toBe(LEGACY_FENCE(input));
    }
  });

  it("parseCardIntentText still accepts ```json and ``` fenced payloads", () => {
    const body =
      '{"trigger":"t","symptom":"s","rootCauseCategory":"skill-defect","resolution":"a long enough resolution text for this card"}';
    expect(parseCardIntentText(`error pattern: \`\`\`json\n${body}\n\`\`\``).kind).toBe("card");
    expect(parseCardIntentText(`error pattern: \`\`\`\n${body}\n\`\`\``).kind).toBe("card");
    expect(parseCardIntentText(`error pattern: ${body}`).kind).toBe("card");
  });
});

describe("MemoryManager backtick refs — behavior preserved, linear time", () => {
  let tmpDir: string;
  let manager: MemoryManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-redos-"));
    fs.writeFileSync(path.join(tmpDir, "MEMORY.md"), "# MEMORY.md\n\n", "utf-8");
    resetMemoryManager();
    manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
    manager.startTranscriptSession("session-evidence-1", "api");
    manager.appendTranscriptMessage({
      role: "user",
      content: "Peter said dark mode is preferred.",
      timestamp: "2026-11-15T10:00:00.000Z",
    });
    manager.endTranscriptSession();
    fs.mkdirSync(path.join(tmpDir, "memory"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "memory", "2026-11-15.md"), "# daily note\n", "utf-8");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  it("resolves backtick-wrapped transcript id and path refs as before", () => {
    const ok = manager.store("Backtick refs still resolve.", "episodic", [], {}, {
      evidence: [{ span: "Backtick refs", sourceRefs: ["`session-evidence-1`", "`memory/2026-11-15.md`"] }],
    });
    expect(ok).toBe(true);
  });

  it("checks a 20k-backtick ref in linear time (<50ms)", () => {
    const ref = "`".repeat(10_000) + "x" + "`".repeat(10_000);
    const t0 = performance.now();
    const resolved = (manager as any)._isResolvableSourceRef(ref);
    const ms = performance.now() - t0;
    expect(resolved).toBe(false);
    expect(ms).toBeLessThan(50);
  });
});
