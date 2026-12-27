import type { EpisodicEntry } from "../types.js";
import * as fs from "fs";
import * as path from "path";

/**
 * Episodic Memory Storage.
 *
 * Storage: `memory/YYYY-MM-DD.md` — one Markdown file per day.
 * Markdown format with HTML comment metadata blocks.
 *
 * Behaviour matches Python EpisodicStorage exactly.
 */
export class EpisodicStorage {
  private memoryDir: string;
  private ttlDays: number;

  constructor(workspace: string, ttlDays: number = 30) {
    // Use workspace/memory as memory storage directory
    this.memoryDir = path.join(workspace, "memory");
    this.ttlDays = ttlDays;
    fs.mkdirSync(this.memoryDir, { recursive: true });
  }

  /** Store a memory record to today's file (atomic write via temp + rename). */
  store(record: Record<string, unknown>): void {
    const today = new Date().toISOString().slice(0, 10);
    const filePath = path.join(this.memoryDir, `${today}.md`);
    const newContent = this.formatMemory(record) + "\n";
    const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf-8") : "";
    const tmpPath = filePath + ".tmp." + Date.now();
    fs.writeFileSync(tmpPath, existing + newContent, "utf-8");
    fs.renameSync(tmpPath, filePath);
  }

  /** Batch store: append multiple records in a single file write. */
  storeBatch(records: Array<Record<string, unknown>>): void {
    if (records.length === 0) return;
    const today = new Date().toISOString().slice(0, 10);
    const filePath = path.join(this.memoryDir, `${today}.md`);
    const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf-8") : "";
    const newContent = records.map((r) => this.formatMemory(r)).join("\n") + "\n";
    const tmpPath = filePath + ".tmp." + Date.now();
    fs.writeFileSync(tmpPath, existing + newContent, "utf-8");
    fs.renameSync(tmpPath, filePath);
  }

  /** Get all episodic memories across all files. */
  getAll(): EpisodicEntry[] {
    return this.readAllFiles();
  }

  /**
   * Get the most recent N entries from the newest date files.
   * Python equivalent: get_recent(limit) — reads newest files, returns up to limit entries.
   */
  getRecent(limit: number = 20): EpisodicEntry[] {
    const files = this.globMdFiles().sort().reverse();
    const memories: EpisodicEntry[] = [];
    for (const fp of files) {
      const filePath = path.join(this.memoryDir, fp);
      const entries = this.readFile(filePath);
      for (let i = entries.length - 1; i >= 0; i--) {
        memories.push(entries[i]);
        if (memories.length >= limit) return memories;
      }
    }
    return memories;
  }

  /** Get entries for a specific date (YYYY-MM-DD). */
  getByDate(date: string): EpisodicEntry[] {
    const filePath = path.join(this.memoryDir, `${date}.md`);
    return this.readFile(filePath);
  }

