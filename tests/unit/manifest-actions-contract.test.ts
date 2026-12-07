// v8.0.0-rc.2 (V8 plan 1.6, design §4.2 #3 / V-8) — the manifest `actions`
// contract documents the BRIDGE action set (the reachable plugin protocol
// face), not the manager's public methods. The count assertion is derived
// from src/bridge.ts itself so the manifest can never silently drift from
// the code: any added/removed/rename case flips this test red.
// rc.1 froze the API: rc.2 documents the face, it does NOT extend it.

import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

describe("manifest actions ↔ bridge switch cases (frozen-face contract)", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const root = path.join(here, "..", "..");

  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, "openclaw.plugin.json"), "utf-8"),
  );
  const bridgeSrc = fs.readFileSync(path.join(root, "src", "bridge.ts"), "utf-8");
  const caseNames = [...bridgeSrc.matchAll(/case "([^"]+)":/g)].map((m) => m[1]);

  it("manifest declares an actions array matching the bridge case set exactly", () => {
    const actions: unknown = manifest.contracts?.actions;
    expect(Array.isArray(actions)).toBe(true);
    const declared = actions as string[];
    // Same members, same order as the switch (order = the contract document's
    // stable presentation; set equality is the hard contract).
    expect(declared).toEqual(caseNames);
    // No duplicates.
    expect(new Set(declared).size).toBe(declared.length);
  });

  it("the frozen rc.1 face: exactly 68 bridge actions, zero added at rc.2", () => {
    // 68 = the full handleRequest switch at baseline 1ef6c1e6 (v8.0.0-rc.1).
    // The design's "65" was a counting-scope note (see receipt); the code
    // count is the authority and rc.2 adds nothing. If this number moves,
    // the rc.1 API freeze has been violated — stop and escalate.
    expect(caseNames.length).toBe(68);
    expect(manifest.contracts.actions.length).toBe(68);
  });
});
