/**
 * Synthetic memory-benchmark smoke tests (retrieval hit@5).
 *
 * Fixtures: `data/convomem`, `data/locomo`, `data/longmemeval` are
 * template-generated synthetic data (see data/README.md) — NOT the official
 * benchmark datasets, and their numbers are NOT comparable with published
 * benchmark results. The official-protocol accuracy runs live in
 * `benchmarks/locomo/` and `benchmarks/longmemeval/` and are what the README
 * reports.
 *
 * What this suite measures: hit@5 — the share of questions whose expected
 * answer string appears in the top-5 episodic memories retrieved for the
 * *question text only*. The gold fact / answer is never part of the query and
 * there is no keyword fallback over stored facts. This is a retrieval smoke
 * metric, not end-to-end answer accuracy: there is no reader model and no
 * official scoring here.
 */

import { describe, it, expect, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MemoryManager } from "../../src/memory_manager";

interface BenchmarkQuestion {
  id?: string;
  test_id?: string;
  scenario?: string;
  category?: string;
  question: string;
  expected?: string;
  answer?: string;
  ground_truth?: string;
  fact?: string;
}

interface BenchmarkFact {
  test_id: string;
  content: string;
  scenario?: string;
  category?: string;
  timestamp?: string;
  created_at?: string;
}

interface ScenarioStats {
  total: number;
  hits: number;
  hitRate: number;
}

interface BenchmarkResult {
  total: number;
  hits: number;
  hitRate: number;
  byScenario: Record<string, ScenarioStats>;
}

const TOP_K = 5;

class BenchmarkRunner {
  private workspace: string;
  private manager: MemoryManager | null = null;

  constructor(workspace: string) {
    this.workspace = workspace;
  }

  async init(): Promise<void> {
    this.manager = new MemoryManager({ workspace: this.workspace, autoDetect: false });
  }

  async loadFacts(factsFile: string): Promise<number> {
    if (!this.manager) throw new Error('Manager not initialized');

    const facts: BenchmarkFact[] = JSON.parse(fs.readFileSync(factsFile, 'utf-8'));

    for (const fact of facts) {
      const content = fact.content || "";
      const scenario = fact.scenario || fact.category || "general";
      this.manager.store(content, "episodic", [scenario], {
        test_id: fact.test_id, timestamp: fact.timestamp || fact.created_at,
      });
    }

    return facts.length;
  }

  async runQuestions(datasetFile: string): Promise<BenchmarkResult> {
    if (!this.manager) throw new Error('Manager not initialized');

    // The index is otherwise built lazily on a timer that a sync test loop
    // never yields to; build it explicitly after all facts are loaded so the
    // retrieval path is deterministic.
    this.manager.buildIndex();

    const questions: BenchmarkQuestion[] = JSON.parse(fs.readFileSync(datasetFile, 'utf-8'));
    const byScenario: Record<string, { total: number; hits: number }> = {};

    for (const q of questions) {
      const scenario = q.scenario || q.category || "general";
      if (!byScenario[scenario]) {
        byScenario[scenario] = { total: 0, hits: 0 };
      }
      byScenario[scenario].total++;

      // Expected answer may live under any of the three fixture field names.
      const expected = q.expected || q.answer || q.ground_truth || "";

      // Retrieve with the question text only — no gold fact / answer in the
      // query, and no fallback that credits a keyword found elsewhere.
      const results = this.manager.search(q.question, "episodic", TOP_K);

      const hit = results.some((result) => {
        const content = String((result as { content?: unknown }).content ?? "");
        return expected !== "" && content.toLowerCase().includes(expected.toLowerCase());
      });
      if (hit) byScenario[scenario].hits++;
    }

    // Calculate totals
    let total = 0;
    let hits = 0;
    const scenarioResults: Record<string, ScenarioStats> = {};

    for (const [scenario, stats] of Object.entries(byScenario)) {
      total += stats.total;
      hits += stats.hits;
      scenarioResults[scenario] = {
        total: stats.total,
        hits: stats.hits,
        hitRate: stats.total > 0 ? (stats.hits / stats.total) * 100 : 0,
      };
    }

    return {
      total,
      hits,
      hitRate: total > 0 ? (hits / total) * 100 : 0,
      byScenario: scenarioResults,
    };
  }

