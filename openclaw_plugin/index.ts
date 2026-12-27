/**
 * claw-mem Plugin for OpenClaw
 *
 * Architecture: Direct TypeScript (no Python subprocess)
 * - Plugin imports TS MemoryManager directly
 * - Zero network overhead, zero subprocess overhead
 * - ConstitutionStore, Stage 0 injection
 */

import * as fs from "fs";
import * as path from "path";
import { Type } from "@sinclair/typebox";
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { VERSION } from "../src/version";
import { handleRequest, type JsonRpcRequest } from "../src/bridge";
import { CARD_INTENT_PREFIX } from "../src/storage/error-pattern-card/parse.js";
import { getMemoryManager, type MemoryManager } from "../src/memory_manager";
import { ConstitutionStore } from "../src/constitution";
import { TranscriptStorage, type TranscriptConfig } from "../src/transcript/index.js";
import { RecapGenerator, type Recap } from "../src/transcript/recap-generator.js";
import { clearGlobalQueryCache } from "../src/retrieval/query_cache.js";

// ============================================================================
// Type Definitions
// ============================================================================

interface ClawMemConfig {
  workspaceDir?: string;
  topK?: number;
  debug?: boolean;
  transcript?: Partial<TranscriptConfig>;
  /** v7.10.0 (ADR-008): read-only navigation tools (default: enabled). */
  tools?: { navigation?: boolean };
}

interface Logger {
  info: (...args: any[]) => void;
  error: (...args: any[]) => void;
  warn: (...args: any[]) => void;
  debug?: (...args: any[]) => void;
}

interface MemorySearchResult {
  path: string;
  startLine: number;
  endLine: number;
  score: number;
  snippet: string;
  source: string;
}

// ============================================================================
// MCP tool-result envelope
// ============================================================================

/**
 * OpenClaw validates tool results as MCP content blocks: `result.content`
 * must be an array. Every execute() path (success, error, early return) goes
 * through this helper; it is also the single hook point for future per-tool
 * latency logging.
 */
export const toToolResult = (payload: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(payload ?? {}) }],
});

// ============================================================================
// TS Bridge — direct MemoryManager wrapper (replaces Python subprocess)
// ============================================================================

class TsBridge {
  private _manager: MemoryManager;
  private _constitution: ConstitutionStore;
  private _ready: boolean;
  private _logger: Logger;
  // v6.36.0: Removed duplicate TranscriptStorage - use _manager.transcript instead
  private _currentSessionId: string | null = null;

  constructor(config: ClawMemConfig, logger: Logger) {
    this._logger = logger;
    const ws = config.workspaceDir || process.cwd();
    this._manager = getMemoryManager({ workspace: ws, autoDetect: false });
    this._constitution = this._manager.constitutionStore;
    this._ready = true;

    // v6.36.0: TranscriptStorage is now managed by MemoryManager
    // Removed duplicate instantiation to prevent memory leak
    if (this._manager.transcript) {
      logger.info(`[claw-mem TS] ✅ TranscriptStorage available via MemoryManager, workspace: ${ws}`);
    } else {
      logger.warn("[claw-mem TS] ⚠️ TranscriptStorage not initialized");
    }

    logger.info(`[claw-mem TS] v${VERSION} initialized (no duplicate TranscriptStorage)`);
  }

  isReady(): boolean { return this._ready; }

  /** v6.36.0: Expose manager for direct access */
  get manager(): MemoryManager { return this._manager; }

  /** v6.36.0: Delegate to MemoryManager.transcript to avoid duplicate instance */
  get transcriptStorage(): TranscriptStorage | null {
    return this._manager.transcript;
  }

