// claw-mem — release-notes style-arm tests (v8.0.1 C-2)
//
// Covers the style arm added to scripts/check-release-structure.mjs:
//   1. Changes subsection heading path placeholders are fatal.
//   2. Top-level bullet bold-lead ratio < 70% with >= 5 bullets is fatal
//      (fewer than 5 bullets is skipped).
//   3. 6+ consecutive short non-punctuation lines emit a non-blocking warning.
//   4. Existing notes remain compatible (v8.0.0 passes; pre-v8.0.0 legacy
//      notes are grandfathered so there is no retroactive breakage).

import { describe, it, expect } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

const SCRIPT = path.resolve(__dirname, "../../scripts/check-release-structure.mjs");
const NOTES_DIR = path.resolve(__dirname, "../../release-notes");

function run(file: string): { status: number | null; out: string } {
  const r = spawnSync(process.execPath, [SCRIPT, "--file", file], {
    encoding: "utf-8",
  });
  return { status: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

function scratch(name: string, body: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-sgate-style-"));
  const file = path.join(dir, name);
  fs.writeFileSync(file, body, "utf-8");
  return file;
}

function notes(opts: {
  changeHeading?: string;
  bullets?: string[];
  extraBody?: string[];
} = {}): string {
  const bullets = opts.bullets ?? [
    "**One** — first.",
    "**Two** — second.",
  ];
  return [
    "# claw-mem sample — Style test",
    "",
    "> **Scope**: style test fixture.",
    "",
    "## Highlights",
    "",
    ...bullets.map((b) => `- ${b}`),
    "",
    "## Changes",
    "",
    `### Topic one (${opts.changeHeading ?? "src/x.ts"})`,
    "",
    ...(opts.extraBody ?? ["Body."]),
    "",
    "## Tests",
    "",
    "- **Tests** — pass.",
    "",
    "## Upgrade Notes",
    "",
    "- **Upgrade** — pass.",
    "",
  ].join("\n");
}

describe("release-notes style arm — placeholders", () => {
  it("rejects src/... placeholder in a Changes subsection heading", () => {
    const f = scratch("sample-placeholder.md", notes({ changeHeading: "src/..." }));
    const r = run(f);
    expect(r.status).toBe(1);
    expect(r.out).toContain("placeholder");
  });

  it("rejects tests/... placeholder in a Changes subsection heading", () => {
    const f = scratch("sample-placeholder-tests.md", notes({ changeHeading: "src/x.ts, tests/..." }));
    const r = run(f);
    expect(r.status).toBe(1);
    expect(r.out).toContain("placeholder");
  });

  it("rejects REPLACE-WITH-REAL-PATHS from the template", () => {
    const f = scratch("sample-replace.md", notes({ changeHeading: "REPLACE-WITH-REAL-PATHS" }));
    const r = run(f);
    expect(r.status).toBe(1);
    expect(r.out).toContain("placeholder");
  });
});

describe("release-notes style arm — bold-lead ratio", () => {
  it("rejects >=5 bullets when bold-lead ratio is <70%", () => {
    const f = scratch(
      "sample-lowbold.md",
      notes({
        bullets: [
          "plain one.",
          "plain two.",
          "plain three.",
          "plain four.",
          "**Bold one** — bold.",
        ],
      }),
    );
    const r = run(f);
    expect(r.status).toBe(1);
    expect(r.out).toContain("bold-lead");
  });

  it("skips the ratio rule when there are fewer than 5 top-level bullets", () => {
    // 2 plain Highlights bullets + 1 Tests + 1 Upgrade = 4 total (<5).
    const f = scratch(
      "sample-fewbullets.md",
      notes({ bullets: ["plain one.", "plain two."] }),
    );
    const r = run(f);
    expect(r.status, r.out).toBe(0);
  });

  it("accepts >=5 bullets when bold-lead ratio is >=70%", () => {
    const f = scratch(
      "sample-bold.md",
      notes({
        bullets: [
          "**One** — first.",
          "**Two** — second.",
          "**Three** — third.",
          "**Four** — fourth.",
          "plain fifth.",
        ],
      }),
    );
    const r = run(f);
    expect(r.status, r.out).toBe(0);
  });
});

describe("release-notes style arm — hard-wrap heuristic (warning only)", () => {
  it("emits a warning but exits 0 for 6+ consecutive short non-punctuation lines", () => {
    const shortLines = [
      "short prose line one without a closing mark",
      "short prose line two without a closing mark",
      "short prose line three without a closing mark",
      "short prose line four without a closing mark",
      "short prose line five without a closing mark",
      "short prose line six without a closing mark",
      "short prose line seven without a closing mark",
    ];
    const f = scratch("sample-wrap.md", notes({ extraBody: shortLines }));
    const r = run(f);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("warning");
  });
});

describe("release-notes style arm — compatibility with existing notes", () => {
  it("passes the v8.0.0 GA notes as a positive style example", () => {
    const r = run(path.join(NOTES_DIR, "v8.0.0.md"));
    expect(r.status, r.out).toBe(0);
  });

  it("grandfathers legacy pre-v8.0.0 notes (v7.12.1.md) without retroactive failures", () => {
    const r = run(path.join(NOTES_DIR, "v7.12.1.md"));
    expect(r.status, r.out).toBe(0);
  });
});