  /**
   * Soft-delete files older than ttlDays: move them to `memory/_archive/`
   * instead of unlinking. Daily notes are the immutable (append-only) layer,
   * so expiry must never destroy history (Exo storage contract).
   * Returns count of archived files.
   */
  cleanupExpired(): number {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - this.ttlDays);
    const archiveDir = path.join(this.memoryDir, "_archive");
    let archived = 0;
    for (const fname of this.globMdFiles()) {
      try {
        const dateStr = fname.replace(".md", "");
        const [y, m, d] = dateStr.split("-").map(Number);
        const fileDate = new Date(y, m - 1, d);
        if (fileDate < cutoff) {
          fs.mkdirSync(archiveDir, { recursive: true });
          let dest = path.join(archiveDir, fname);
          if (fs.existsSync(dest)) {
            dest = path.join(archiveDir, fname.replace(/\.md$/, `.${Date.now()}.md`));
          }
          fs.renameSync(path.join(this.memoryDir, fname), dest);
          archived++;
        }
      } catch { continue; }
    }
    return archived;
  }

  /** Count total memory records. */
  count(): number {
    let total = 0;
    for (const fname of this.globMdFiles()) {
      total += this.readFile(path.join(this.memoryDir, fname)).length;
    }
    return total;
  }

  // ── format ──────────────────────────────────────────────────────

  private formatMemory(record: Record<string, unknown>): string {
    const timestamp = record.timestamp || new Date().toISOString();
    const content = record.content || "";
    const tags = (record.tags as string[]) || [];
    const metadata = (record.metadata as Record<string, unknown>) || {};
    const sessionId = record.session_id as string | undefined;
    const meta: string[] = [];
    if (tags.length) meta.push(`tags: ${tags.join(", ")}`);
    if (sessionId) meta.push(`session: ${sessionId}`);
    // v6.31.0: Include id from record if provided
    if (record.id) meta.push(`id: ${record.id}`);
    for (const [k, v] of Object.entries(metadata)) {
      meta.push(`${k}: ${v}`);
    }
    let lines = "";
    if (meta.length) lines += `<!-- ${meta.join("; ")} -->\n`;
    // v6.27.2: Timestamp moved to trailing HTML comment for cache stability
    lines += `${content} <!-- ts:${timestamp} -->`;
    return lines;
  }

  // ── file IO ─────────────────────────────────────────────────────

  private globMdFiles(): string[] {
    try {
      return fs.readdirSync(this.memoryDir).filter((f) => f.endsWith(".md"));
    } catch { return []; }
  }

  private readAllFiles(): EpisodicEntry[] {
    const memories: EpisodicEntry[] = [];
    for (const fname of this.globMdFiles().sort().reverse()) {
      memories.push(...this.readFile(path.join(this.memoryDir, fname)));
    }
    return memories;
  }

  private readFile(filePath: string): EpisodicEntry[] {
    if (!fs.existsSync(filePath)) return [];
    const entries: EpisodicEntry[] = [];
    let currentMeta: Record<string, string> = {};
    // #60: a record's content may span several lines — only its last line
    // carries the `<!-- ts:… -->` marker. Accumulate the lines of the record
    // being parsed and join them with "\n" when the marker arrives.
    let pending: string[] = [];
    try {
      const lines = fs.readFileSync(filePath, "utf-8").split("\n");
      for (const raw of lines) {
        const line = raw.trim();
        // A metadata comment opens a record. Lines accumulated without a
        // trailing ts marker are not a record (e.g. a file header) — the
        // previous reader dropped them too; discard and start the new record.
        if (line.startsWith("<!--") && line.endsWith("-->")) {
          pending = [];
          const metaContent = line.slice(4, -3).trim();
          for (const item of metaContent.split(";")) {
            const trimmed = item.trim();
            const idx = trimmed.indexOf(":");
            if (idx !== -1) {
              const key = trimmed.slice(0, idx).trim();
              const val = trimmed.slice(idx + 1).trim();
              currentMeta[key] = val;
            }
          }
          continue;
        }
        if (!line && pending.length === 0) continue;

        // v6.27.2: Support both old and new timestamp formats
        let timestamp = "";
        let content = "";

        // Try new format first: content <!-- ts:TIMESTAMP -->
        const rawLine = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
        const tsMatch = rawLine.match(/^(.*?)\s*<!-- ts:([^>]+) -->\s*$/);
        if (tsMatch) {
          pending.push(tsMatch[1]);
          content = pending.join("\n").trim();
          timestamp = tsMatch[2].trim();
          pending = [];
        } else if (pending.length === 0 && line.startsWith("[")) {
          // Fallback to old format: [TIMESTAMP] content
          const endIdx = line.indexOf("]");
          if (endIdx !== -1) {
            timestamp = line.slice(1, endIdx);
            content = line.slice(endIdx + 1).trim();
          }
        } else {
          pending.push(raw);
          continue;
        }

        if (timestamp || content) {
          const sessionId = currentMeta["session"];
          const tagsStr = currentMeta["tags"] || "";
          const tags = tagsStr ? tagsStr.split(", ").filter(Boolean) : [];
          const metadata: Record<string, string> = {};
          for (const [k, v] of Object.entries(currentMeta)) {
            if (k !== "tags" && k !== "session") metadata[k] = v;
          }
          entries.push({
            timestamp,
            content,
            tags,
            session_id: sessionId,
            id: metadata["id"] || undefined,
            metadata,
            type: "episodic",
            source: filePath,
          });
          currentMeta = {};
        }
      }
    } catch { /* file read error → empty */ }
    return entries;
  }
}
