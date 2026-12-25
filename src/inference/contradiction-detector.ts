// claw-mem v6.40.0 — ContradictionDetector (TypeScript)
//
// Detects contradictions in stored memories.
// MVP: Direct contradiction detection only.
// v6.40.0: Integrated with claw-gov SelfReflection for behavior tracking.
//
// Licensed under the Apache License, Version 2.0

import * as crypto from "crypto";
import {
  ContradictionReport,
  ContradictionType,
  ContradictionSeverity,
  ConflictItem,
  ContradictionSuggestion,
} from "./types.js";
import type { MemoryForInference, MemoryId } from "./engine.js";
import { SelfReflection, createAction, type ReflectionMetrics } from "claw-gov";
import { resolveFactWindow } from "../storage/facts.js";
import type { TimeAxisRecord } from "../storage/bi-temporal.js";
import type { MemoryFact } from "../types.js";

/** Attribute value extracted from memory */
interface AttributeValue {
  raw: string;
  normalized: string;
  memoryId: MemoryId;
  content: string;
  confidence: number;
  timestamp: number;
}

interface FactValue extends AttributeValue {
  window: TimeAxisRecord;
}

/** Half-open [valid_from, valid_to) overlap on the effective-time axis. */
function factWindowsOverlap(a: TimeAxisRecord, b: TimeAxisRecord): boolean {
  const aStart = a.valid_from ?? "";
  const bStart = b.valid_from ?? "";
  const aEnd = a.valid_to ?? "\uffff";
  const bEnd = b.valid_to ?? "\uffff";
  return aStart < bEnd && bStart < aEnd;
}

/**
 * ContradictionDetector — detects contradictions in memories.
 * v6.40.0: Supports SelfReflection for behavior tracking.
 */
export class ContradictionDetector {
  private _selfReflection: SelfReflection | null = null;

  /**
   * Enable self-reflection for contradiction analysis.
   */
  enableSelfReflection(): void {
    this._selfReflection = new SelfReflection();
  }

  /**
   * Disable self-reflection.
   */
  disableSelfReflection(): void {
    this._selfReflection = null;
  }

  /**
   * Get self-reflection metrics.
   */
  getReflectionMetrics(): ReflectionMetrics | null {
    return this._selfReflection?.getReflectionMetrics() ?? null;
  }

  /**
   * Detect direct contradictions.
   * A direct contradiction occurs when two memories claim different values
   * for the same attribute of the same entity.
   */
  detectDirect(memories: MemoryForInference[]): ContradictionReport[] {
    const reports: ContradictionReport[] = [];

    if (memories.length < 2) {
      return reports;
    }

    // Group memories by (subject, attribute)
    const attributeGroups = this.groupBySubjectAttribute(memories);

    for (const [key, values] of attributeGroups) {
      // Parse key: "subject:attribute"
      const [subject, attribute] = key.split(":");

      // Check for conflicting values
      const uniqueValues = new Set(values.map((v) => v.normalized));

      if (uniqueValues.size <= 1) continue; // No conflict

      // Create conflict items
      const conflicts: ConflictItem[] = values.map((v) => ({
        memoryId: v.memoryId,
        content: v.content,
        claim: `${attribute}: ${v.raw}`,
        confidence: v.confidence,
        timestamp: v.timestamp,
      }));

      // Calculate confidence
      const confidence = this.calculateContradictionConfidence(values);

      // Determine severity
      const severity = this.getSeverity(confidence);

      // Create report
      reports.push({
        id: crypto.randomUUID(),
        type: ContradictionType.DIRECT,
        severity,
        description: `'${subject}' has conflicting values for '${attribute}'`,
        conflicts,
        confidence,
        timestamp: Date.now(),
      });
    }

    // v8.0.1 A3: also consume structured facts[] (subject-predicate-object).
    reports.push(...this.detectFacts(memories));

    return reports;
  }