  async call(method: string, params?: any): Promise<any> {
    // v6.36.0: Handle end_session with recap generation (using MemoryManager.transcript)
    if (method === "end_session") {
      const ts = this._manager.transcript;
      // Get current session ID before ending
      const currentSessionId = ts?.getCurrentSessionId();

      // Generate recap before ending session
      if (ts && currentSessionId) {
        const recapGenerator = new RecapGenerator();
        const recap = ts.endSession(recapGenerator);
        if (recap) {
          // Ensure session_id is set correctly
          recap.sessionId = currentSessionId;

          this._logger?.info?.(`[claw-mem TS] Generated recap for session ${currentSessionId}: ${recap.whatWereWeDoing.substring(0, 50)}...`);

          // Store recap as session_recap memory
          this._manager.store(
            `Session Recap: ${recap.whatWereWeDoing}\n\nNext: ${recap.whatIsNext}`,
            "session_recap",
            ["session_recap"],
            { session_id: currentSessionId, timestamp: recap.timestamp }
          );
        }
      } else if (ts) {
        // No session to recap, just end
        ts.endSession();
      }

      // v6.36.0: Clear global query cache on session end to prevent memory leak
      clearGlobalQueryCache();
      this._logger?.debug?.("[claw-mem TS] Cleared global query cache on session end");
    }

    const req: JsonRpcRequest = {
      jsonrpc: "2.0",
      method,
      params: params ?? {},
      id: 1,
    };
    const resp = await handleRequest(req, this._manager);
    if (resp.error) throw new Error(resp.error.message);
    return resp.result;
  }

  async start(): Promise<void> {
    this._ready = true;
  }

