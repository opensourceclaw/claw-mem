// v8.0.0-beta.2 (bi-temporal) — S3: lazy backfill on read (design §2.5).
// Legacy (pre-beta.2) records expose recorded_at = created_at and
// valid_from = eventTime ?? created_at without rewriting stored files.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { MemoryManager, resetMemoryManager } from "../../src/memory_manager.js";

describe("bi-temporal S3 — lazy backfill on read", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-bitemporal-s3-"));
    fs.writeFileSync(
      path.join(tmpDir, "MEMORY.md"),
      [
        "# MEMORY.md",
        "",
        "<!-- Core Memory - Permanent Storage -->",
        "",
        "<!-- tags: preference, pref:theme; id: legacy-pref; pref_key: theme -->",
        "dark <!-- ts:2026-12-01T00:00:00.000Z -->",
        "",
      ].join("\n"),
      "utf-8",
    );
    fs.mkdirSync(path.join(tmpDir, "memory"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, "memory", "2026-12-01.md"),
      [
        "<!-- tags: legacy; id: legacy-note; _clawmem_event_time: 2026-11-30 -->",
        "old note <!-- ts:2026-12-01T01:00:00.000Z -->",
        "",
      ].join("\n"),
      "utf-8",
    );
    resetMemoryManager();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetMemoryManager();
  });

  it("derives recorded_at and valid_from for an unstamped legacy record", () => {
    const manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
    const got = manager.getMemoryById("legacy-note");
    expect(got).not.toBeNull();
    expect(got!.recorded_at).toBe("2026-12-01T01:00:00.000Z");
    expect(got!.valid_from).toBe("2026-11-30"); // eventTime wins over created_at
  });

  it("queryAsOf sees legacy records through the derived axes", () => {
    const manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
    const at = new Date("2026-12-01T00:30:00.000Z").toISOString();
    const result = manager.queryAsOf(at, new Date().toISOString());
    expect(result).not.toBeNull();
    const texts = result!.map((r) => r.text);
    expect(texts).toContain("dark");
    expect(texts).toContain("old note");
  });

  it("derive valid_from from created_at when eventTime is absent", () => {
    const manager = new MemoryManager({ workspace: tmpDir, autoDetect: false });
    const got = manager.getMemoryById("legacy-pref");
    expect(got).not.toBeNull();
    expect(got!.recorded_at).toBe("2026-12-01T00:00:00.000Z");
    expect(got!.valid_from).toBe("2026-12-01T00:00:00.000Z");
  });
});