  /**
   * v8.0.1 A3: facts-derived contradictions. Same (subject, predicate) with
   * mutually exclusive object values across different records conflicts only
   * when their effective-time windows overlap and neither record is
   * superseded. Deterministic, zero-LLM; emits the existing ContradictionReport
   * / ConflictItem shape so the frozen conflict-audit path needs no new fields.
   */
  private detectFacts(memories: MemoryForInference[]): ContradictionReport[] {
    const groups = new Map<string, { subject: string; predicate: string; values: FactValue[] }>();

    for (const memory of memories) {
      if (!Array.isArray(memory.facts) || memory.facts.length === 0) continue;
      const axis = this.factAxisFor(memory);
      if (axis.superseded_at) continue; // superseded records are not active conflict candidates
      for (const rawFact of memory.facts) {
        const fact = rawFact as Partial<MemoryFact> | null | undefined;
        if (
          !fact ||
          typeof fact.subject !== "string" ||
          typeof fact.predicate !== "string" ||
          typeof fact.object !== "string"
        ) {
          continue;
        }
        const subject = fact.subject.trim();
        const predicate = fact.predicate.trim();
        const object = fact.object.trim();
        if (!subject || !predicate || !object) continue;
        const window = resolveFactWindow(fact as MemoryFact, axis);
        const key = `${subject}\u0000${predicate}`;
        let group = groups.get(key);
        if (!group) {
          group = { subject, predicate, values: [] };
          groups.set(key, group);
        }
        group.values.push({
          raw: object,
          // Facts are exact-match entities (trim-only normalization); do not
          // case-fold like the prose regex values.
          normalized: object,
          memoryId: memory.id,
          content: memory.content,
          confidence: memory.confidence ?? 0.8,
          timestamp: memory.timestamp ?? Date.now(),
          window,
        });
      }
    }

    const reports: ContradictionReport[] = [];
    for (const group of groups.values()) {
      const values = group.values;
      const involved = values.filter((value, index) =>
        values.some(
          (other, otherIndex) =>
            otherIndex !== index &&
            other.memoryId !== value.memoryId &&
            other.normalized !== value.normalized &&
            factWindowsOverlap(value.window, other.window),
        ),
      );
      if (involved.length < 2) continue;
      if (new Set(involved.map((v) => v.normalized)).size <= 1) continue;

      const confidence = this.calculateContradictionConfidence(involved);
      const severity = this.getSeverity(confidence);
      const ordered = [...involved].sort(
        (a, b) => a.memoryId.localeCompare(b.memoryId) || a.normalized.localeCompare(b.normalized),
      );
      const conflicts: ConflictItem[] = ordered.map((v) => ({
        memoryId: v.memoryId,
        content: v.content,
        claim: `${group.predicate}: ${v.raw}`,
        confidence: v.confidence,
        timestamp: v.timestamp,
      }));
      reports.push({
        id: crypto.randomUUID(),
        type: ContradictionType.DIRECT,
        severity,
        description: `'${group.subject}' has conflicting values for '${group.predicate}'`,
        conflicts,
        confidence,
        timestamp: Date.now(),
      });
    }
    return reports;
  }

  /** Effective-time window + supersession state for a fact-carrying memory. */
  private factAxisFor(memory: MemoryForInference): TimeAxisRecord & { superseded_at?: string } {
    const meta =
      memory.metadata && typeof memory.metadata === "object"
        ? (memory.metadata as Record<string, unknown>)
        : {};
    const pick = (key: string): string | undefined =>
      typeof meta[key] === "string" && (meta[key] as string).trim() ? (meta[key] as string) : undefined;
    const fallback =
      typeof memory.timestamp === "number" && Number.isFinite(memory.timestamp)
        ? new Date(memory.timestamp).toISOString()
        : undefined;
    return {
      valid_from: pick("_clawmem_valid_from") ?? pick("_clawmem_event_time") ?? fallback,
      valid_to: pick("_clawmem_valid_to"),
      superseded_at: pick("_clawmem_superseded_at"),
    };
  }

  /**
   * Generate resolution suggestions for a contradiction.
   */
  generateSuggestions(report: ContradictionReport): ContradictionSuggestion[] {
    const suggestions: ContradictionSuggestion[] = [];

    if (report.conflicts.length < 2) {
      return suggestions;
    }

    // Sort by timestamp (newest first)
    const sorted = [...report.conflicts].sort((a, b) => b.timestamp - a.timestamp);

    // Suggestion 1: Keep newer
    suggestions.push({
      type: "keep_newer",
      explanation: `Keep the most recent memory`,
      preferredMemoryId: sorted[0].memoryId,
      confidence: 0.8,
    });

    // Suggestion 2: Keep higher confidence
    const byConfidence = [...report.conflicts].sort((a, b) => b.confidence - a.confidence);
    suggestions.push({
      type: "keep_higher_confidence",
      explanation: `Keep the memory with highest confidence`,
      preferredMemoryId: byConfidence[0].memoryId,
      confidence: 0.7,
    });

    // Suggestion 3: Ask user
    suggestions.push({
      type: "ask_user",
      explanation: "User should manually resolve this contradiction",
      confidence: 0.9,
    });

    return suggestions;
  }

  // ── Private Methods ─────────────────────────────────────────────────────

  /**
   * Group memories by (subject, attribute).
   */
  private groupBySubjectAttribute(
    memories: MemoryForInference[]
  ): Map<string, AttributeValue[]> {
    const groups = new Map<string, AttributeValue[]>();

    for (const memory of memories) {
      const attributes = this.extractAttributes(memory);

      for (const attr of attributes) {
        // Use string key instead of object key for proper Map comparison
        const key = `${attr.subject}:${attr.attribute}`;

        const value: AttributeValue = {
          raw: attr.value,
          normalized: this.normalizeValue(attr.value),
          memoryId: memory.id,
          content: memory.content,
          confidence: memory.confidence ?? 0.8,
          timestamp: memory.timestamp ?? Date.now(),
        };

        const existing = groups.get(key);
        if (existing) {
          existing.push(value);
        } else {
          groups.set(key, [value]);
        }
      }
    }

    return groups;
  }

