// claw-mem — release-notes structure gate tests (2026-12-24)
//
// The gate exists because rc.3 notes drifted from the rc.1/rc.2 skeleton and
// no CI check noticed. These tests pin the gate itself: real notes files and
// TEMPLATE.md must pass; each rule failure must be fatal with no release.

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-mem-sgate-"));
  const file = path.join(dir, name);
  fs.writeFileSync(file, body, "utf-8");
  return file;
}

describe("check-release-structure.mjs — real notes files", () => {
  for (const tag of ["v8.0.0-rc.1", "v8.0.0-rc.2", "v8.0.0-rc.3"]) {
    it(`passes ${tag}.md`, () => {
      const result = run(path.join(NOTES_DIR, `${tag}.md`));
      expect(result.status, result.out).toBe(0);
    });
  }

  it("passes TEMPLATE.md", () => {
    const result = run(path.join(NOTES_DIR, "TEMPLATE.md"));
    expect(result.status, result.out).toBe(0);
  });
});

describe("check-release-structure.mjs — rule failures are fatal", () => {
  const good = [
    "# claw-mem v9.0.0 — Good",
    "",
    "## Highlights",
    "- ok",
    "## Changes",
    "### Topic (`src/x.ts`)",
    "ok",
    "## Tests",
    "ok",
    "## Upgrade Notes",
    "ok",
  ].join("\n");

  it("rejects missing H1", () => {
    const f = scratch("v9.0.0.md", good.replace("# claw-mem v9.0.0 — Good", "## Highlights"));
    expect(run(f).status).toBe(1);
  });

  it("rejects H1 without the tag", () => {
    const f = scratch("v9.0.0.md", good.replace("— Good", "— Good"));
    expect(run(f).status).toBe(0); // sanity: positive case
    const bad = scratch("v9.1.0.md", good);
    expect(run(bad).status).toBe(1);
  });

  it("rejects missing core section (Tests)", () => {
    const f = scratch("v9.0.0.md", good.replace("## Tests\nok\n", ""));
    expect(run(f).status).toBe(1);
  });

  it("rejects out-of-order sections (Tests before Changes)", () => {
    const f = scratch(
      "v9.0.0.md",
      good.replace(
        "## Changes\n### Topic (`src/x.ts`)\nok\n## Tests\nok\n",
        "## Tests\nok\n## Changes\n### Topic (`src/x.ts`)\nok\n",
      ),
    );
    expect(run(f).status).toBe(1);
  });

  it("rejects extra H2 after Upgrade Notes", () => {
    const f = scratch("v9.0.0.md", `${good}\n## Appendix\nmore`);
    expect(run(f).status).toBe(1);
  });

  it("ignores headings inside fenced code blocks", () => {
    const fenced = good.replace(
      "## Upgrade Notes\nok",
      "## Upgrade Notes\nok\n\n```md\n# not an h1\n## Not counted\n```",
    );
    const f = scratch("v9.0.0.md", fenced);
    expect(run(f).status, run(f).out).toBe(0);
  });
});