  async stop(): Promise<void> {
    this._ready = false;
  }
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Sanitize sessionKey to prevent path traversal and limit length.
 * Removes path separators and truncates to 64 characters.
 */
function sanitizeSessionKey(key: string): string {
  return key.replace(/[/\\]/g, '_').slice(0, 64);
}

function extractQueryFromEvent(event: any): string {
  if (event?.messages && Array.isArray(event.messages)) {
    const userMessages = event.messages.filter((m: any) => m.role === "user");
    if (userMessages.length > 0) {
      const lastMessage = userMessages[userMessages.length - 1];
      const content = lastMessage.content;
      if (typeof content === "string") return content;
      if (Array.isArray(content)) {
        return content.map((c: any) => typeof c === "string" ? c : c?.text || "").join(" ");
      }
      return String(content || "");
    }
  }
  return "";
}

function formatMemories(memories: any[]): string {
  if (!memories || memories.length === 0) return "";
  const lines = ["Relevant memories from previous conversations:"];
  for (const memory of memories) {
    if (memory.content) lines.push(`- ${memory.content}`);
  }
  return lines.join("\n");
}

function extractFactsFromEvent(event: any): { text: string; type: string }[] {
  const results: { text: string; type: string }[] = [];
  if (event?.messages && Array.isArray(event.messages)) {
    for (const m of event.messages) {
      if (!m.role || (m.role !== "user" && m.role !== "assistant")) continue;
      let content = "";
      if (typeof m.content === "string") content = m.content;
      else if (m.content?.text) content = String(m.content.text);
      else if (Array.isArray(m.content)) content = m.content.map((c: any) => String(c.text || "")).join(" ");
      if (!content.trim() || content.length < 10) continue;
      const lower = content.toLowerCase();
      if (lower.startsWith("```") || lower.startsWith("error:")) continue;
      results.push({
        text: content.slice(0, 1000),
        type: m.role === "user" ? "user_input" : "assistant_response",
      });
    }
  }
  return results;
}

// ============================================================================
// Plugin Entry
// ============================================================================


export default definePluginEntry({
  id: "claw-mem",
  name: `Claw Memory System (TS v${VERSION})`,
  description: "Three-tier memory system for OpenClaw — direct TypeScript, no Python subprocess",

  register(api: any) {
    const config: ClawMemConfig = {
      workspaceDir: (api.pluginConfig?.workspaceDir as string | undefined) || api.config?.workspaceDir,
      topK: (api.pluginConfig?.topK as number | undefined) ?? 10,
      debug: (api.pluginConfig?.debug as boolean | undefined) ?? false,
      tools: api.pluginConfig?.tools as { navigation?: boolean } | undefined,
    };
    // v7.10.0 (ADR-008): new navigation tools can be switched off without
    // touching the pre-existing 17-tool surface.
    const navigationEnabled = config.tools?.navigation ?? true;
    const linesSchema = Type.Optional(
      Type.Array(Type.Number(), {
        minItems: 2,
        maxItems: 2,
        description: "1-based inclusive [start, end] line range",
      }),
    );

    const bridge = new TsBridge(config, api.logger);
    let currentSessionId: string | undefined;

    // ========================================================================
    // Transcript Event Hooks (v6.32.5 - Correct plugin hook names)
    // ========================================================================

    // Track runId to correlate user/assistant messages in the same turn
    let currentRunId: string | undefined;

    // Hook 1: message_received - Capture user messages
    api.on("message_received", async (event: { content?: string; sessionKey?: string; runId?: string; from?: string }, ctx: any) => {
      try {
        const ts = bridge.transcriptStorage;
        if (!ts) {
          api.logger.warn?.("[claw-mem TS] ⚠️ message_received: TranscriptStorage not initialized");
          return;
        }

        const content = event.content;
        if (!content) {
          api.logger.debug?.("[claw-mem TS] message_received: No content in event");
          return;
        }

        // Track runId for correlation with llm_output
        if (event.runId) {
          currentRunId = event.runId;
        }

        // Session identification
        const channel = ctx?.channel || "api";
        const sessionId = event.sessionKey || ctx?.sessionId || `session-${new Date().toISOString().slice(0, 10)}`;

        // Start session if not already active
        if (sessionId !== currentSessionId) {
          const sanitizedId = sanitizeSessionKey(sessionId);
          ts.startSession(sanitizedId, channel);
          currentSessionId = sanitizedId;
          api.logger.info?.(`[claw-mem TS] ✅ Started transcript session: ${sanitizedId}`);
        }

        // Append user message to transcript
        ts.appendMessage({
          role: "user",
          content,
          timestamp: new Date().toISOString(),
        });
        api.logger.info?.(`[claw-mem TS] ✅ Wrote user message to session ${currentSessionId} (${content.length} chars)`);
      } catch (err) {
        api.logger.error?.(`[claw-mem TS] ❌ message_received handler error: ${err}`);
      }
    });

    // Hook 2: llm_output - Capture assistant responses
    api.on("llm_output", async (event: { assistantTexts?: string[]; runId?: string; sessionId?: string; prompt?: string }, ctx: any) => {
      try {
        const ts = bridge.transcriptStorage;
        if (!ts) {
          api.logger.warn?.("[claw-mem TS] ⚠️ llm_output: TranscriptStorage not initialized");
          return;
        }

        const assistantTexts = event.assistantTexts;
        if (!assistantTexts || assistantTexts.length === 0) {
          api.logger.debug?.("[claw-mem TS] llm_output: No assistantTexts in event");
          return;
        }

        // Join all text blocks (filter empty strings)
        const content = assistantTexts.filter(t => t && t.trim()).join("\n");
        if (!content) {
          api.logger.debug?.("[claw-mem TS] llm_output: No content after filtering empty strings");
          return;
        }

        // Session identification - prefer sessionId from llm_output
        const channel = ctx?.channel || "api";
        const sessionId = event.sessionId || currentSessionId || `session-${new Date().toISOString().slice(0, 10)}`;

        // Start session if not already active
        if (sessionId !== currentSessionId) {
          const sanitizedId = sanitizeSessionKey(sessionId);
          ts.startSession(sanitizedId, channel);
          currentSessionId = sanitizedId;
          api.logger.info?.(`[claw-mem TS] ✅ Started transcript session: ${sanitizedId}`);
        }

        // Append assistant message to transcript
        ts.appendMessage({
          role: "assistant",
          content,
          timestamp: new Date().toISOString(),
        });
        api.logger.info?.(`[claw-mem TS] ✅ Wrote assistant message to session ${currentSessionId} (${content.length} chars)`);
      } catch (err) {
        api.logger.error?.(`[claw-mem TS] ❌ llm_output handler error: ${err}`);
      }
    });

    // ========================================================================
    // Register Memory Capability (Plugin Slots)
    // ========================================================================

    (api as any).registerMemoryCapability({
      // v6.40.2: flushPlanResolver for token compression
      // Thresholds adjusted for balanced memory management:
      // - softThresholdTokens: 100k (trigger at 50% of 200k context)
      // - forceFlushTranscriptBytes: 300KB (earlier compaction)
      flushPlanResolver: (_params: { cfg?: any; nowMs?: number }) => {
        const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        return {
          softThresholdTokens: 100000,
          forceFlushTranscriptBytes: 300000,
          reserveTokensFloor: 20000,
          prompt: 'Below is a conversation transcript. Summarize it concisely, preserving key context, decisions, user preferences, and action items. Remove redundancy while retaining all essential information.',
          systemPrompt: 'You are a conversation summarizer for an AI memory system. Extract and preserve essential information. Be concise.',
          relativePath: `compaction/flush-${ts}.md`,
        };
      },

      promptBuilder: async (_params: { availableTools: Set<string>; citationsMode?: string }) => {
        if (!bridge.isReady()) return [];
        try {
          const criticalResult = await bridge.call("get_critical_rules", {});
          const searchResult = await bridge.call("search", {
            query: "important recent context",
            limit: config.topK,
          });
          const sections: string[] = [];
          if (searchResult?.results && Array.isArray(searchResult.results)) {
            for (const r of searchResult.results) {
              sections.push(`- ${r.content} (score: ${r.score?.toFixed(2) || "N/A"})`);
            }
          }
          if (criticalResult?.rules && Array.isArray(criticalResult.rules) && criticalResult.rules.length > 0) {
            const rulesLines = criticalResult.rules.map((r: any) => `- **${r.id}**: ${r.text}`);
            sections.unshift("Critical Rules:\n" + rulesLines.join("\n"));
          }
          return sections;
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          api.logger.warn(`[claw-mem TS] promptBuilder failed: ${msg}`);
          return [];
        }
      },

      runtime: {
        getMemorySearchManager: async (params: { cfg: any; agentId: string; purpose?: string }) => {
          if (!bridge.isReady()) {
            return { manager: null, error: "claw-mem TS bridge not initialized" };
          }
          try {
            await bridge.call("start_session", { sessionId: params.agentId });
          } catch (error) {
            api.logger.warn("[claw-mem TS] Failed to start memory session:", error);
          }

          const manager = {
            search: async (
              query: string,
              opts?: { maxResults?: number; minScore?: number; sessionKey?: string }
            ): Promise<MemorySearchResult[]> => {
              try {
                const result = await bridge.call("search", {
                  query,
                  limit: opts?.maxResults ?? config.topK,
                });
                if (!result?.memories) return [];
                return result.memories
                  .filter((m: any) => !opts?.minScore || m.score >= opts.minScore)
                  .map((m: any): MemorySearchResult => ({
                    path: `memory://${m.id}`,
                    startLine: 0, endLine: 0,
                    score: m.score || 0,
                    snippet: (m.content || "").slice(0, 500),
                    source: "memory",
                  }));
              } catch (error) {
                api.logger.error("[claw-mem TS] search error:", error);
                return [];
              }
            },
            readFile: async (_p: { relPath: string; from?: number; lines?: number }) =>
              ({ text: "", path: _p.relPath }),
            status: () => ({ backend: "builtin", workspace: config.workspaceDir || "" }),
            probeEmbeddingAvailability: async () => null,
            probeVectorAvailability: async () => false,
            close: async () => {
              try {
                await bridge.call("end_session", { sessionId: params.agentId });
              } catch (error) {
                api.logger.warn("[claw-mem TS] Failed to end memory session:", error);
              }
            },
          };
          return { manager };
        },

        resolveMemoryBackendConfig: (_params: { cfg: any; agentId: string }) =>
          ({ backend: "builtin" as const }),

        closeAllMemorySearchManagers: async () => {
          try {
            await bridge.call("end_session", {});
          }
          catch (error) { api.logger.warn("[claw-mem TS] Failed to close all memory sessions:", error); }
        },
      },
    });
    // ========================================================================
    // Register Tools
    // ========================================================================

    api.registerTool({
      name: "memory_search",
      description: "Search through memories stored in claw-mem.",
      parameters: Type.Object({
        query: Type.String({ description: "Search query" }),
        limit: Type.Optional(Type.Number({ description: "Max results", default: config.topK })),
      }),
      async execute(_id: string, params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        try { return toToolResult(await bridge.call("search", params)); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    api.registerTool({
      name: "memory_store",
      description: "Store important information in claw-mem.",
      parameters: Type.Object({
        text: Type.String({ description: "Information to remember" }),
        metadata: Type.Optional(Type.Object({}, { additionalProperties: true, description: "Arbitrary caller metadata" })),
        memory_type: Type.Optional(Type.String({ default: "episodic" })),
      }),
      async execute(_id: string, params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        // v7.6.0 (ADR-003/006): a 错误模式卡 / error pattern prefix marks card
        // intent — route to the card write face (structured or guided back)
        const text = String(params.text ?? params.content ?? "");
        if (text.trim() && CARD_INTENT_PREFIX.test(text.trim())) {
          try { return toToolResult(await bridge.call("store_error_pattern_card", { text })); }
          catch (error) { return toToolResult({ error: (error as Error).message }); }
        }
        try { return toToolResult(await bridge.call("store", params)); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    api.registerTool({
      name: "memory_error_pattern_card_store",
      description: "Store an error pattern card (structured). Fields: trigger (when the error risks happening), symptom, root_cause_category (skill-defect | state-defect | invocation-timing | transition-judgment), resolution (>= 20 chars), optional verification, card_id (defaults to an epc: slug of the trigger). Alternatively pass text = '错误模式卡: {json}' / 'error pattern: {json}'.",
      parameters: Type.Object({
        text: Type.Optional(Type.String({ description: "Intent text: `错误模式卡: {...}` or `error pattern: {...}` (JSON object)" })),
        card_id: Type.Optional(Type.String({ description: "Stable card id (epc:...); defaults to a trigger slug" })),
        trigger: Type.Optional(Type.String({ description: "Trigger: when this error pattern recurs" })),
        symptom: Type.Optional(Type.String({ description: "Symptom: what goes wrong" })),
        root_cause_category: Type.Optional(Type.String({ description: "One of skill-defect, state-defect, invocation-timing, transition-judgment" })),
        resolution: Type.Optional(Type.String({ description: "The fix to apply when the trigger fires (>= 20 chars)" })),
        verification: Type.Optional(Type.String({ description: "Optional verification command" })),
        source: Type.Optional(Type.String({ description: "Provenance source; default remember, rsi passes rsi:analyze" })),
        author: Type.Optional(Type.String({ description: "Optional author" })),
      }),
      async execute(_id: string, params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        try { return toToolResult(await bridge.call("store_error_pattern_card", params)); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    api.registerTool({
      name: "memory_get",
      description: "Get a memory by ID. Optionally return only a 1-based inclusive line range via lines=[start,end].",
      parameters: Type.Object({
        id: Type.String({ description: "Memory ID" }),
        lines: linesSchema,
      }),
      async execute(_id: string, params: any) {
        const record = bridge.manager.getMemoryById(
          String(params?.id ?? ""),
          Array.isArray(params?.lines) ? params.lines as [number, number] : undefined,
        );
        if (!record) return toToolResult({ error: `memory not found: ${params?.id ?? ""}` });
        return toToolResult(record);
      },
      });

    api.registerTool({
      name: "memory_forget",
      description: "Delete a memory by ID (limited support).",
      parameters: Type.Object({
        id: Type.String({ description: "Memory ID to delete" }),
      }),
      async execute(_id: string, _params: any) {
        return toToolResult({ error: "Delete not supported." });
      },
      });

    if (navigationEnabled) {
      // ── v7.10.0 (ADR-008): read-only navigation tools ────────────────
      api.registerTool({
        name: "memory_list",
        description: "Enumerate memory ids/titles/times/tags without returning full text. Filter by layer, id/title prefix, and limit.",
        parameters: Type.Object({
          layer: Type.Optional(Type.String({
            description: "episodic | semantic | procedural | preference | all",
            default: "all",
          })),
          prefix: Type.Optional(Type.String({ description: "ID or title prefix" })),
          limit: Type.Optional(Type.Number({ description: "Max rows (1-200)", default: 50 })),
        }),
        async execute(_id: string, params: any) {
          return toToolResult({ items: bridge.manager.listMemories(params ?? {}) });
        },
      });

      api.registerTool({
        name: "memory_links",
        description: "Derive outgoing evidence refs and incoming backlinks for a memory record from evidence[].sourceRefs.",
        parameters: Type.Object({
          id: Type.String({ description: "Memory ID" }),
          direction: Type.Optional(Type.Union([
            Type.Literal("out"),
            Type.Literal("in"),
            Type.Literal("both"),
          ], { default: "both" })),
        }),
        async execute(_id: string, params: any) {
          const result = bridge.manager.memoryLinks(
            String(params?.id ?? ""),
            params?.direction === "out" || params?.direction === "in" ? params.direction : "both",
          );
          if (!result) return toToolResult({ error: `memory not found: ${params?.id ?? ""}` });
          return toToolResult(result);
        },
      });

      api.registerTool({
        name: "memory_read",
        description: "Read a memory by ID, optionally a 1-based inclusive line range [start, end].",
        parameters: Type.Object({
          id: Type.String({ description: "Memory ID" }),
          lines: linesSchema,
        }),
        async execute(_id: string, params: any) {
          const record = bridge.manager.getMemoryById(
            String(params?.id ?? ""),
            Array.isArray(params?.lines) ? params.lines as [number, number] : undefined,
          );
          if (!record) return toToolResult({ error: `memory not found: ${params?.id ?? ""}` });
          return toToolResult(record);
        },
      });

      api.registerTool({
        name: "memory_source",
        description: "Read original evidence text by transcript id or workspace path. Caps: 10 refs per call, 2048 chars per item.",
        parameters: Type.Object({
          refs: Type.Array(Type.String(), { description: "Transcript ids or workspace paths (max 10 per call)" }),
        }),
        async execute(_id: string, params: any) {
          return toToolResult(bridge.manager.getSources(params?.refs ?? []));
        },
      });
    }

    api.registerTool({
      name: "memory_failure_classify",
      description: "Classify a failure signal for typed feedback collection",
      parameters: Type.Object({
        error_message: Type.String({ description: "Error message to classify" }),
        context: Type.Optional(Type.Object({}, { additionalProperties: true, description: "Error context (agent, task, etc.)" })),
      }),
      async execute(_id: string, params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        try { return toToolResult(await bridge.call("classify_failure_signal", params)); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    // ========================================================================
    // Hooks
    // ========================================================================

    const bridgeReady: Promise<void> = bridge.start();

    bridgeReady.catch((err) => {
      api.logger.error("[claw-mem TS] Failed to start:", err);
    });

    // ========================================================================
    // Constitution Tools (v6.38.0)
    // ========================================================================

    api.registerTool({
      name: "memory_get_constitution",
      description: "Get all constitution rules",
      parameters: Type.Object({}, { additionalProperties: false }),
      async execute(_id: string, _params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        try { return toToolResult(await bridge.call("get_constitution", {})); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    api.registerTool({
      name: "memory_promote_constitution_rule",
      description: "Promote a rule to constitution",
      parameters: Type.Object({
        content: Type.String({ description: "Rule content" }),
        tags: Type.Optional(Type.Array(Type.String())),
      }),
      async execute(_id: string, params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        try { return toToolResult(await bridge.call("promote_constitution_rule", params)); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    api.registerTool({
      name: "memory_delete_constitution_rule",
      description: "Delete a constitution rule",
      parameters: Type.Object({
        entryId: Type.String({ description: "Rule ID to delete" }),
      }),
      async execute(_id: string, params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        try { return toToolResult(await bridge.call("delete_constitution_rule", params)); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    // ========================================================================
    // Transcript Tools (v6.38.0)
    // ========================================================================

    api.registerTool({
      name: "memory_transcript_get",
      description: "Get transcript for a session",
      parameters: Type.Object({
        sessionId: Type.String({ description: "Session ID" }),
      }),
      async execute(_id: string, params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        try { return toToolResult(await bridge.call("transcript_get", params)); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    api.registerTool({
      name: "memory_transcript_search",
      description: "Search across transcripts",
      parameters: Type.Object({
        query: Type.String({ description: "Search query" }),
        limit: Type.Optional(Type.Number({ description: "Max results", default: 10 })),
      }),
      async execute(_id: string, params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        try { return toToolResult(await bridge.call("transcript_search", params)); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    // ========================================================================
    // Session Snapshot Tools (v6.38.0)
    // ========================================================================

    api.registerTool({
      name: "memory_session_snapshot",
      description: "Create a session snapshot",
      parameters: Type.Object({
        snapshot: Type.Object({}, { additionalProperties: true, description: "Session snapshot data" }),
      }),
      async execute(_id: string, params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        try { return toToolResult(await bridge.call("session_snapshot", params)); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    api.registerTool({
      name: "memory_session_get_latest",
      description: "Get latest session snapshot",
      parameters: Type.Object({
        sessionId: Type.Optional(Type.String({ description: "Optional session ID" })),
      }),
      async execute(_id: string, params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        try { return toToolResult(await bridge.call("session_get_latest", params)); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    // ========================================================================
    // Entity Tools (v6.38.0)
    // ========================================================================

    api.registerTool({
      name: "memory_entity_search",
      description: "Search entities",
      parameters: Type.Object({
        name: Type.String({ description: "Entity name to search" }),
      }),
      async execute(_id: string, params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        try { return toToolResult(await bridge.call("entity_search", params)); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    api.registerTool({
      name: "memory_entity_list",
      description: "List all entities",
      parameters: Type.Object({
        limit: Type.Optional(Type.Number({ default: 100 })),
        offset: Type.Optional(Type.Number({ default: 0 })),
      }),
      async execute(_id: string, params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        try { return toToolResult(await bridge.call("entity_list", params)); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    // ========================================================================
    // Facts Tools (v8.0.0-rc.1)
    // ========================================================================
    // Resident group: a query tool belongs with memory_search, not behind the
    // navigation switch — hiding the read face would contradict Q3/Q6. All
    // parameters are optional; the empty guard lives in the manager and
    // returns {ok:false, ruleId:"f-query-empty"} as a normal result.

    api.registerTool({
      name: "memory_facts_query",
      description: "Query structured facts (subject–predicate–object) across memories.",
      parameters: Type.Object({
        subject: Type.Optional(Type.String()),
        predicate: Type.Optional(Type.String()),
        object: Type.Optional(Type.String()),
        memory_type: Type.Optional(Type.String()),
        asOfValid: Type.Optional(Type.String()),
        asOfKnown: Type.Optional(Type.String()),
        limit: Type.Optional(Type.Number()),
      }),
      async execute(_id: string, params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        try { return toToolResult(await bridge.call("facts_query", params)); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    // ========================================================================
    // Preference Tools (v6.38.0)
    // ========================================================================

    api.registerTool({
      name: "memory_get_preference",
      description: "Get user preference",
      parameters: Type.Object({
        pref_key: Type.String({ description: "Preference key" }),
      }),
      async execute(_id: string, params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        try { return toToolResult(await bridge.call("get_preference", params)); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    api.registerTool({
      name: "memory_rollback_preference",
      description: "Rollback preference to previous version",
      parameters: Type.Object({
        pref_key: Type.String({ description: "Preference key" }),
        version: Type.Number({ description: "Target version number" }),
      }),
      async execute(_id: string, params: any) {
        if (!bridge.isReady()) return toToolResult({ error: "Bridge not initialized" });
        try { return toToolResult(await bridge.call("rollback_preference", params)); }
        catch (error) { return toToolResult({ error: (error as Error).message }); }
      },
      });

    api.registerService({
      id: "claw-mem",
      start: async () => { api.logger.info("[claw-mem TS] Service started"); },
      stop: async () => {
        await bridge.stop();
        api.logger.info("[claw-mem TS] Service stopped");
      },
    });
  },
});