  async cleanup(): Promise<void> {
    if (this.manager) {
      this.manager = null;
    }
  }
}

function makeTempDir(tag: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `claw-mem-benchmark-${tag}-`));
}

describe('Synthetic memory-benchmark smoke tests (retrieval hit@5)', () => {
  const baseDir = path.join(process.cwd(), 'data');

  describe('ConvoMem', () => {
    it('retrieves the expected answer in the top 5', async () => {
      const workspace = makeTempDir('convomem');
      try {
        const runner = new BenchmarkRunner(workspace);
        await runner.init();

        const factsCount = await runner.loadFacts(path.join(baseDir, 'convomem', 'facts.json'));
        console.log(`\n[ConvoMem] Loaded ${factsCount} facts`);

        const result = await runner.runQuestions(path.join(baseDir, 'convomem', 'dataset.json'));
        console.log(`[ConvoMem] Retrieval hit@${TOP_K}: ${result.hits}/${result.total} = ${result.hitRate.toFixed(1)}%`);

        for (const [scenario, stats] of Object.entries(result.byScenario)) {
          console.log(`[ConvoMem] ${scenario}: ${stats.hits}/${stats.total} = ${stats.hitRate.toFixed(1)}%`);
        }

        await runner.cleanup();

        // Regression threshold for the synthetic fixture (measured 41.0% on
        // v8.0.1 with the corrected question-only protocol).
        expect(result.total).toBeGreaterThan(0);
        expect(result.hitRate).toBeGreaterThanOrEqual(35);
      } finally {
        fs.rmSync(workspace, { recursive: true, force: true });
      }
    }, 300000);
  });

  describe('LoCoMo', () => {
    it('retrieves the expected answer in the top 5', async () => {
      const workspace = makeTempDir('locomo');
      try {
        const runner = new BenchmarkRunner(workspace);
        await runner.init();

        const factsCount = await runner.loadFacts(path.join(baseDir, 'locomo', 'facts.json'));
        console.log(`\n[LoCoMo] Loaded ${factsCount} facts`);

        const result = await runner.runQuestions(path.join(baseDir, 'locomo', 'qa_pairs.json'));
        console.log(`[LoCoMo] Retrieval hit@${TOP_K}: ${result.hits}/${result.total} = ${result.hitRate.toFixed(1)}%`);

        for (const [scenario, stats] of Object.entries(result.byScenario)) {
          console.log(`[LoCoMo] ${scenario}: ${stats.hits}/${stats.total} = ${stats.hitRate.toFixed(1)}%`);
        }

        await runner.cleanup();

        // Regression threshold for the synthetic fixture (measured 20.0% on
        // v8.0.1 with the corrected question-only protocol).
        expect(result.total).toBeGreaterThan(0);
        expect(result.hitRate).toBeGreaterThanOrEqual(15);
      } finally {
        fs.rmSync(workspace, { recursive: true, force: true });
      }
    }, 300000);
  });

  describe('LongMemEval', () => {
    it('retrieves the expected answer in the top 5', async () => {
      const workspace = makeTempDir('longmemeval');
      try {
        const runner = new BenchmarkRunner(workspace);
        await runner.init();

        const factsCount = await runner.loadFacts(path.join(baseDir, 'longmemeval', 'facts.json'));
        console.log(`\n[LongMemEval] Loaded ${factsCount} facts`);

        const result = await runner.runQuestions(path.join(baseDir, 'longmemeval', 'test_data.json'));
        console.log(`[LongMemEval] Retrieval hit@${TOP_K}: ${result.hits}/${result.total} = ${result.hitRate.toFixed(1)}%`);

        for (const [scenario, stats] of Object.entries(result.byScenario)) {
          console.log(`[LongMemEval] ${scenario}: ${stats.hits}/${stats.total} = ${stats.hitRate.toFixed(1)}%`);
        }

        await runner.cleanup();

        // Regression threshold for the synthetic fixture (measured 47.6% on
        // v8.0.1 with the corrected question-only protocol).
        expect(result.total).toBeGreaterThan(0);
        expect(result.hitRate).toBeGreaterThanOrEqual(40);
      } finally {
        fs.rmSync(workspace, { recursive: true, force: true });
      }
    }, 300000);
  });

  describe('scoring guards', () => {
    function writeFixture(
      dir: string,
      facts: Array<Record<string, unknown>>,
      questions: Array<Record<string, unknown>>,
    ): { factsFile: string; datasetFile: string } {
      const factsFile = path.join(dir, 'facts.json');
      const datasetFile = path.join(dir, 'dataset.json');
      fs.writeFileSync(factsFile, JSON.stringify(facts), 'utf-8');
      fs.writeFileSync(datasetFile, JSON.stringify(questions), 'utf-8');
      return { factsFile, datasetFile };
    }

    it('does not credit a keyword match when the expected answer is not retrieved', async () => {
      const fixtureDir = makeTempDir('clean-keyword-fixture');
      const workspace = makeTempDir('clean-keyword-ws');
      try {
        const { factsFile, datasetFile } = writeFixture(
          fixtureDir,
          [{
            test_id: 't1',
            content: 'The user loves hiking every weekend',
            scenario: 'single_turn',
            timestamp: '2026-06-29T10:00:00.000Z',
          }],
          [{
            id: 'q1',
            test_id: 't1',
            scenario: 'single_turn',
            question: 'What does the user love about hiking?',
            expected: 'mountains',
            fact: 'The user loves hiking in the mountains',
          }],
        );

        const runner = new BenchmarkRunner(workspace);
        await runner.init();
        await runner.loadFacts(factsFile);
        const result = await runner.runQuestions(datasetFile);

        // The question keyword "hiking" is present in the stored fact, but the
        // expected answer "mountains" is not in the retrieved content.
        expect(result.total).toBe(1);
        expect(result.hits).toBe(0);
        expect(result.hitRate).toBe(0);

        await runner.cleanup();
      } finally {
        fs.rmSync(fixtureDir, { recursive: true, force: true });
        fs.rmSync(workspace, { recursive: true, force: true });
      }
    });

    it('queries with the question text only, never the gold fact', async () => {
      const fixtureDir = makeTempDir('question-only-fixture');
      const workspace = makeTempDir('question-only-ws');
      const spy = vi.spyOn(MemoryManager.prototype, 'search');
      try {
        const { factsFile, datasetFile } = writeFixture(
          fixtureDir,
          [{
            test_id: 't1',
            content: 'The user loves hiking every weekend',
            scenario: 'single_turn',
            timestamp: '2026-06-29T10:00:00.000Z',
          }],
          [{
            id: 'q1',
            test_id: 't1',
            scenario: 'single_turn',
            question: 'What does the user love about hiking?',
            expected: 'hiking',
            fact: 'The user loves hiking every weekend',
          }],
        );

        const runner = new BenchmarkRunner(workspace);
        await runner.init();
        await runner.loadFacts(factsFile);
        await runner.runQuestions(datasetFile);

        expect(spy).toHaveBeenCalled();
        expect(spy.mock.calls.map((call) => call[0])).toEqual([
          'What does the user love about hiking?',
        ]);

        await runner.cleanup();
      } finally {
        spy.mockRestore();
        fs.rmSync(fixtureDir, { recursive: true, force: true });
        fs.rmSync(workspace, { recursive: true, force: true });
      }
    });
  });
});