  /**
   * Extract (subject, attribute, value) from memory content.
   */
  private extractAttributes(memory: MemoryForInference): Array<{
    subject: string;
    attribute: string;
    value: string;
  }> {
    const attributes: Array<{
      subject: string;
      attribute: string;
      value: string;
    }> = [];
    const content = memory.content;

    // Pattern 1: "Person lives in City" or "Person 居住 City"
    // Match: "Peter lives in Shanghai"
    const livesInPattern = /(\w+)\s+lives\s+in\s+(\w+)/gi;
    let match;
    while ((match = livesInPattern.exec(content)) !== null) {
      attributes.push({
        subject: match[1],
        attribute: "lives_in",
        value: match[2],
      });
    }

    // Pattern 1b: Chinese "居住"
    const livesCnPattern = /(\w+)(?:居住于|居住在|住在)\s*(\w+)/g;
    while ((match = livesCnPattern.exec(content)) !== null) {
      attributes.push({
        subject: match[1],
        attribute: "lives_in",
        value: match[2],
      });
    }

    // Pattern 2: "Person's age is X" or "Person 年龄 X"
    const agePattern = /(\w+)(?:'s)?\s*(?:age|年龄)\s*(?:is\s+)?(\d+)/gi;
    while ((match = agePattern.exec(content)) !== null) {
      attributes.push({
        subject: match[1],
        attribute: "age",
        value: match[2],
      });
    }

    // Pattern 3: "Person is Status" (excluding common verbs)
    const statusPattern = /(\w+)\s+is\s+(\w+)(?!\s+(?:a|an|the|in|at|on|to|for|with|and|or|but|lives|works|knows|has|have))/gi;
    while ((match = statusPattern.exec(content)) !== null) {
      attributes.push({
        subject: match[1],
        attribute: "status",
        value: match[2],
      });
    }

    // Pattern 4: "Person's role is X"
    const rolePattern = /(\w+)(?:'s)?\s+(?:role|job|职位|工作)\s+(?:is\s+)?(\w+)/gi;
    const roleMatches = content.matchAll(rolePattern);
    for (const match of roleMatches) {
      attributes.push({
        subject: match[1],
        attribute: "role",
        value: match[2],
      });
    }

    // Pattern 5: "Person works as X"
    const worksAsPattern = /(\w+)\s+works\s+as\s+(?:a\s+)?(\w+)/gi;
    while ((match = worksAsPattern.exec(content)) !== null) {
      attributes.push({
        subject: match[1],
        attribute: "profession",
        value: match[2],
      });
    }

    // Pattern 6: "Person is a/an [profession]" (developer, engineer, designer, etc.)
    const isProfessionPattern = /(\w+)\s+is\s+(?:a\s+|an\s+)?(\w+(?:er|or|ist|ant|ian|designer|developer|engineer|manager|analyst|consultant|architect))/gi;
    while ((match = isProfessionPattern.exec(content)) !== null) {
      attributes.push({
        subject: match[1],
        attribute: "profession",
        value: match[2],
      });
    }

    return attributes;
  }

  /**
   * Normalize a value for comparison.
   */
  private normalizeValue(value: string): string {
    return value.toLowerCase().trim();
  }

  /**
   * Calculate contradiction confidence.
   */
  private calculateContradictionConfidence(values: AttributeValue[]): number {
    if (values.length < 2) return 0;

    // Average confidence of conflicting values
    const avgConfidence = values.reduce((sum, v) => sum + v.confidence, 0) / values.length;

    // More conflicting values = higher certainty
    const conflictFactor = Math.min(values.length / 3, 1.0);

    // Distinctness factor
    const uniqueValues = new Set(values.map((v) => v.normalized));
    const distinctnessFactor = Math.min(uniqueValues.size / 2, 1.0);

    return avgConfidence * conflictFactor * distinctnessFactor * 1.1;
  }

  /**
   * Determine severity from confidence.
   */
  private getSeverity(confidence: number): ContradictionSeverity {
    if (confidence >= 0.9) return ContradictionSeverity.HIGH;
    if (confidence >= 0.75) return ContradictionSeverity.MEDIUM;
    return ContradictionSeverity.LOW;
  }

  /**
   * v6.40.0: Detect contradictions with self-reflection tracking.
   * Records contradiction findings in SelfReflection behavior log.
   * @param memories - Memories to analyze
   * @returns Array of contradiction reports
   */
  detectWithReflection(memories: MemoryForInference[]): ContradictionReport[] {
    const reports = this.detectDirect(memories);

    // Track in self-reflection if enabled
    if (this._selfReflection && reports.length > 0) {
      for (const report of reports) {
        // createAction signature: (target: string, type?: ActionType, ctx?: Record)
        const action = createAction(
          report.id,  // target
          "query",    // type (valid ActionType)
          { severity: report.severity, conflicts: report.conflicts.length, type: "contradiction_detected" }
        );
        this._selfReflection.monitorBehavior(
          action,
          `Found ${report.conflicts.length} conflicting memories for '${report.description}'`,
          true, // success
          0     // latency
        );
      }
    }

    return reports;
  }
}