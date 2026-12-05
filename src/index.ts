/**
 * pi-agents — A pi extension providing Claude Code-style autonomous sub-agents.
 *
 * Tools:
 *   Agent             — LLM-callable: spawn a sub-agent
 *   get_subagent_result  — LLM-callable: check background agent status/result
 *   steer_subagent       — LLM-callable: send a steering message to a running agent
 *
 * Commands:
 *   /agents                 — Interactive agent management menu
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineTool, type ExtensionAPI, type ExtensionCommandContext, type ExtensionContext, getAgentDir, getSettingsListTheme } from "@earendil-works/pi-coding-agent";
import { Container, Key, matchesKey, type SettingItem, SettingsList, Spacer, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { abortable } from "./abortable.js";
import { hasAgentBadge, renderAgentName } from "./agent-color.js";
import { buildNewAgentFile, disableInContent, enableInContent, isEmptyStub, locateAgentFile, personalAgentsDir, projectAgentsDir, serializeAgentFile } from "./agent-file-toggle.js";
import { AgentManager, isTopLevelAgent } from "./agent-manager.js";
import { getAgentConversation, getDefaultMaxTurns, getGraceTurns, getRememberAgents, normalizeMaxTurns, resolveEffectiveMaxTurns, SUBAGENT_TOOL_NAMES, setDefaultMaxTurns, setGraceTurns, setRememberAgents, steerAgent } from "./agent-runner.js";
import { BUILTIN_TOOL_NAMES, getAgentConfig, getAllTypes, getAvailableTypes, getConfig, getFallbackSubagent, isDefaultsDisabled, NO_FALLBACK, registerAgents, resolveSpawnType, resolveType, setDefaultsDisabled, setFallbackSubagent } from "./agent-types.js";
import { inChildSessionContext } from "./child-context.js";
import { type RpcHandle, registerRpcHandlers } from "./cross-extension-rpc.js";
import { loadCustomAgents } from "./custom-agents.js";
import { GroupJoinManager } from "./group-join.js";
import { isolationParam, resolveAgentInvocationConfig, resolveJoinMode } from "./invocation-config.js";
import { describeMention, handleBase, isReservedHandle, parseMention, resolveHandleToType, stripAgentPrefix } from "./mention.js";
import { runMentionClone } from "./mention-clone.js";
import { describeModel, type ModelRegistry, resolveModel } from "./model-resolver.js";
import { checkModelScope, isScopeModelsEnabled, setScopeModelsEnabled } from "./model-scope.js";
import { getMaxSubagentDepth, setMaxSubagentDepth } from "./nested-tools.js";
import { createOutputFilePath, ensureOutputFile, getOutputTranscriptDefault, sessionTaskDir, setOutputTranscriptDefault, streamToOutputFile, writeInitialEntry } from "./output-file.js";
import { SubagentScheduler } from "./schedule.js";
import { resolveStorePath, ScheduleStore } from "./schedule-store.js";
import { applyAndEmitLoaded, isCleanAbsolutePath, loadSettings, type SubagentsSettings, saveAndEmitChanged, type ToolDescriptionMode, type WorkbenchSettings } from "./settings.js";
import { getForegroundOutcomeNote, getStatusNote, partialOutputSuffix } from "./status-note.js";
import { type AgentConfig, type AgentInvocation, type AgentMentionMode, type AgentRecord, type JoinMode, type NotificationDetails, type SubagentType, type ViewerMarkdownMode, type WidgetMode } from "./types.js";
import { createMentionProvider, mentionRoster, type TypeInfo } from "./ui/agent-mention.js";
import {
  type AgentActivity,
  type AgentDetails,
  AgentWidget,
  buildInvocationTags,
  describeActivity,
  fgPreservingNestedStyles,
  formatCost,
  formatDuration,
  formatMs,
  formatTokens,
  formatTurns,
  getDisplayName,
  getPromptModeLabel,
  SPINNER,
  type Theme,
  type UICtx,
} from "./ui/agent-widget.js";
import { FleetList, type FleetUICtx, type FleetWorkflow } from "./ui/fleet-list.js";
import { showSchedulesMenu } from "./ui/schedule-menu.js";
import { selectItem } from "./ui/select-item.js";
import { renderWorkflowCard, renderWorkflowEntryCard } from "./ui/workflow-card.js";
import { openWorkflowFromFleet, showWorkflowsMenu, type WorkflowMenuDeps } from "./ui/workflow-menu.js";
import { getLifetimeCost, getLifetimeTotal, getSessionContextPercent, type LifetimeUsage, PendingUsagePool, toReportedUsage } from "./usage.js";
import { type CapabilityDescriptor, CapabilityError, type CapabilityErrorCategory, CapabilityRegistry } from "./workbench/capability-registry.js";
import { executeClaudeControl } from "./workbench/claude-control.js";
import { createClaudeControlObserver, createClaudeControlRetention } from "./workbench/claude-control-observer.js";
import type { ClaudeCallIdentity } from "./workbench/claude-host.js";
import { nativeCompareRun } from "./workbench/compare-run.js";
import { buildWorkflowCompareReply, COMPARE_REPLY_MAX_DIMENSIONS } from "./workbench/compare-tool.js";
import { type ControlExecutionSummary, type ControlExecutor, createWorkflowControlTool } from "./workbench/control-tool.js";
import { type CompareRun, catalogWorkflows, compareWorkflowRuns, inspectWorkflowSource } from "./workbench/designer.js";
import { executeDetachedControl } from "./workbench/detached-control.js";
import { DetachedObserveWiring } from "./workbench/detached-wiring.js";
import { createWorkbenchEvidenceStore } from "./workbench/evidence-wiring.js";
import {
  createWorkflowExecuteTool,
  type ExecuteFunctionLaunch,
  type ExecuteLaunch,
  type FunctionHostDetachedStart,
  type FunctionHostStarted,
  WORKFLOWS_DISABLED_REASON,
  type WorkflowFunctionDeps,
  type WorkflowFunctionHosting,
} from "./workbench/execute-tool.js";
import { createRetainedForgeControlExecutor, retainForgeOperation } from "./workbench/forge-control-retention.js";
import { type ForgeObservedHead, type ForgeOperationObserver, observeForgeGateRun } from "./workbench/forge-operation-observer.js";
import { executeFurnaceControl } from "./workbench/furnace-control.js";
import { FurnaceObservedAttempts, furnaceObserveFailure, furnaceObserveRefusal, furnaceObserveReply, furnaceObserveRequestRefusal } from "./workbench/furnace-observe-reply.js";
import { FurnaceObserver } from "./workbench/furnace-observer.js";
import { captureInvocationIdentity, type IdentityCaptureInput, identityDigest, verifyInvocationIdentity, WORKFLOW_SCRIPT_SCHEMA_VERSION } from "./workbench/identity.js";
import { loadWorkbenchNative, workbenchNative } from "./workbench/native-modules.js";
import { type NativeRef, ObservationProjection, type ObservationScope, type Presentation, projectMechanicalOutcome } from "./workbench/observation.js";
import { OBSERVE_CURSOR_MAX_BYTES, OBSERVE_DEFAULT_MAX_BYTES, OBSERVE_MAX_LIMIT, OBSERVE_MAX_MAX_BYTES, OBSERVE_MIN_MAX_BYTES, observeInvocation } from "./workbench/observe-query.js";
import { nativeReactiveFiberNodeObserver } from "./workbench/reactivefiber-wiring.js";
import { createWorkflowReconcileTool } from "./workbench/reconcile-tool.js";
import { sanitizeWorkbenchJsonText, sanitizeWorkbenchText, stripUnsafeText, WORKBENCH_TEXT_LIMIT } from "./workbench/redaction.js";
import { type ClaudeReplayDependencies, claudeUserConfigDir, instructionDependency, providerDependency, sourceDependency } from "./workbench/replay-dependencies.js";
import { type ByteCapMarker, buildWorkflowCatalogReply, buildWorkflowInspectReply, INSPECT_VIEWS, TOOL_REPLY_CONTRACT_VERSION, TOOL_REPLY_DEFAULT_MAX_BYTES, TOOL_REPLY_MAX_LIMIT } from "./workbench/tool-replies.js";
import {
  type BuildWorkflowValidateReplyInput,
  buildWorkflowValidateReply,
  VALIDATE_REPLY_GRANT,
  type ValidateCompletedReply,
  type ValidateRefusalCode,
  type WorkflowValidateReply,
  type WorkflowValidateRequest,
} from "./workbench/validate-reply.js";
import { decideWorkflowCollision, FOREIGN_WORKFLOW_TOOL_NAMES } from "./workflow/collisions.js";
import { WORKFLOW_ENTRY_TYPE, type WorkflowEntryData, workflowEntryData } from "./workflow/entry.js";
import { createWorkflowHost } from "./workflow/host.js";
import type { WorkflowJournalEntry } from "./workflow/journal.js";
import { describeWorkflowSyntaxFault, extractMeta, type WorkflowMeta, workflowCallName, workflowSyntaxFault } from "./workflow/meta.js";
import { type ClaudeNativeObservation, elapsedMs, type WorkflowAgentEntry } from "./workflow/progress.js";
import { admitResumeJournal, journalAppender, spendOverridesAtResume } from "./workflow/resume-admission.js";
import { runWorkflow } from "./workflow/runtime.js";
import { resolveWorkflowScript } from "./workflow/saved.js";
import { completeWorkflowTask, createWorkflowTask, describeResumeJournal, failWorkflowTask, formatWorkflowNotification, resolveResumeTarget, updateWorkflowProgressBatch, type WorkflowTask, workflowResultText, workflowRunId } from "./workflow/task.js";
import { fullWorkflowToolDescription } from "./workflow/tool-description.js";
import { isWorktreeIsolationEnabled, setWorktreeIsolationEnabled } from "./worktree.js";
import { escapeXml } from "./xml.js";

// ---- Shared helpers ----

/** Tool execute return value for a text response. */
function textResult(msg: string, details?: AgentDetails) {
  return { content: [{ type: "text" as const, text: msg }], details: details as any };
}

/**
 * The same reply for a refusal or a failed run, with pi's tool-result error flag
 * set (EAT-R311). Unflagged, pi paints it in the success tint and anything keyed
 * on the flag (retry, telemetry) counts the refusal as a success. `details` still
 * reaches the renderer, and the nested variants of these tools flag theirs the
 * same way (nested-tools.ts), so both levels agree.
 */
function errorResult(msg: string, details?: AgentDetails) {
  return { ...textResult(msg, details), isError: true };
}

export function renderRunningAgentStatus(
  frame: string,
  statsText: string,
  activity: string,
  theme: Pick<Theme, "fg">,
): Container {
  const container = new Container();
  container.addChild(new Text(theme.fg("accent", frame) + (statsText ? " " + statsText : ""), 0, 0));
  container.addChild(new Text(theme.fg("dim", `  ⎿  ${activity}`), 0, 0));
  return container;
}

/** Format an agent's lifetime token total, or "" when zero. */
function formatLifetimeTokens(o: { lifetimeUsage: LifetimeUsage }): string {
  const t = getLifetimeTotal(o.lifetimeUsage);
  return t > 0 ? formatTokens(t) : "";
}

/**
 * Create an AgentActivity state and spawn callbacks for tracking tool usage.
 * Used by both foreground and background paths to avoid duplication.
 */
function createActivityTracker(maxTurns?: number, onStreamUpdate?: () => void) {
  const state: AgentActivity = {
    activeTools: new Map(),
    toolUses: 0,
    turnCount: 1,
    maxTurns,
    responseText: "",
    session: undefined,
  };

  const callbacks = {
    onToolActivity: (activity: { type: "start" | "end"; toolName: string }) => {
      if (activity.type === "start") {
        state.activeTools.set(activity.toolName + "_" + Date.now(), activity.toolName);
      } else {
        for (const [key, name] of state.activeTools) {
          if (name === activity.toolName) { state.activeTools.delete(key); break; }
        }
        state.toolUses++;
      }
      onStreamUpdate?.();
    },
    onTextDelta: (_delta: string, fullText: string) => {
      state.responseText = fullText;
      onStreamUpdate?.();
    },
    onTurnEnd: (turnCount: number) => {
      state.turnCount = turnCount;
      onStreamUpdate?.();
    },
    onSessionCreated: (session: any) => {
      state.session = session;
    },
    // Spend is accumulated on the AgentRecord (agent-manager), which is what
    // every surface reads; this callback exists here only to repaint on it.
    onAssistantUsage: (_usage: LifetimeUsage) => {
      onStreamUpdate?.();
    },
  };

  return { state, callbacks };
}

/**
 * Advertised thinking levels, ordered to mirror pi-ai's EXTENDED_THINKING_LEVELS
 * (`off` + every `ThinkingLevel`). Single source for the Agent tool description,
 * the generated-agent template, and the `/agents` wizard so these lists can't
 * drift behind pi again (#147). Availability of any level still depends on the
 * host pi version and the selected model — pi clamps unsupported levels down.
 */
const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

/** Human-readable status label for agent completion. */
function getStatusLabel(status: string, error?: string): string {
  switch (status) {
    case "error": return `Error: ${error ?? "unknown"}`;
    case "aborted": return "Aborted (max turns exceeded)";
    case "steered": return "Wrapped up (turn limit)";
    case "stopped": return "Stopped";
    default: return "Done";
  }
}

/** Format a structured task notification matching Claude Code's <task-notification> XML. */
function formatTaskNotification(record: AgentRecord, resultMaxLen: number, showCost = false): string {
  const status = getStatusLabel(record.status, record.error);
  const durationMs = record.completedAt ? record.completedAt - record.startedAt : 0;
  const totalTokens = getLifetimeTotal(record.lifetimeUsage);
  const contextPercent = getSessionContextPercent(record.session);
  const ctxXml = contextPercent !== null ? `<context_percent>${Math.round(contextPercent)}</context_percent>` : "";
  const compactXml = record.compactionCount ? `<compactions>${record.compactionCount}</compactions>` : "";
  // Only under `showCost`: this is LLM context, and a figure the orchestrator
  // did not ask for is a figure it may start reporting unprompted.
  const cost = showCost ? getLifetimeCost(record.lifetimeUsage) : 0;
  const costXml = cost > 0 ? `<estimated_cost_usd>${cost.toFixed(4)}</estimated_cost_usd>` : "";

  const resultPreview = record.result
    ? record.result.length > resultMaxLen
      ? record.result.slice(0, resultMaxLen) + "\n...(truncated, use get_subagent_result for full output)"
      : record.result
    : "No output.";

  return [
    `<task-notification>`,
    `<task-id>${record.id}</task-id>`,
    record.toolCallId ? `<tool-use-id>${escapeXml(record.toolCallId)}</tool-use-id>` : null,
    record.outputFile ? `<output-file>${escapeXml(record.outputFile)}</output-file>` : null,
    `<status>${escapeXml(status)}</status>`,
    `<summary>Agent "${escapeXml(record.description)}" ${record.status}${getStatusNote(record.status)}</summary>`,
    `<result>${escapeXml(resultPreview)}</result>`,
    `<usage><total_tokens>${totalTokens}</total_tokens><tool_uses>${record.toolUses}</tool_uses>${ctxXml}${compactXml}${costXml}<duration_ms>${durationMs}</duration_ms></usage>`,
    `</task-notification>`,
  ].filter(Boolean).join('\n');
}

/** Build AgentDetails from a base + record-specific fields. */
function buildDetails(
  base: Pick<AgentDetails, "displayName" | "description" | "subagentType" | "modelName" | "tags">,
  record: { toolUses: number; startedAt: number; completedAt?: number; status: string; error?: string; id?: string; session?: any; lifetimeUsage: LifetimeUsage },
  activity?: AgentActivity,
  overrides?: Partial<AgentDetails>,
): AgentDetails {
  return {
    ...base,
    toolUses: record.toolUses,
    tokens: formatLifetimeTokens(record),
    // Raw, and unconditional: `tokens` is preformatted because it is one stat,
    // but a cost is joined by "·" in one surface, "," in another and "|" in a
    // third — so it travels as a number and each renderer punctuates its own.
    cost: getLifetimeCost(record.lifetimeUsage),
    turnCount: activity?.turnCount,
    maxTurns: activity?.maxTurns,
    durationMs: (record.completedAt ?? Date.now()) - record.startedAt,
    status: record.status as AgentDetails["status"],
    agentId: record.id,
    error: record.error,
    ...overrides,
  };
}

/** Build notification details for the custom message renderer. */
function buildNotificationDetails(record: AgentRecord, resultMaxLen: number, activity?: AgentActivity): NotificationDetails {
  const totalTokens = getLifetimeTotal(record.lifetimeUsage);

  return {
    id: record.id,
    description: record.description,
    status: record.status,
    toolUses: record.toolUses,
    turnCount: activity?.turnCount ?? 0,
    maxTurns: activity?.maxTurns,
    totalTokens,
    // Carried unconditionally; the renderer gates on the setting. Details are
    // data, and a notification rendered before a mid-session toggle should not
    // be stuck with the old answer.
    totalCost: getLifetimeCost(record.lifetimeUsage),
    durationMs: record.completedAt ? record.completedAt - record.startedAt : 0,
    outputFile: record.outputFile,
    error: record.error,
    resultPreview: record.result
      ? record.result.length > resultMaxLen
        ? record.result.slice(0, resultMaxLen) + "…"
        : record.result
      : "No output.",
  };
}

/**
 * Format an agent's tool scope for the Agent tool description.
 *
 * This suffix describes BUILT-IN scope only — extension tools are resolved when
 * the agent runs (extensions can register asynchronously), so they cannot be
 * enumerated while the description is being built. That is why an agent with
 * `tools: "*, ext:mcp/search"` renders "*" and always has.
 *
 * Two distinctions matter, both of them capability claims the orchestrator acts on:
 *
 * - absent vs empty. `builtinToolNames: undefined` means the agent never narrowed
 *   its tools (the shipped defaults); `[]` is what `tools: none` and an `ext:`-only
 *   `tools:` parse to, and the runtime really does hand those agents no built-ins.
 *   Rendering both "*" tells the orchestrator a tool-less agent can run `bash`.
 * - empty-with-extensions vs empty-without. Zero built-ins does NOT imply zero
 *   tools: `tools: none` alongside `extensions:` still surfaces every extension
 *   tool (see test/fixtures/.pi/agents/tools-none.md, which expects three). Calling
 *   that "none" understates the agent instead of overstating it — better, but still
 *   wrong, and it would route work away from the only agent able to do it. "none"
 *   is therefore reserved for agents that genuinely can call nothing: `isolated`
 *   agents and those with `extensions: false`.
 */
export function formatToolsSuffix(cfg: AgentConfig | undefined): string {
  const tools = cfg?.builtinToolNames;
  if (!tools) return "*";
  if (tools.length === 0) {
    // `isolated` overrides extensions to false in the runner, so both mean the
    // agent has no extension tools either — and then it truly has nothing.
    const noExtensionTools = cfg?.isolated === true || cfg?.extensions === false;
    return noExtensionTools ? "none" : "no built-ins, extension tools only";
  }
  const isFullSet =
    tools.length === BUILTIN_TOOL_NAMES.length
    && BUILTIN_TOOL_NAMES.every((t) => tools.includes(t));
  return isFullSet ? "*" : tools.join(", ");
}

/** CLI flag that runs a workflow script at session start. */
export const WORKFLOW_FILE_FLAG = "subagents-workflow-file";

/**
 * The session ObservationProjection's read cap (its maxQuery). The inspector's linked topology wiring reads relation
 * pages of exactly this size, so a slice never asks for more rows than the projection can return (wb-6ze.24).
 */
export const WORKBENCH_PROJECTION_MAX_QUERY = 40;
/**
 * The bar viewport of the inspector timeline view, in cells: the columns of the workbench.timeline/v1 lane model the menu
 * builds (wb-6ze.35). Fixed rather than read from the terminal, so the model is rebuilt only on a projection change or a
 * window, zoom or pan change. 24 cells fit the bar area the timeline view leaves at the 80-column overlay (docs/workbench/02
 * WB-028), so a bar the model places inside its viewport is never cut by the screen.
 */
export const WORKBENCH_TIMELINE_COLUMNS = 24;
/**
 * The bottleneck cap of the inspector overview's attention panel: how many producer-stated open intervals the
 * workbench.attention/v1 report lists, longest first (wb-6ze.36). The selector's documented default, declared here so the
 * wiring passes a cap the host stated rather than a literal; the report examines one projection page of
 * WORKBENCH_PROJECTION_MAX_QUERY nodes, and rows the overlay cannot fit are dropped from the bottom and counted.
 */
export const WORKBENCH_ATTENTION_BOTTLENECKS = 5;

/**
 * Re-exported from where they now live, because this is where they were
 * defined and a consumer (or a test) that matched a session entry on
 * {@link WORKFLOW_ENTRY_TYPE} imports it from here.
 */
export { FOREIGN_WORKFLOW_TOOL_NAMES, WORKFLOW_ENTRY_TYPE, type WorkflowEntryData, workflowEntryData };

/** Git gives a candidate basis, not an immutable checkout or a producer verification verdict.
 * Include HEAD, index and Git-visible tracked/untracked bytes (not ignored files); refuse to assert a measured basis
 * when this bounded survey cannot account for every changed path safely.
 */
function workspaceCandidateBasis(cwd: string): { sourceBasis: string; state: "measured" | "unknown" } {
  const unavailable = { sourceBasis: "unknown:git-unavailable", state: "unknown" } as const;
  const git = (...args: string[]) => execFileSync("git", ["-C", cwd, ...args], {
    timeout: 5_000, maxBuffer: 2 * 1024 * 1024, encoding: "buffer", stdio: ["ignore", "pipe", "ignore"],
  });
  try {
    const scope = realpathSync(cwd);
    const root = realpathSync(git("rev-parse", "--show-toplevel").toString("utf8").trim());
    if (scope !== root && !scope.startsWith(`${root}${sep}`)) return unavailable;
    // Run path-list commands at the Git top level: ls-files otherwise emits
    // names relative to cwd, which would hash the wrong file for a subdirectory.
    const atRoot = (...args: string[]) => execFileSync("git", ["-C", root, ...args], {
      timeout: 5_000, maxBuffer: 2 * 1024 * 1024, encoding: "buffer", stdio: ["ignore", "pipe", "ignore"],
    });
    const tree = atRoot("rev-parse", "HEAD^{tree}").toString("utf8").trim();
    if (!/^[a-f0-9]{40,64}$/.test(tree)) return unavailable;
    // Index stage entries distinguish staged edits from HEAD; all Git-visible
    // file bytes are measured, not merely git status labels.
    const index = atRoot("ls-files", "--stage", "-z");
    // Include every Git-visible path, not only a status subset: paths flagged
    // assume-unchanged can otherwise mutate invisibly to ls-files -m.
    const changed = atRoot("ls-files", "--cached", "--others", "--exclude-standard", "-z");
    const names = changed.toString("utf8").split("\0").filter(Boolean);
    if (names.length > 2_000 || new Set(names).size > 2_000) return unavailable;
    const files: { path: string; digest: string; bytes: number }[] = [];
    let totalBytes = 0;
    for (const name of [...new Set(names)].sort()) {
      const candidate = resolve(root, name);
      const rel = relative(root, candidate);
      if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return unavailable;
      const stat = lstatSync(candidate, { throwIfNoEntry: false });
      if (!stat) { files.push({path: name, digest: "deleted", bytes: 0}); continue; }
      if (!stat.isFile() || stat.size > 32 * 1024 * 1024 || totalBytes + stat.size > 32 * 1024 * 1024 ||
        realpathSync(candidate) !== candidate) return unavailable;
      const bytes = readFileSync(candidate);
      totalBytes += bytes.length;
      files.push({path: name, digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`, bytes: bytes.length});
    }
    return { sourceBasis: identityDigest("git-candidate", { root, tree, index: `sha256:${createHash("sha256").update(index).digest("hex")}`, files }), state: "measured" };
  } catch { return unavailable; }
}

/**
 * wb-4ap.17: the host's own reading of a package repository's HEAD at a gate.run root (`git rev-parse HEAD` and `HEAD^{tree}`),
 * which the forge_gate_run observer compares with the reply's run-start pin when the reply settles. Undefined when git cannot
 * answer (no repository, an unborn branch, git unavailable); a reading is never repaired.
 */
export function observedPackageHead(root: string): ForgeObservedHead | undefined {
  const revision = (spec: string): string => execFileSync("git", ["-C", root, "rev-parse", "--verify", "--quiet", spec], {
    timeout: 5_000, maxBuffer: 64 * 1024, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
  }).trim();
  try {
    return { commit: revision("HEAD"), tree: revision("HEAD^{tree}") };
  } catch {
    return undefined;
  }
}

/**
 * What a caller other than Pi may hand the extension factory (wb-72c). Pi's extension loader calls the factory with its API
 * alone, so in a Pi session every field is absent and the factory behaves exactly as it always has. The injection exists for the
 * native-load notify suites (test/helpers/native-load-notify.ts, which drives the DIRECT-CALLER SITES row of
 * test/workbench-sanitizer-corpus.test.ts and test/workbench-native-load-notify.test.ts): they reach the real notify path with a
 * load that fails with their own text and replace no module. It is not a second loader. The function hosting field (wb-4bxo,
 * packet P04) is how a host composes workflow_execute's function branch: test/workbench-registered-function.test.ts drives the
 * registered tools with one injected installed host through it. No Pi session sets it, so a Pi session composes no function
 * hosting and workflow_execute refuses every function definition as unsupported-definition-kind, as it did before the branch.
 */
export interface SubagentsExtensionInjection {
  /** What registerWorkbenchTools awaits before the Workbench tools register; native-modules.ts loadWorkbenchNative when absent. */
  readonly loadWorkbenchNative?: () => Promise<unknown>;
  /** workflow_execute's function hosting (execute-tool.ts WorkflowFunctionHosting); absent in a Pi session. */
  readonly functionHosting?: WorkflowFunctionHosting;
}

/** The fixed error text of a hosted function run that settled with a rejection: none of the producer's text reaches the store. */
const FUNCTION_RUN_FAILED = "the installed host settled the function's run with a failure";
/** The fixed refusal of a hosted function launch whose intent row did not reach its journal (wb-mwsy): the host is not started. */
const FUNCTION_INTENT_UNWRITTEN = "the invocation intent row did not reach the journal; the installed host was not started";
/** The effect class of a hosted function run's journal rows: the chain's grant is a source write. */
const FUNCTION_EFFECT_CLASS = "write";

/**
 * The evidence reference a Claude stream observation lists for its session's last message: the F1 identity-ref closure of
 * runWorkflowTask (wb-72c). A reference is an identity, not display text, and docs/workbench/20 lists claude-message:<uuid> only
 * when exact, so the id goes through the one helper as an identity check (the forge-evidence.ts operationIdOf shape): it is listed
 * verbatim when the label layout at the 120 bound leaves it unchanged, and withheld otherwise, never repaired into a reference
 * the session did not report. An absent or empty id lists nothing.
 */
export function claudeMessageEvidenceRef(lastMessageId: string | undefined): string | undefined {
  if (!lastMessageId) return undefined;
  return sanitizeWorkbenchText(lastMessageId, 120, "label") === lastMessageId ? `claude-message:${lastMessageId}` : undefined;
}

export default function (pi: ExtensionAPI, injected: SubagentsExtensionInjection = {}) {
  // Child AgentSessions load normal extensions. Re-entering this extension there
  // would create another manager and leak handlers. Nested orchestration is
  // injected as scoped custom tools by the existing manager instead.
  if (inChildSessionContext()) return;

  // ---- Register custom notification renderer ----
  pi.registerMessageRenderer<NotificationDetails>(
    "subagent-notification",
    (message, { expanded }, theme) => {
      const d = message.details;
      if (!d) return undefined;

      function renderOne(d: NotificationDetails): string {
        const isError = d.status === "error" || d.status === "stopped" || d.status === "aborted";
        const icon = isError ? theme.fg("error", "✗") : theme.fg("success", "✓");
        const statusText = isError ? d.status
          : d.status === "steered" ? "completed (steered)"
          : "completed";

        // Line 1: icon + agent description + status
        let line = `${icon} ${theme.bold(d.description)} ${theme.fg("dim", statusText)}`;

        // Line 2: stats
        const parts: string[] = [];
        if (d.turnCount > 0) parts.push(formatTurns(d.turnCount, d.maxTurns));
        if (d.toolUses > 0) parts.push(`${d.toolUses} tool use${d.toolUses === 1 ? "" : "s"}`);
        if (d.totalTokens > 0) parts.push(formatTokens(d.totalTokens));
        if (showCost) {
          const costText = formatCost(d.totalCost ?? 0);
          if (costText) parts.push(costText);
        }
        if (d.durationMs > 0) parts.push(formatMs(d.durationMs));
        if (parts.length) {
          line += "\n  " + parts.map(p => theme.fg("dim", p)).join(" " + theme.fg("dim", "·") + " ");
        }

        // Line 3: result preview (collapsed) or full (expanded)
        if (expanded) {
          const lines = d.resultPreview.split("\n").slice(0, 30);
          for (const l of lines) line += "\n" + theme.fg("dim", `  ${l}`);
        } else {
          const preview = d.resultPreview.split("\n")[0]?.slice(0, 80) ?? "";
          line += "\n  " + theme.fg("dim", `⎿  ${preview}`);
        }

        // Line 4: output file link (if present)
        if (d.outputFile) {
          line += "\n  " + theme.fg("muted", `transcript: ${d.outputFile}`);
        }

        return line;
      }

      const all = [d, ...(d.others ?? [])];
      const rendered = all.map(renderOne);
      // A group of agents lands as one notification, and the number a user wants
      // from it is what the batch cost — not four figures to add up by hand.
      // Derived from the per-agent details rather than carried alongside them:
      // one source, so the total can never disagree with the rows above it.
      if (showCost && all.length > 1) {
        const total = formatCost(all.reduce((sum, a) => sum + (a.totalCost ?? 0), 0));
        if (total) {
          const tokens = all.reduce((sum, a) => sum + a.totalTokens, 0);
          rendered.unshift(theme.fg("dim", `${all.length} agents · ${formatTokens(tokens)} · ${total}`));
        }
      }
      return new Text(rendered.join("\n"), 0, 0);
    }
  );

  // ---- Workflow run rendered as a session entry ----
  // A workflow launched from the CLI flag has no tool call to hang its result
  // card on, so it renders here instead — through the SAME layout the tool
  // result uses, not a second one. Custom entries with no registered renderer
  // are silently dropped by the host, which is why this is registered at
  // activation rather than lazily.
  pi.registerEntryRenderer<WorkflowEntryData>(WORKFLOW_ENTRY_TYPE, (entry, _options, theme) =>
    renderWorkflowEntryCard(entry.data, theme));

  // Registered at activation; READ from session_start. The host applies CLI
  // values after every extension factory has run, so `getFlag` here would only
  // ever hand back the registered default (see the read site below).
  pi.registerFlag(WORKFLOW_FILE_FLAG, {
    type: "string",
    description:
      `Run a workflow script at startup: --${WORKFLOW_FILE_FLAG}=<path>. ` +
      "Use the `=` form — the space form consumes the next argument, which would swallow a following prompt.",
  });

  // Read directly rather than waiting for applyAndEmitLoaded below: this decides
  // the initial load, which happens hundreds of lines before settings are applied.
  let strictAgentFiles = loadSettings(process.cwd()).strictAgentFiles === true;

  /** Reload agents from project/global custom agent dirs and merge with defaults (called on init and each Agent invocation). */
  const reloadCustomAgents = (strict = false) => {
    const userAgents = loadCustomAgents(process.cwd(), strict);
    registerAgents(userAgents);
  };

  // Initial load — the only strict one. A bad edit mid-session must not kill the
  // session on the next unrelated spawn, so every later reload keeps warning.
  reloadCustomAgents(strictAgentFiles);

  // ---- Agent activity tracking + widget ----
  const agentActivity = new Map<string, AgentActivity>();

  // ---- Usage reporting (both off by default; see SubagentsSettings) ----
  /** Attach subagent spend to tool results, so the parent session counts it. */
  let reportUsage = false;
  function isReportUsageEnabled(): boolean { return reportUsage; }
  function setReportUsage(b: boolean): void {
    reportUsage = b;
    // Whatever accumulated while it was on is stale the moment it goes off:
    // draining it later would bill the parent for a window the user opted out
    // of, in one lump, on some unrelated later tool call.
    if (!b) pendingUsage.drain();
  }
  /** Show `~$X` next to token counts in the subagent surfaces. */
  let showCost = false;
  function isShowCostEnabled(): boolean { return showCost; }
  function setShowCost(b: boolean): void { showCost = b; widget.update(); fleet.update(); }
  /** Name the model and thinking level on the widget's running rows. */
  let showModel = false;
  function isShowModelEnabled(): boolean { return showModel; }
  function setShowModel(b: boolean): void { showModel = b; widget.update(); }
  /**
   * How much of the conversation viewer renders as Markdown. Read through a
   * getter by the viewer rather than captured like `showCost`, because the
   * viewer's `m` key writes back here while the overlay is on screen.
   */
  let viewerMarkdown: ViewerMarkdownMode = "assistant";
  function getViewerMarkdown(): ViewerMarkdownMode { return viewerMarkdown; }
  function setViewerMarkdown(mode: ViewerMarkdownMode): void { viewerMarkdown = mode; }
  /**
   * The viewer's `m` key, from either entry point: set the mode and persist it,
   * so the key and `/agents → Settings` stay one setting rather than one per
   * entry point. `ctx` carries only the warning a failed write notifies with,
   * and the fleet list may be acting without one.
   */
  function chooseViewerMarkdown(mode: ViewerMarkdownMode, ctx?: ExtensionCommandContext): void {
    setViewerMarkdown(mode);
    persistSettings(ctx, `Viewer markdown set to ${mode}`);
  }
  const pendingUsage = new PendingUsagePool();

  // ---- Cancellable pending notifications ----
  // Holds notifications briefly so get_subagent_result can cancel them
  // before they reach pi.sendMessage (fire-and-forget).
  const pendingNudges = new Map<string, ReturnType<typeof setTimeout>>();
  const NUDGE_HOLD_MS = 200;
  // A queued result wait must observe completion before its held notification
  // can fire, so successful waits can still suppress that redundant nudge.
  const QUEUE_WAIT_POLL_MS = Math.floor(NUDGE_HOLD_MS / 4);

  function scheduleNudge(key: string, send: () => void, delay = NUDGE_HOLD_MS) {
    cancelNudge(key);
    pendingNudges.set(key, setTimeout(() => {
      pendingNudges.delete(key);
      try { send(); } catch { /* ignore stale completion side-effect errors */ }
    }, delay));
  }

  function cancelNudge(key: string) {
    const timer = pendingNudges.get(key);
    if (timer != null) {
      clearTimeout(timer);
      pendingNudges.delete(key);
    }
  }

  // ---- Individual nudge helper (async join mode) ----
  function emitIndividualNudge(record: AgentRecord) {
    if (record.resultConsumed) return;  // re-check at send time

    const notification = formatTaskNotification(record, 500, showCost);
    const footer = record.outputFile ? `\nFull transcript available at: ${record.outputFile}` : '';

    pi.sendMessage<NotificationDetails>({
      customType: "subagent-notification",
      content: notification + footer,
      display: true,
      details: buildNotificationDetails(record, 500, agentActivity.get(record.id)),
    }, { deliverAs: "followUp", triggerTurn: true });
  }

  function sendIndividualNudge(record: AgentRecord) {
    agentActivity.delete(record.id);
    widget.markFinished(record.id);
    fleet.onAgentFinished(record.id);
    scheduleNudge(record.id, () => emitIndividualNudge(record));
    widget.update();
  }

  // ---- Group join manager ----
  const groupJoin = new GroupJoinManager(
    (records, partial) => {
      for (const r of records) { agentActivity.delete(r.id); widget.markFinished(r.id); fleet.onAgentFinished(r.id); }

      const groupKey = `group:${records.map(r => r.id).join(",")}`;
      scheduleNudge(groupKey, () => {
        // Re-check at send time
        const unconsumed = records.filter(r => !r.resultConsumed);
        if (unconsumed.length === 0) { widget.update(); return; }

        const notifications = unconsumed.map(r => formatTaskNotification(r, 300, showCost)).join('\n\n');
        const label = partial
          ? `${unconsumed.length} agent(s) finished (partial — others still running)`
          : `${unconsumed.length} agent(s) finished`;

        const [first, ...rest] = unconsumed;
        const details = buildNotificationDetails(first, 300, agentActivity.get(first.id));
        if (rest.length > 0) {
          details.others = rest.map(r => buildNotificationDetails(r, 300, agentActivity.get(r.id)));
        }

        pi.sendMessage<NotificationDetails>({
          customType: "subagent-notification",
          content: `Background agent group completed: ${label}\n\n${notifications}\n\nUse get_subagent_result for full output.`,
          display: true,
          details,
        }, { deliverAs: "followUp", triggerTurn: true });
      });
      widget.update();
    },
    30_000,
  );

  /** Helper: build event data for lifecycle events from an AgentRecord. */
  function buildEventData(record: AgentRecord) {
    const durationMs = record.completedAt ? record.completedAt - record.startedAt : Date.now() - record.startedAt;
    // All three fields are lifetime-accumulated (Σ over every assistant message_end),
    // so they survive compaction together — input + output ≤ total always.
    // tokens is omitted when nothing was ever produced (e.g. agent errored before
    // any message_end fired), preserving prior payload shape.
    const u = record.lifetimeUsage;
    const total = getLifetimeTotal(u);
    const tokens = total > 0
      ? { input: u.input, output: u.output, total }
      : undefined;
    // The whole run's spend as a pi `Usage` — pi's convention for handing spend
    // to a consumer, so `usage.cost.total` and `usage.cacheRead` are where a
    // listener already expects them and anything pi adds to `Usage` arrives
    // without a change here. Omitted when nothing was spent, so "spent nothing"
    // and "never ran" stay distinguishable. Ungated by `showCost`: that setting
    // governs what a human is shown, not what the event carries.
    //
    // `tokens` above is the other convention, kept as it shipped: a flat view
    // model like pi's own `SessionStats`, carrying the DISPLAY total, which
    // excludes cacheRead (#38). The two answer different questions and neither
    // derives from the other.
    const usage = toReportedUsage(u);
    return {
      id: record.id,
      type: record.type,
      description: record.description,
      result: record.result,
      error: record.error,
      status: record.status,
      toolUses: record.toolUses,
      durationMs,
      tokens,
      usage,
    };
  }

  // Background completion: route through group join or send individual nudge
  const manager = new AgentManager((record) => {
    // Owned children — nested, or a workflow's — report only through their
    // owner: the parent's scoped tools, or the workflow's card, notification
    // and dialog. Keep them out of top-level lifecycle, transcript,
    // notification, and UI channels.
    if (!isTopLevelAgent(record)) return;

    // Emit lifecycle event based on terminal status
    const isError = record.status === "error" || record.status === "stopped" || record.status === "aborted";
    const eventData = buildEventData(record);
    if (isError) {
      pi.events.emit("subagents:failed", eventData);
    } else {
      pi.events.emit("subagents:completed", eventData);
    }

    // Persist final record for cross-extension history reconstruction
    pi.appendEntry("subagents:record", {
      id: record.id, type: record.type, description: record.description,
      status: record.status, result: record.result, error: record.error,
      startedAt: record.startedAt, completedAt: record.completedAt,
    });

    // Skip notification if result was already consumed via get_subagent_result
    if (record.resultConsumed) {
      agentActivity.delete(record.id);
      widget.markFinished(record.id);
      fleet.onAgentFinished(record.id);
      widget.update();
      return;
    }

    // If this agent is pending batch finalization (debounce window still open),
    // don't send an individual nudge — finalizeBatch will pick it up retroactively.
    if (currentBatchAgents.some(a => a.id === record.id)) {
      widget.update();
      return;
    }

    const result = groupJoin.onAgentComplete(record);
    if (result === 'pass') {
      sendIndividualNudge(record);
    }
    // 'held' → do nothing, group will fire later
    // 'delivered' → group callback already fired
    widget.update();
  }, undefined, (record) => {
    if (!isTopLevelAgent(record)) return;
    // Agent-tool spawns refresh these surfaces in their tool handler, but RPC
    // and scheduler spawns enter through the manager directly.
    if (currentCtx?.hasUI) {
      widget.ensureTimer();
      widget.update();
      fleet.ensureTimer();
      fleet.update();
    }
    // Emit started event when agent transitions to running (including from queue)
    pi.events.emit("subagents:started", {
      id: record.id,
      type: record.type,
      description: record.description,
    });
  }, (record, info) => {
    if (!isTopLevelAgent(record)) return;
    // Emit compacted event when agent's session compacts (preserves count on record).
    pi.events.emit("subagents:compacted", {
      id: record.id,
      type: record.type,
      description: record.description,
      reason: info.reason,
      tokensBefore: info.tokensBefore,
      compactionCount: record.compactionCount,
    });
  }, (_record, usage) => {
    // Every assistant message from every agent — nested included, exactly once.
    // Parked here until a tool result can carry it back to the parent session;
    // see `PendingUsagePool`. Skipped entirely when the feature is off, so no
    // pool grows in a session that will never drain it.
    if (reportUsage) pendingUsage.add(usage);
  });

  // Expose manager via Symbol.for() global registry for cross-package access.
  // Standard Node.js pattern for cross-package singletons (used by OpenTelemetry, etc.).
  // Documented for callers in docs/rpc.md ("The manager registry").
  //
  // Claim the slot only if it's free: subagent sessions re-activate this
  // extension in the same process (session.bindExtensions in agent-runner.ts),
  // and unconditionally overwriting would point the registry at a short-lived
  // child manager — and the child's shutdown would then delete the root
  // session's entry. The first activation (the root session) wins; child
  // activations leave it alone.
  const MANAGER_KEY = Symbol.for("pi-subagents:manager");
  // Process-external callers may supply arbitrary options. Nested ownership and
  // config-root metadata are internal capabilities issued only by scoped tools.
  /**
   * Resolve the agent type and spawn. Trusts its options — every caller must
   * either be in-process or have gone through `spawnTopLevel` first.
   */
  const spawnResolved = (piRef: any, ctxRef: any, type: string, prompt: string, options: any) => {
    // Cross-extension callers get the same dispatch contract as the LLM (#183).
    // The RPC layer already throws for an unresolvable model rather than falling
    // back silently; a bad agent type should not be quieter. Throws become error
    // envelopes at the RPC boundary. Reload first so an agent file added mid
    // session is spawnable here too, not only through the Agent tool.
    reloadCustomAgents();
    const dispatch = resolveSpawnType(type);
    if (!dispatch.ok) throw new Error(dispatch.message);
    // Every programmatic spawn lands here — cross-extension RPC, both `@handle`
    // mention paths, and the `Symbol.for("pi-subagents:manager")` registry — and
    // none came through the Agent tool, which is where the UI activity tracker is
    // otherwise created. Without one the widget and FleetView have no tool name
    // and no turn count, so the row reads `thinking…` for the agent's whole life
    // while the header's tool-use count climbs beside it (#181). Double-tracking
    // is not possible: the Agent tool calls `manager.spawn` directly. The tracker
    // callbacks are the funnel's own — a caller's are not honoured, since a
    // half-wired tracker renders worse than none.
    //
    // The turn limit is resolved rather than read off `options`, which a mention
    // spawn deliberately omits so the agent's own config can decide: a tracker
    // built with `undefined` renders `↻3` where the Agent tool renders `↻3≤20`.
    // Like the tool's own, it is a prediction — editing the agent file mid-run
    // leaves the displayed ceiling stale.
    const { state, callbacks } = createActivityTracker(resolveEffectiveMaxTurns(dispatch.type, options?.maxTurns));
    // Repaints are left to the manager's `onStart` callback, which already starts
    // the widget/fleet timers for agents that enter this way.
    const id = manager.spawn(piRef, ctxRef, dispatch.type, prompt, { ...options, ...callbacks });
    agentActivity.set(id, state);
    return id;
  };

  const spawnTopLevel = (piRef: any, ctxRef: any, type: string, prompt: string, options: any) => {
    const safeOptions = { ...(options ?? {}) };
    delete safeOptions.parentAgentId;
    // Internal too: a forged value would hide an RPC-spawned agent inside
    // someone else's workflow, and take it out of the concurrency pool with it.
    delete safeOptions.workflowId;
    delete safeOptions.depth;
    delete safeOptions.maxSubagentDepth;
    delete safeOptions.configCwd;
    // Also internal: it names a transcript directory, so a forged value would
    // be a path-traversal primitive.
    delete safeOptions.rootSessionId;
    // Worse than rootSessionId: this one names a file to OPEN and replay as a
    // conversation. Only the mention dispatcher may set it, and only from a
    // path this extension itself recorded — never from anything a caller sent.
    delete safeOptions.resumeSessionFile;
    // Bypasses handle allocation, so a forged value would duplicate a live
    // agent's name and make `@handle` ambiguous. Same rule: dispatcher only.
    delete safeOptions.reclaim;
    // Every spawn through here is DETACHED — the caller gets an id back and
    // awaits nothing. A forged `blocking` would charge it to the foreground
    // pool and could defer it behind a queue whose gate nobody is holding.
    delete safeOptions.blocking;
    return spawnResolved(piRef, ctxRef, type, prompt, safeOptions);
  };

  /**
   * Resolve a tool's `agent_id` as an id OR a handle, so the model addresses
   * agents by the same names the user types. Ids are tried first, keeping the
   * existing behaviour exact — a handle is only consulted when the string is
   * not an id at all. Only live records: a tombstone has nothing to steer and
   * no result to read. Callers still enforce the nested-ownership rejection.
   */
  const resolveAgentRef = (ref: string): AgentRecord | undefined => {
    const byId = manager.getRecord(ref);
    if (byId) return byId;
    const resolved = manager.resolveMention(ref);
    return resolved?.kind === "live" ? resolved.record : undefined;
  };

  const registryEntry = {
    waitForAll: () => manager.waitForAll(),
    hasRunning: () => manager.hasRunning(),
    spawn: spawnTopLevel,
    getRecord: (id: string) => {
      const record = manager.getRecord(id);
      return record !== undefined && isTopLevelAgent(record) ? record : undefined;
    },
  };
  const ownsManagerRegistry = (globalThis as any)[MANAGER_KEY] === undefined;
  if (ownsManagerRegistry) {
    (globalThis as any)[MANAGER_KEY] = registryEntry;
  }

  // --- Cross-extension RPC via pi.events ---
  let currentCtx: ExtensionContext | undefined;
  // RPC handlers + the `subagents:ready` broadcast are wired on `session_start`
  // (a bound lifecycle event), not at factory time. pi runs every extension
  // factory before the `extensions:` filter and only fires lifecycle events for
  // survivors, so a child session that filtered pi-subagents out never reaches
  // session_start — and must not advertise or answer RPC it can't service
  // (currentCtx would stay undefined → spawn always "No active session"). Gating
  // here makes a filtered session behave like an absent one (#142).
  let rpcHandle: RpcHandle | undefined;
  /** Whether the `@handle` autocomplete wrapper has been stacked on pi's provider. */
  let mentionProviderRegistered = false;

  // ---- Subagent scheduler ----
  // Session-scoped: store is constructed inside session_start once sessionId
  // is available. Mirrors pi-chonky-tasks's session-scoped task store —
  // schedules reset on /new, restore on /resume.
  const scheduler = new SubagentScheduler();

  function startScheduler(ctx: ExtensionContext) {
    try {
      const sessionId = ctx.sessionManager?.getSessionId?.();
      if (!sessionId) return;  // sessionId not yet available — try again on next event
      const path = resolveStorePath(ctx.cwd, sessionId);
      const store = new ScheduleStore(path);
      scheduler.start(pi, ctx, manager, store);
      pi.events.emit("subagents:scheduler_ready", { sessionId, jobCount: store.list().length });
    } catch (err) {
      // Scheduling is non-essential — log and move on so the rest of the
      // extension keeps working if e.g. .pi/ is unwritable.
      console.warn("[pi-subagents] Failed to start scheduler:", err);
    }
  }

  // Capture ctx from session_start for RPC spawn handler + start the scheduler.
  // This also wires the RPC handlers and broadcasts readiness — on the first
  // bound session_start, so a filtered-out activation never advertises (#142).
  pi.on("session_start", async (_event, ctx) => {
    currentCtx = ctx;
    if (ctx.hasUI) {
      widget.setUICtx(ctx.ui);
      fleet.setUICtx(ctx.ui as any);
    }
    manager.clearCompleted(true);
    // Guard mirrors the `!scheduler.isActive()` pattern below: session_start
    // fires once per activation, but a double-bind must not leak listeners.
    if (!rpcHandle) {
      rpcHandle = registerRpcHandlers({
        events: pi.events,
        pi,
        getCtx: () => currentCtx,
        manager: {
          spawn: spawnTopLevel,
          awaitStartup: (id) => manager.awaitStartup(id),
          getRecord: (id) => manager.getRecord(id),
          // Unguarded on purpose: the stop handler now runs the top-level check
          // itself off `getRecord`, and reports the refusal instead of the
          // "Agent not found" a false from here used to be read as.
          abort: (id) => manager.abort(id),
          consumeResult: (id) => {
            const record = resolveAgentRef(id);
            // Same guard as get_subagent_result: a running agent has no result
            // to consume, and its notification is still the caller's only
            // signal that it finished.
            if (!record || record.parentAgentId) return false;
            if (record.status === "running" || record.status === "queued") return false;
            record.resultConsumed = true;
            cancelNudge(record.id);
            return true;
          },
        },
      });
      // Broadcast readiness so extensions loaded alongside us can discover us.
      // Emitting after all factories have run (rather than at factory time)
      // also avoids the race where a consumer loaded after us misses the event.
      pi.events.emit("subagents:ready", {});
    }
    if (isSchedulingEnabled() && !scheduler.isActive()) startScheduler(ctx);
    // Stack `@handle` suggestions on pi's built-in autocomplete. Registered at
    // most once per activation: pi appends wrappers to a list it never prunes,
    // so a second call would layer a duplicate provider on the first. TUI only
    // — print mode has no such method, and RPC mode's is a no-op.
    if (ctx.mode === "tui" && !mentionProviderRegistered) {
      mentionProviderRegistered = true;
      ctx.ui.addAutocompleteProvider(current =>
        createMentionProvider(
          current,
          // Plain text, not renderAgentName: the same label FleetView and the
          // widget show, but the autocomplete description cannot carry ANSI.
          () => mentionRoster(manager, mentionTypes(), type => getConfig(type).displayName),
          isAgentMentionsEnabled,
        ),
      );
    }
    // Last, and only here: CLI flag values are applied by the host AFTER every
    // extension factory has run, so this is the earliest point the real value
    // exists. Detached inside — a workflow must not hold up session startup.
    resolveWorkflowCollisions(ctx);
    await registerWorkbenchTools(ctx);
    runWorkflowFlag(ctx);
  });

  /** Agent types `@` can start, in the shape the roster wants. */
  const mentionTypes = (): TypeInfo[] =>
    getAvailableTypes().map(name => ({ name, description: getAgentConfig(name)?.description ?? name }));

  /**
   * `@handle message` typed at the prompt addresses that agent instead of the
   * main model — Claude Code's prompt mention, same grammar (see mention.ts).
   *
   * The handle names the *agent*, not one process, so one syntax covers its
   * whole lifecycle: message it while it runs, resume it once it has finished,
   * start it if it never ran. Everything that isn't an agent mention falls
   * through untouched, which is what keeps `@src/foo.ts summarize this`, a bare
   * `@handle`, and ordinary prose working. A delivered mention costs no
   * main-model turn; the answer arrives through the ordinary completion
   * notification either way.
   */
  pi.on("input", async (event, ctx) => {
    // Never hijack text the extension layer itself submitted (pi.sendMessage,
    // scheduled prompts) — only something a person typed can be a mention.
    if (event.source === "extension" || !isAgentMentionsEnabled()) return { action: "continue" };
    // Claiming the turn is TUI only, matching the `@` completion that teaches
    // the syntax. Pi defaults `session.prompt()` to source "interactive", so a
    // headless `pi -p "@explore …"` reaches here too — and claiming it would
    // answer with silence, which the background hold cannot fix: `handled`
    // returns from prompt() before any turn starts, so the loop that patch wraps
    // never runs (it holds subagents spawned by the Agent tool MID-turn, a
    // different path). The agent would detach, `ctx.ui.notify` is a no-op
    // outside the TUI, and print mode would exit having printed nothing.
    //
    // `model` mode has none of that problem: it queues a reminder and lets the
    // turn run, so the answer is the model's own, printed as usual. It is the
    // only branch allowed to act headlessly; everything else falls through to
    // the main model exactly as it did before mentions existed.
    const canDispatchDirectly = ctx.mode === "tui";
    if (!canDispatchDirectly && getAgentMentionMode() !== "model") return { action: "continue" };

    const mention = parseMention(event.text);
    if (!mention) return { action: "continue" };

    // `@main` addresses the main conversation, never a subagent — the one name
    // `assignHandle` refuses to allocate. An explicit escape hatch for text
    // that would otherwise read as a mention, so the prefix is dropped and the
    // rest goes to the model with its attachments intact.
    if (isReservedHandle(mention.handle)) {
      return { action: "transform", text: mention.message, ...(event.images && { images: event.images }) };
    }

    // As typed first, so an agent actually called `agent-foo` wins over Claude
    // Code's `@agent-` + `foo` spelling rather than being shadowed by it.
    const alias = stripAgentPrefix(mention.handle);
    const resolved = manager.resolveMention(mention.handle)
      ?? (alias ? manager.resolveMention(alias) : undefined);

    // Steering and resuming are direct in every mode, so headless they are not
    // available at all. Falling through here rather than dropping to the start
    // path below matters: the handle names an agent that already exists, and
    // asking the model to start another one is not what was typed.
    if (resolved && !canDispatchDirectly) return { action: "continue" };

    if (resolved?.kind === "live") {
      const record = resolved.record;
      const target = `@${record.alias ?? record.handle ?? mention.handle}`;

      if (record.status === "running" || record.status === "queued") {
        // Steering interrupts after the current tool call, exactly like the
        // steer_subagent tool. Un-consume the result so the agent's reply to
        // this message is still relayed even if the LLM read its last answer.
        record.resultConsumed = false;
        manager.steer(record.id, mention.message);
        pi.events.emit("subagents:steered", { id: record.id, message: mention.message });
        ctx.ui.notify(`Sent to ${target}`, "info");
        return { action: "handled" };
      }

      if (record.session) {
        // Both derived from the record's OWN type: a mention names an existing
        // agent, so its frontmatter is what governs — `output_transcript: false`
        // must keep holding, since record.outputFile is the sole gate every
        // downstream consumer keys off and a resume must not re-open it.
        const config = getAgentConfig(record.type);
        const resumedRecord = await startBackgroundResume(ctx, record, mention.message, {
          outputTranscript: config?.outputTranscript ?? getOutputTranscriptDefault(),
          maxTurns: normalizeMaxTurns(config?.maxTurns ?? getDefaultMaxTurns()),
        });
        ctx.ui.notify(
          resumedRecord ? `Resuming ${target}` : `Could not resume ${target} — it is still running.`,
          resumedRecord ? "info" : "warning",
        );
        return { action: "handled" };
      }
      // A live record with no session never got far enough to continue, so it
      // falls through to the start-fresh path below, like Claude's
      // `no_transcript`.
    }

    // Evicted, but its conversation is still on disk: reopen it. This is an
    // ordinary spawn carrying a session file, so the new record picks up the
    // widget, fleet row, transcript and completion notification unchanged —
    // and `reclaim` hands it back the names the tombstone was holding.
    if (resolved?.kind === "tombstone") {
      const entry = resolved.entry;
      const target = `@${entry.alias ?? entry.handle}`;

      // Checked here rather than left to SessionManager.open: that runs inside
      // runAgent, whose rejection lands on the record as an agent error, not in
      // the catch below. A `/new` in another pi window or a manual delete makes
      // the conversation unrecoverable (Claude Code's `not_reachable`), so drop
      // the entry — a row that can only ever fail is worse than none — and say
      // so rather than quietly sending this message to an unrelated agent.
      if (!existsSync(entry.sessionFile)) {
        manager.dropTombstone(entry.handle);
        ctx.ui.notify(`Could not resume ${target} — its session is gone.`, "warning");
        return { action: "handled" };
      }

      // The Agent tool deliberately falls back to general-purpose for a type it
      // cannot resolve (#183), which covers a deleted file AND a merely
      // disabled one. A resume must not inherit that: reopening this
      // conversation under a different agent's prompt and tools is not
      // continuing it, and the new record would re-tombstone under the
      // substitute, so the handle would never find its way back.
      reloadCustomAgents();
      const dispatch = resolveSpawnType(entry.type);
      if (!dispatch.ok || dispatch.fellBackFrom !== undefined) {
        // The tombstone stays: re-enabling the agent makes the handle work
        // again, which a drop would foreclose.
        ctx.ui.notify(`Could not resume ${target} — the ${entry.type} agent is no longer available.`, "warning");
        return { action: "handled" };
      }

      try {
        // spawnResolved, not spawnTopLevel: the latter strips
        // `resumeSessionFile` and `reclaim` as untrusted. This path is the
        // exception — both come from a tombstone this extension wrote.
        const id = spawnResolved(pi, ctx, dispatch.type, mention.message, {
          description: entry.description,
          reclaim: { handle: entry.handle, alias: entry.alias },
          resumeSessionFile: entry.sessionFile,
          isBackground: true,
        });
        // The agent may still be starting — wait, so a startup failure lands in
        // the catch below instead of being announced as a resume.
        await manager.awaitStartup(id);
        // The tombstone deliberately stays. `resolveMention` prefers the live
        // record holding these same names, so it cannot shadow the resume — and
        // if this run dies before establishing its own session, the original
        // transcript is still the right thing for the next mention to reopen.
        // Once the resumed record is evicted it overwrites this entry in place,
        // keyed by the same handle, so nothing accumulates.
        ctx.ui.notify(`Resuming ${target}`, "info");
      } catch (err) {
        // The type is already settled above, so what is left is a spawn-time
        // failure: a strict worktree-isolation error, an unusable cwd.
        ctx.ui.notify(
          `Could not resume ${target}: ${err instanceof Error ? err.message : String(err)}`,
          "warning",
        );
      }
      return { action: "handled" };
    }

    // No agent under that handle — but the name may still be an agent type, in
    // which case the mention starts one.
    const typeHandle = mention.handle;
    const type = resolveHandleToType(typeHandle, getAvailableTypes())
      ?? (alias ? resolveHandleToType(alias, getAvailableTypes()) : undefined);
    if (!type) return { action: "continue" };

    // Claude Code never starts the agent itself: `@agent-<type>` becomes an
    // attachment asking the main model to do it, and the model writes the
    // agent's prompt from the conversation rather than forwarding the typed
    // text. That buys a real `Agent` tool call — transcript, per-tool widget
    // detail, tool-use-id correlation, join grouping — and a prompt with the
    // context a cold spawn lacks.
    //
    // It also costs a visible turn, spent narrating a decision the user already
    // made by typing the handle. So the turn is taken by a clone of this
    // conversation instead (mention-clone.ts): same messages, same system
    // prompt, off-screen, holding only the `Agent` tool. Nothing reaches the
    // chat, and what it starts is an ordinary top-level agent.
    if (getAgentMentionMode() === "model") {
      const label = `@${handleBase(type)}`;
      // "Prompting", not "Starting": in this mode nothing starts until the
      // off-screen clone has taken a whole model turn writing the agent's
      // prompt, and that wait is the one thing the chat cannot show. `direct`
      // says "Started" because by then it has. The distinction tells the user
      // which of the two they are waiting on.
      ctx.ui.notify(`Prompting ${label}…`, "info");
      // Not awaited: the clone runs a full model turn, and prompt() is blocked
      // until this hook returns. The user gets their prompt back immediately
      // and the agent appears in the widget when it starts.
      void runMentionClone({ ctx, type, message: mention.message, agentTool: registeredAgentTool })
        .then(async (result) => {
          if (result.spawned) return;
          // A clone that could not run must not swallow the mention: start the
          // agent the direct way rather than leaving the user with a toast and
          // nothing running.
          try {
            const id = spawnTopLevel(pi, ctx, type, mention.message, {
              description: describeMention(mention.message),
              isBackground: true,
            });
            // Same reason as the direct path below: the agent may still be
            // starting, and a failure there must reach this catch.
            await manager.awaitStartup(id);
            ctx.ui.notify(`Started ${label} directly — ${result.error}`, "warning");
          } catch (err) {
            ctx.ui.notify(
              `Could not start ${label}: ${err instanceof Error ? err.message : String(err)}`,
              "error",
            );
          }
        });
      return { action: "handled" };
    }

    try {
      // Nothing else to pass: runAgent resolves model, thinking and max turns
      // from the agent's own config when the spawn omits them, and the
      // manager's onStart/onComplete callbacks own the widget, the fleet list
      // and the completion notification — the same contract the scheduler and
      // cross-extension RPC spawns run under.
      const id = spawnTopLevel(pi, ctx, type, mention.message, {
        description: describeMention(mention.message),
        isBackground: true,
      });
      // The agent may still be starting (a worktree copy is an awaited git
      // call) — report a failure that lands there as a failed start, not as a
      // "Started" toast for an agent that never ran.
      await manager.awaitStartup(id);
      ctx.ui.notify(`Started @${handleBase(type)}`, "info");
    } catch (err) {
      ctx.ui.notify(`Could not start @${handleBase(type)}: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
    return { action: "handled" };
  });

  pi.on("session_before_switch", () => {
    manager.clearCompleted(true);
    scheduler.stop();
  });

  // On shutdown, abort all agents immediately and clean up.
  // If the session is going down, there's nothing left to consume agent results.
  pi.on("session_shutdown", async () => {
    rpcHandle?.unsubSpawn();
    rpcHandle?.unsubStop();
    rpcHandle?.unsubPing();
    rpcHandle?.unsubConsume();
    rpcHandle = undefined;
    currentCtx = undefined;
    // Only release the global slot if this activation claimed it — a child
    // session's shutdown must not delete the root session's registry entry.
    if (ownsManagerRegistry && (globalThis as any)[MANAGER_KEY] === registryEntry) {
      delete (globalThis as any)[MANAGER_KEY];
    }
    scheduler.stop();
    // Before abortAll, and not folded into it: a workflow owns a worker thread
    // as well as its children, and only its own signal terminates that.
    for (const task of workflowTasks.values()) task.abortController.abort();
    workflowTasks.clear();
    claudeControlRetention.dispose();
    recoveredWorkflowTasks.clear();
    // Forge operations this process started: dispose releases their retentions and closes the owned connections (no cancel verb).
    await Promise.all([...liveForgeOperations.values()].map(operation => operation.dispose().catch(() => undefined)));
    liveForgeOperations.clear();
    manager.abortAll();
    for (const timer of pendingNudges.values()) clearTimeout(timer);
    pendingNudges.clear();
    fleet.dispose();
    // Awaited: it emits `session_shutdown` into every retained child session so
    // extensions bound there can release what they armed in `session_start` (#242).
    // pi awaits this handler, and the process exits right after — unawaited, those
    // handlers would never run. Internally bounded, so a hung one can't strand quit.
    await manager.dispose(pi);
  });

  // Live widget: show running agents above editor.
  // widgetMode (default "background") selects what the widget shows: "all" =
  // every agent; "background" = hide foreground (they already render inline as
  // the Agent tool result, so showing them here too is a duplicate, #118), keep
  // everything else; "off" = hide the widget entirely. Read live at render time.
  let widgetMode: WidgetMode = "background";
  function getWidgetMode(): WidgetMode { return widgetMode; }
  const widget = new AgentWidget(manager, agentActivity, getWidgetMode, isShowCostEnabled, isShowModelEnabled);
  function setWidgetMode(m: WidgetMode): void { widgetMode = m; widget.update(); }

  // Claude Code-style FleetView: navigable list of main + subagents below the editor.
  // The last two arguments keep a conversation overlay opened here identical to
  // one opened from `/agents`: same setting on the way in, same persist out.
  const fleet = new FleetList(manager, agentActivity, isShowCostEnabled, getViewerMarkdown,
    (mode) => chooseViewerMarkdown(mode, currentCtx as unknown as ExtensionCommandContext | undefined));
  let fleetViewEnabled = true;
  function isFleetViewEnabled(): boolean { return fleetViewEnabled; }
  function setFleetViewEnabled(b: boolean): void { fleetViewEnabled = b; fleet.setEnabled(b); }

  // Claude Code-style `@handle message` prompt mentions. Read live by both the
  // `input` hook and the stacked autocomplete provider, so the toggle applies
  // immediately — the provider itself can never be unregistered (pi's wrapper
  // list is append-only), it just delegates everything when this is off.
  let agentMentionMode: AgentMentionMode = "model";
  function getAgentMentionMode(): AgentMentionMode { return agentMentionMode; }
  function setAgentMentionMode(mode: AgentMentionMode): void { agentMentionMode = mode; }
  // `model` and `direct` differ only in who starts a not-yet-running agent, so
  // everything that just asks "are mentions live at all" — the suggestion list,
  // the steer and resume branches — reads this instead of the mode.
  function isAgentMentionsEnabled(): boolean { return agentMentionMode !== "off"; }

  // Project/global default for writing the subagent .output transcript lives in
  // output-file.ts (both spawn paths read it). A custom agent's
  // `output_transcript` frontmatter overrides it per spawn; when the frontmatter
  // is silent, this default applies. Read live at spawn time.

  // ---- Join mode configuration ----
  let defaultJoinMode: JoinMode = 'smart';
  function getDefaultJoinMode(): JoinMode { return defaultJoinMode; }
  function setDefaultJoinMode(mode: JoinMode) { defaultJoinMode = mode; }

  // What an unqualified top-level spawn means. Defaults to background,
  // following Claude Code; `backgroundByDefault: false` restores the previous
  // foreground default. Nested spawns ignore this — see nested-tools.ts.
  let backgroundByDefault = true;
  function getBackgroundByDefault(): boolean { return backgroundByDefault; }
  function setBackgroundByDefault(b: boolean) { backgroundByDefault = b; }

  // Master switch for the schedule subagent feature. Defaults to enabled.
  // Read once at extension init (before tool registration) so the Agent tool's
  // param schema reflects the persisted setting. Runtime toggles via /agents
  // → Settings short-circuit the menu entry + the execute-time addJob path
  // immediately, but the schema-level removal only takes effect on next
  // extension load (next pi session). Documented in CHANGELOG/README.
  let schedulingEnabled = true;
  function isSchedulingEnabled(): boolean { return schedulingEnabled; }
  function setSchedulingEnabled(b: boolean) { schedulingEnabled = b; }

  // Master switch for scripted workflows. Defaults to ON. Off means the
  // `SubagentWorkflow` tool is never registered: the model is not told the
  // feature exists (zero context cost) and has nothing to call. The
  // `/agents → Workflows` view and `--subagents-workflow-file` are refused too, so
  // there is no second door into the same machinery.
  //
  // `workflowsPinned` records that the answer came from the user — a boolean in
  // subagents.json, or the settings toggle — rather than from this default. It
  // is what `resolveWorkflowCollisions` checks before yielding to another
  // extension's workflow tool: a default may be overridden by what else is
  // loaded, an explicit choice may not.
  let workflowsEnabled = true;
  let workbenchSettings: WorkbenchSettings | undefined;
  let workflowsPinned = false;
  function isWorkflowsEnabled(): boolean { return workflowsEnabled; }
  function isWorkflowsPinned(): boolean { return workflowsPinned; }
  function setWorkflowsEnabled(b: boolean) {
    workflowsEnabled = b;
    workflowsPinned = true;
  }

  // ---- Disable default agents configuration ----
  // When enabled, the three hardcoded default agents (general-purpose, Explore,
  // Plan) are not registered. User-defined agents from project/global custom
  // agent dirs are completely unaffected — only DEFAULT_AGENTS are suppressed.
  // Defaults to false; opt-in via `/agents → Settings` or subagents.json.
  // State lives in agent-types.ts (isDefaultsDisabled) because registerAgents
  // needs it; this wrapper just re-registers after flipping it.
  function setDisableDefaultAgents(b: boolean): void {
    setDefaultsDisabled(b);
    reloadCustomAgents(); // re-register with new setting
  }

  // ---- Agent tool description mode ----
  // "full" (default) keeps the rich Claude Code-style description; "compact"
  // swaps in a ~75% smaller one for small/local models (#91). Read once at
  // tool registration — flipping it applies on the next pi session.
  let toolDescriptionMode: ToolDescriptionMode = "full";
  function getToolDescriptionMode(): ToolDescriptionMode { return toolDescriptionMode; }
  function setToolDescriptionMode(mode: ToolDescriptionMode): void { toolDescriptionMode = mode; }

  // ---- Batch tracking for smart join mode ----
  // Collects background agent IDs spawned in the current turn for smart grouping.
  // Uses a debounced timer: each new agent resets the 100ms window so that all
  // parallel tool calls (which may be dispatched across multiple microtasks by the
  // framework) are captured in the same batch.
  let currentBatchAgents: { id: string; joinMode: JoinMode }[] = [];
  let batchFinalizeTimer: ReturnType<typeof setTimeout> | undefined;
  let batchCounter = 0;

  /** Finalize the current batch: if 2+ smart-mode agents, register as a group. */
  function finalizeBatch() {
    batchFinalizeTimer = undefined;
    const batchAgents = [...currentBatchAgents];
    currentBatchAgents = [];

    const smartAgents = batchAgents.filter(a => a.joinMode === 'smart' || a.joinMode === 'group');
    if (smartAgents.length >= 2) {
      const groupId = `batch-${++batchCounter}`;
      const ids = smartAgents.map(a => a.id);
      groupJoin.registerGroup(groupId, ids);
      // Retroactively process agents that already completed during the debounce window.
      // Their onComplete fired but was deferred (agent was in currentBatchAgents),
      // so we feed them into the group now.
      for (const id of ids) {
        const record = manager.getRecord(id);
        if (!record) continue;
        record.groupId = groupId;
        if (record.completedAt != null && !record.resultConsumed) {
          groupJoin.onAgentComplete(record);
        }
      }
    } else {
      // No group formed — send individual nudges for any agents that completed
      // during the debounce window and had their notification deferred.
      for (const { id } of batchAgents) {
        const record = manager.getRecord(id);
        if (record?.completedAt != null && !record.resultConsumed) {
          sendIndividualNudge(record);
        }
      }
    }
  }

  /**
   * Launch a detached resume of an existing agent and wire everything a
   * re-running agent needs: transcript anchoring, activity tracking, join-mode
   * batching, the widget/fleet refresh, and the `subagents:created` event.
   *
   * Shared by the Agent tool's `resume` + `run_in_background` branch and the
   * `@handle message` prompt mention — they differ only in how they report the
   * outcome. Returns the record, or undefined when the manager refused because
   * the agent is still running (see AgentManager.resume).
   *
   * Callers must have already established that the record has a session.
   */
  async function startBackgroundResume(
    ctx: ExtensionContext,
    existing: AgentRecord,
    prompt: string,
    opts: { outputTranscript: boolean; maxTurns?: number; toolCallId?: string },
  ): Promise<AgentRecord | undefined> {
    const id = existing.id;
    const joinMode = resolveJoinMode(defaultJoinMode, true);
    // Assigned unconditionally: the completion notification carries this as
    // `<tool-use-id>`, so a mention-resume (which passes none) has to CLEAR the
    // id left by the spawn that created the record. Keeping it would point the
    // orchestrator's new result at a tool call that was answered runs ago.
    existing.toolCallId = opts.toolCallId;
    if (joinMode) existing.joinMode = joinMode;
    // Reuse the agent's transcript rather than starting a fresh one: the
    // path is deterministic per agent+session, so writing an initial entry
    // would truncate the previous run's turns (see ensureOutputFile).
    if (opts.outputTranscript) {
      existing.outputFile = createOutputFilePath(ctx.cwd, id, ctx.sessionManager.getSessionId());
      ensureOutputFile(existing.outputFile);
    }
    // Anchor streaming past the turns already on disk, captured BEFORE the
    // run starts. The resumed prompt lands as an ordinary user message at
    // this index, so it is written exactly once.
    const transcriptAnchor = existing.session?.messages.length ?? 0;

    const { state: bgState, callbacks: bgCallbacks } = createActivityTracker(opts.maxTurns);
    // resumeAgent has no onSessionCreated — the session predates this run —
    // so seed it directly, or the widget shows no context % for the agent.
    bgState.session = existing.session;

    // No `signal`: a background spawn deliberately omits it, and a detached
    // resume must behave the same. Passing it would abort this agent when
    // the parent turn is interrupted (user Esc), while agents started with
    // run_in_background in that same turn keep going.
    const record = await manager.resume(id, prompt, undefined, {
      isBackground: true,
      onToolActivity: bgCallbacks.onToolActivity,
      onAssistantUsage: bgCallbacks.onAssistantUsage,
      // Fires when the run actually starts — immediately, or on queue
      // drain. Wiring it here (rather than after resume() returns) means a
      // resume stopped while still queued never started streaming, so
      // there is no subscription left behind for a later run to trip over.
      onStarted: () => {
        const rec = manager.getRecord(id);
        if (rec?.session && rec.outputFile) {
          rec.outputCleanup = streamToOutputFile(rec.session, rec.outputFile, id, ctx.cwd, transcriptAnchor);
        }
      },
    });
    if (!record) return undefined;

    if (joinMode != null && joinMode !== 'async') {
      currentBatchAgents.push({ id, joinMode });
      if (batchFinalizeTimer) clearTimeout(batchFinalizeTimer);
      batchFinalizeTimer = setTimeout(finalizeBatch, 100);
    }

    agentActivity.set(id, bgState);
    // This agent already finished once, so the widget holds a finished-age
    // for it that is past the linger limit — without clearing it, the
    // resumed run's ✓/✗ line never renders and the agent just vanishes.
    widget.markRunning(id);
    widget.ensureTimer();
    widget.update();
    fleet.ensureTimer();
    fleet.update();

    // Resume ignores subagent_type (the record keeps the type it was
    // spawned with), so report the record's own identity — a "created"
    // event carrying the caller's type would re-register the agent under
    // the wrong one in cross-extension mirrors keyed by id.
    pi.events.emit("subagents:created", {
      id,
      type: existing.type,
      description: existing.description,
      isBackground: true,
    });

    return record;
  }

  // Grab UI context from first tool execution + clear lingering widget on new turn
  pi.on("tool_execution_start", async (_event, ctx) => {
    widget.setUICtx(ctx.ui as UICtx);
    fleet.setUICtx(ctx.ui as unknown as FleetUICtx);
    widget.onTurnStart();
  });

  /** Build the full type list text dynamically from available agents only. */
  const buildTypeListText = () => {
    const available = getAvailableTypes();

    return available.map((name) => {
      const cfg = getAgentConfig(name);
      const modelSuffix = cfg?.model ? ` (${getModelLabelFromConfig(cfg.model)})` : "";
      const toolsSuffix = ` (Tools: ${formatToolsSuffix(cfg)})`;
      return `- ${name}: ${cfg?.description ?? name}${modelSuffix}${toolsSuffix}`;
    }).join("\n");
  };

  /** First sentence of an agent description — for the compact type list. */
  const firstSentence = (text: string): string => {
    const match = text.match(/^.*?[.!?](?=\s|$)/s);
    return (match ? match[0] : text).replace(/\s+/g, " ").trim();
  };

  /** Compact type list: one line per agent, first sentence only. */
  const buildCompactTypeListText = () =>
    getAvailableTypes().map((name) => {
      const cfg = getAgentConfig(name);
      return `- ${name}: ${firstSentence(cfg?.description ?? name)} (Tools: ${formatToolsSuffix(cfg)})`;
    }).join("\n");

  /** Derive a short model label from a model string. */
  function getModelLabelFromConfig(model: string): string {
    // Strip provider prefix (e.g. "anthropic/claude-sonnet-4-6" → "claude-sonnet-4-6")
    const name = model.includes("/") ? model.split("/").pop()! : model;
    // Strip trailing date suffix (e.g. "claude-haiku-4-5-20251001" → "claude-haiku-4-5")
    return name.replace(/-\d{8}$/, "");
  }

  // Apply persisted settings on startup and emit `subagents:settings_loaded`.
  // Global + project merged; missing → defaults; corrupt file emits a warning
  // to stderr and falls back to defaults.
  applyAndEmitLoaded(
    {
      setMaxConcurrent: (n) => manager.setMaxConcurrent(n),
      setMaxConcurrentForeground: (n) => manager.setMaxConcurrentForeground(n),
      setDefaultMaxTurns,
      setGraceTurns,
      setDefaultJoinMode,
      setBackgroundByDefault,
      setSchedulingEnabled,
      setScopeModels: setScopeModelsEnabled,
      setStrictAgentFiles: (b) => { strictAgentFiles = b; },
      setDisableDefaultAgents: setDisableDefaultAgents,
      setToolDescriptionMode: setToolDescriptionMode,
      setFleetView: setFleetViewEnabled,
      setAgentMentions: setAgentMentionMode,
      setRememberAgents,
      setWidgetMode: setWidgetMode,
      setOutputTranscript: setOutputTranscriptDefault,
      setWorktreeIsolation: setWorktreeIsolationEnabled,
      setWorkflowsEnabled: setWorkflowsEnabled,
      setWorkbench: settings => { workbenchSettings = settings; },
      setMaxSubagentDepth: setMaxSubagentDepth,
      setFallbackSubagent: setFallbackSubagent,
      setReportUsage,
      setShowCost,
      setShowModel,
      setViewerMarkdown,
    },
    (event, payload) => pi.events.emit(event, payload),
  );

  // ---- Agent tool ----

  // Schedule param + its guideline are gated on `schedulingEnabled` (read once
  // at registration; flipping the setting later requires next pi session for
  // the schema to update). Defining the shape once and spreading it via Partial
  // preserves Type.Object's inference when present and produces a
  // `schedule`-free schema when absent — zero LLM-context cost in disabled mode.
  const scheduleParamShape = {
    schedule: Type.Optional(
      Type.String({
        description:
          'Opt-in only — fire later instead of now. Omit to run immediately (the default, almost always correct). ' +
          'Formats: 6-field cron ("0 0 9 * * 1" = 9am Mon), interval ("5m"/"1h"), one-shot ("+10m" or ISO). Intervals and one-shot delays must be 1000..2147483647 ms (1s to about 24.8 days); use cron for longer periods. ' +
          'Forces run_in_background; incompatible with inherit_context and resume. Returns job ID.',
      }),
    ),
  };
  const scheduleParam: Partial<typeof scheduleParamShape> =
    isSchedulingEnabled() ? scheduleParamShape : {};

  const scheduleGuideline = isSchedulingEnabled()
    ? `\n- Use \`schedule\` only when the user explicitly asked for scheduled / recurring / delayed execution (e.g. "every Monday", "in an hour"). Don't auto-schedule from vague intent like "monitor X" — run once now or ask.`
    : "";

  // Same trade as scheduleParam/scheduleGuideline above: `isolationParam` drops
  // the field from the schema when the project set `worktreeIsolation: false`,
  // so the prose has to go with it. Left in, it would teach the model to pass a
  // parameter that isn't declared — accepted (TypeBox sets no
  // `additionalProperties: false`) and then silently dropped by the resolver.
  // With no per-result note by design, the model would have every reason to go
  // on reporting a `pi-agent-*` branch that was never created.
  const isolationGuideline = isWorktreeIsolationEnabled()
    ? `\n- Use isolation: "worktree" to give the agent its own git worktree (safe parallel file modifications); leave it unset, or pass "off", for none. When the agent finishes, any changes it made are committed to a branch named in the result and the worktree is removed; if Git preservation fails, no branch is created and the worktree is kept instead, with the agent's work in it.`
    : "";

  const isolationCompactGuideline = isWorktreeIsolationEnabled()
    ? `\n- isolation: "worktree" gives the agent its own git worktree; on completion, changes land on a branch named in the result and the worktree is removed, but if Git preservation fails, the worktree is kept and no branch is created.`
    : "";

  // Compact Agent tool description (#91, `toolDescriptionMode: "compact"`) —
  // the same load-bearing facts as the full version at ~75% fewer tokens, for
  // small/local models. Per-option details live in the param descriptions.
  const compactAgentToolDescription = `Launch an autonomous agent for complex, multi-step tasks. Agent types:
${buildCompactTypeListText()}

Custom agents: .pi/agents/<name>.md (project) or ${getAgentDir()}/agents/<name>.md (global).

Notes:
- description: 3-5 words (shown in UI). Prompts must be self-contained — the agent has not seen this conversation.
- Parallel work: one message, multiple Agent calls — they run concurrently.
- Subagents run in the background by default; you'll be notified when one completes. Pass run_in_background: false only when your very next action depends on the result and nothing else could usefully happen while it runs. Never fabricate or predict a pending agent's results — if the user asks before the notification arrives, say it's still running.
- The result is not shown to the user — summarize it for them. Verify an agent's claimed code changes before reporting work done.
- resume continues a previous agent by ID; steer_subagent messages a running one.${isolationCompactGuideline}`;

  const fullAgentToolDescription = `Launch a new agent to handle complex, multi-step tasks autonomously. Each agent type has specific capabilities and tools available to it.

Available agent types and the tools they have access to:
${buildTypeListText()}

Custom agents can be defined in .pi/agents/<name>.md (project) or ${getAgentDir()}/agents/<name>.md (global) — they are picked up automatically. Project-level agents override global ones. Creating a .md file with the same name as a default agent overrides it.

When using the Agent tool, specify a subagent_type parameter to select which agent type to use.

## When not to use

If the target is already known, use a direct tool — \`read\` for a known path, \`grep\`/\`find\` for a specific symbol or string. Reserve this tool for open-ended questions that span the codebase, or tasks that match an available agent type.

## Usage notes

- Always include a short (3-5 word) description summarizing what the agent will do (shown in UI).
- When you launch multiple agents for independent work, send them in a single message with multiple tool uses so they run concurrently. If the user specifies that they want you to run agents "in parallel", you MUST send a single message with multiple Agent tool use content blocks.
- When the agent is done, it returns a single message back to you. The result is not visible to the user — to show the user, send a text message with a concise summary.
- Trust but verify: an agent's summary describes what it intended to do, not necessarily what it did. When an agent writes or edits code, check the actual changes before reporting the work as done.
- Agents run in the background by default. When an agent runs in the background, you will be automatically notified when it completes — do NOT sleep, poll, or proactively check on its progress. Continue with other work or respond to the user instead.
- **Foreground vs background**: Pass \`run_in_background: false\` only when your very next action depends on the agent's result and nothing else could usefully happen while it runs — e.g., a research agent whose finding gates the edit you're about to make. Otherwise let it run in the background (the default) — this includes fire-and-forget work, independent investigations, and anything where the user might hand you something else in the meantime. Wanting the result "next" is not enough on its own.
- **Don't race**: after launching a background agent, you know nothing about its results. Never fabricate or predict them in any format — not as prose, summary, or structured output. The completion notification arrives in a later turn; it is never something you write yourself. If the user asks before it lands, say the agent is still running — give status, not a guess.
- Use resume with an agent ID to continue a previous agent's work. A new (non-resume) Agent call starts a fresh agent with no memory of prior runs, so the prompt must be self-contained.
- Use steer_subagent to send mid-run messages to a running background agent.
- Clearly tell the agent whether you expect it to write code or just to do research (search, file reads, etc.), since it is not aware of the user's intent.
- If an agent's description says it should be used proactively, try to use it without the user having to ask for it first.
- Use model to specify a different model (as "provider/modelId", or fuzzy e.g. "haiku", "sonnet").
- Use thinking to control extended thinking level.
- Use inherit_context if the agent needs the parent conversation history.${isolationGuideline}${scheduleGuideline}

## Writing the prompt

Brief the agent like a smart colleague who just walked into the room — it hasn't seen this conversation, doesn't know what you've tried, doesn't understand why this task matters.
- Explain what you're trying to accomplish and why.
- Describe what you've already learned or ruled out.
- Give enough context about the surrounding problem that the agent can make judgment calls rather than just following a narrow instruction.
- If you need a short response, say so ("report in under 200 words").
- Lookups: hand over the exact command. Investigations: hand over the question — prescribed steps become dead weight when the premise is wrong.

Terse command-style prompts produce shallow, generic work.

**Never delegate understanding.** Don't write "based on your findings, fix the bug" or "based on the research, implement it." Those phrases push synthesis onto the agent instead of doing it yourself. Write prompts that prove you understood: include file paths, line numbers, what specifically to change.`;

  // `toolDescriptionMode: "custom"` — user-authored description with live
  // dynamic parts. Project file wins over global; missing/empty falls back to
  // "full" (a stale fallback beats a blank tool description). Only the prose
  // is customizable — the parameter schema stays code-owned.
  const renderToolDescriptionTemplate = (template: string): string => {
    const vars: Record<string, () => string> = {
      typeList: buildTypeListText,
      compactTypeList: buildCompactTypeListText,
      agentDir: getAgentDir,
      isolationGuideline: () => isolationGuideline,
      scheduleGuideline: () => scheduleGuideline,
    };
    // Replacement callback (not a string) — agent descriptions may contain `$&` etc.
    return template.replace(/\{\{(\w+)\}\}/g, (raw, name: string) => {
      if (vars[name]) return vars[name]();
      console.warn(`[pi-subagents] agent-tool-description.md: unknown placeholder ${raw} left as-is`);
      return raw;
    });
  };

  const loadCustomToolDescription = (): string | undefined => {
    for (const path of [
      join(process.cwd(), ".pi", "agent-tool-description.md"),
      join(getAgentDir(), "agent-tool-description.md"),
    ]) {
      try {
        if (!existsSync(path)) continue;
        const text = readFileSync(path, "utf-8").trim();
        if (text) return renderToolDescriptionTemplate(text);
        console.warn(`[pi-subagents] ${path} is empty — ignoring`);
      } catch (err) {
        console.warn(`[pi-subagents] failed to read ${path}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return undefined;
  };

  const agentToolDescription = (() => {
    const mode = getToolDescriptionMode();
    if (mode === "compact") return compactAgentToolDescription;
    if (mode === "custom") {
      const custom = loadCustomToolDescription();
      if (custom) return custom;
      console.warn('[pi-subagents] toolDescriptionMode is "custom" but no agent-tool-description.md found — using "full"');
    }
    return fullAgentToolDescription;
  })();

  // Held rather than registered inline: the mention clone reuses this exact
  // definition, so the agent it starts is an ordinary top-level spawn instead
  // of a second implementation that has to be kept in step with this one.
  const agentTool = defineTool({
    name: SUBAGENT_TOOL_NAMES.AGENT,
    label: "Agent",
    description: agentToolDescription,
    promptSnippet: "Launch autonomous sub-agents for complex multi-step tasks",
    promptGuidelines: [
      "Use Agent with specialized agents when the task matches an agent type's description. Subagents are valuable for parallelizing independent queries or for protecting the main context window from excessive results, but should not be used excessively when not needed. Importantly, avoid duplicating work that subagents are already doing — if you delegate research to a subagent, do not also perform the same searches yourself.",
      "For broad codebase exploration or research, spawn Agent with an appropriate subagent_type (e.g. Explore). Otherwise use direct tools (read, grep, find) when the target is already known.",
      "When an agent runs in the background, you will be notified on completion — do not poll or sleep waiting for it. Continue with other work instead.",
      "Trust but verify: an agent's summary describes intent, not outcome. When an agent writes or edits code, check the actual changes before reporting work as done.",
    ],
    parameters: Type.Object({
      prompt: Type.String({
        description: "The task for the agent to perform.",
      }),
      description: Type.String({
        description: "A short (3-5 word) description of the task (shown in UI).",
      }),
      name: Type.Optional(
        Type.String({
          description:
            'Optional memorable name for this agent, e.g. "auth-audit", so it can be addressed as `@name` at the prompt and by steer_subagent / get_subagent_result. Letters, digits, `_` and `-`. Worth setting when several agents of the same type run at once; omit for one-off work. The agent stays reachable by its type either way.',
        }),
      ),
      subagent_type: Type.String({
        description: `The type of specialized agent to use. Available types: ${getAvailableTypes().join(", ")}. Custom agents from .pi/agents/*.md (project) or ${getAgentDir()}/agents/*.md (global) are also available.`,
      }),
      model: Type.Optional(
        Type.String({
          description:
            'Optional model override. Accepts "provider/modelId" or fuzzy name (e.g. "haiku", "sonnet"). Omit to use the agent type\'s default.',
        }),
      ),
      thinking: Type.Optional(
        Type.String({
          description: `Thinking level: ${THINKING_LEVELS.join(", ")}. Overrides agent default.`,
        }),
      ),
      max_turns: Type.Optional(
        Type.Number({
          description: "Maximum number of agentic turns before stopping. Omit for unlimited (default).",
          minimum: 1,
        }),
      ),
      run_in_background: Type.Optional(
        Type.Boolean({
          description: "Defaults to true — the agent runs detached, returning its ID immediately, and you are notified on completion. Set false only when your very next action depends on the result; the call then blocks and returns the agent's full output inline.",
        }),
      ),
      resume: Type.Optional(
        Type.String({
          description: "Optional agent ID to resume from. Continues from previous context. Resumes detached like any other spawn; pass run_in_background: false to block and get the result inline. An agent can only be resumed once its current run has finished — use steer_subagent to reach one mid-run.",
        }),
      ),
      isolated: Type.Optional(
        Type.Boolean({
          description: "If true, agent gets no extension/MCP tools — only built-in tools.",
        }),
      ),
      inherit_context: Type.Optional(
        Type.Boolean({
          description: "If true, fork parent conversation into the agent. Default: false (fresh context).",
        }),
      ),
      ...isolationParam(isWorktreeIsolationEnabled()),
      ...scheduleParam,
    }),

    // ---- Custom rendering: Claude Code style ----

    renderCall(args, theme, context) {
      // A badge closes its own background, which would clear the tool block's row tint
      // for the rest of the line, so the badge restores it. The tint is opened here too:
      // the TUI's Box paints it, but HTML export takes it from CSS, and restoring a
      // background the line never opened is what banded the export before. The line is
      // deliberately left open — Box.applyBackgroundToLine pads to width and *then*
      // wraps, so closing here would leave that padding untinted, and HTML export closes
      // any open span per line anyway. No badge means no tint, so an uncolored agent
      // renders exactly the line it always did.
      const rowBackground = hasAgentBadge(args.subagent_type)
        ? theme.getBgAnsi(context.isPartial ? "toolPendingBg" : context.isError ? "toolErrorBg" : "toolSuccessBg")
        : "";
      const desc = args.description ?? "";
      const name = renderAgentName(args.subagent_type, theme, {
        fallbackColor: "toolTitle",
        restoreBackground: rowBackground,
        bold: true,
      });
      return new Text(rowBackground + "▸ " + name + (desc ? "  " + theme.fg("muted", desc) : ""), 0, 0);
    },

    renderResult(result, { expanded, isPartial }, theme, renderContext) {
      const details = result.details as AgentDetails | undefined;
      const text = result.content[0]?.type === "text" ? result.content[0].text : "";
      // Pi reports pre-execution failures (extension block, abort, argument
      // validation) as `{ content: [reason], details: {} }` with isError set —
      // no status to render, so show the reason instead of inventing one (#199).
      // The one flagged result that does carry real status is this tool's own
      // failed run (EAT-R311 flags `Agent failed: …`): it keeps the error card
      // below rather than dumping its salvaged partial output into the row.
      if (!details?.status || (renderContext.isError && details.status !== "error")) {
        return new Text(text, 0, 0);
      }

      // Helper: build "haiku · thinking: high · ↻5≤30 · 3 tool uses · 33.8k tokens" stats string
      const stats = (d: AgentDetails) => {
        const parts: string[] = [];
        if (d.modelName) parts.push(d.modelName);
        if (d.tags) parts.push(...d.tags);
        if (d.turnCount != null && d.turnCount > 0) {
          parts.push(formatTurns(d.turnCount, d.maxTurns));
        }
        if (d.toolUses > 0) parts.push(`${d.toolUses} tool use${d.toolUses === 1 ? "" : "s"}`);
        if (d.tokens) parts.push(d.tokens);
        if (showCost) {
          const costText = formatCost(d.cost ?? 0);
          if (costText) parts.push(costText);
        }
        return parts.map(p => fgPreservingNestedStyles(theme, "dim", p)).join(" " + theme.fg("dim", "·") + " ");
      };

      // ---- While running (streaming) ----
      if (isPartial || details.status === "running") {
        const frame = SPINNER[details.spinnerFrame ?? 0];
        const s = stats(details);
        return renderRunningAgentStatus(frame, s, details.activity ?? "thinking…", theme);
      }

      // ---- Background agent launched ----
      if (details.status === "background") {
        return new Text(theme.fg("dim", `  ⎿  Running in background (ID: ${details.agentId})`), 0, 0);
      }

      // ---- Completed / Steered ----
      if (details.status === "completed" || details.status === "steered") {
        const duration = formatMs(details.durationMs);
        const isSteered = details.status === "steered";
        const icon = isSteered ? theme.fg("warning", "✓") : theme.fg("success", "✓");
        const s = stats(details);
        let line = icon + (s ? " " + s : "");
        line += " " + theme.fg("dim", "·") + " " + theme.fg("dim", duration);

        if (expanded) {
          const resultText = result.content[0]?.type === "text" ? result.content[0].text : "";
          if (resultText) {
            const lines = resultText.split("\n").slice(0, 50);
            for (const l of lines) {
              line += "\n" + theme.fg("dim", `  ${l}`);
            }
            if (resultText.split("\n").length > 50) {
              line += "\n" + theme.fg("muted", "  ... (use get_subagent_result with verbose for full output)");
            }
          }
        } else {
          const doneText = isSteered ? "Wrapped up (turn limit)" : "Done";
          line += "\n" + theme.fg("dim", `  ⎿  ${doneText}`);
        }
        return new Text(line, 0, 0);
      }

      // ---- Stopped (user-initiated abort) ----
      if (details.status === "stopped") {
        const s = stats(details);
        let line = theme.fg("dim", "■") + (s ? " " + s : "");
        line += "\n" + theme.fg("dim", "  ⎿  Stopped");
        return new Text(line, 0, 0);
      }

      // Anything left ("queued", or a status added later) has no rendering of
      // its own — the turn-limit wording below must not be the catch-all.
      if (details.status !== "error" && details.status !== "aborted") {
        return new Text(text, 0, 0);
      }

      // ---- Error / Aborted (hard max_turns) ----
      const s = stats(details);
      let line = theme.fg("error", "✗") + (s ? " " + s : "");

      if (details.status === "error") {
        line += "\n" + theme.fg("error", `  ⎿  Error: ${details.error ?? "unknown"}`);
      } else {
        line += "\n" + theme.fg("warning", "  ⎿  Aborted (max turns exceeded)");
      }

      return new Text(line, 0, 0);
    },

    // ---- Execute ----

    execute: async (toolCallId, params, signal, onUpdate, ctx) => {
      // Ensure we have UI context for widget rendering
      widget.setUICtx(ctx.ui as UICtx);

      // Reload custom agents so new project/global .md files are picked up without restart
      reloadCustomAgents();

      const rawType = params.subagent_type as SubagentType;
      // Single decision point for dispatch (#183): unknown, disabled and
      // case-ambiguous types are refused here, BEFORE anything spawns, so a
      // background or scheduled call can't start running the wrong agent while
      // the caller is still unaware. `fallbackSubagent` decides whether an
      // unresolvable type falls back or fails closed.
      const dispatch = resolveSpawnType(rawType);
      // `resume` replays a stored session and ignores `subagent_type` entirely,
      // but the parameter is required by the schema — so gating it here would
      // make a live agent unresumable the moment its type is deleted, disabled,
      // or gains a case-clashing sibling. Only a real spawn is gated.
      if (!dispatch.ok && !params.resume) return errorResult(dispatch.message);
      const subagentType = dispatch.ok ? dispatch.type : rawType;
      // What the caller actually asked for, named once: `fellBackFrom` is "" for
      // a blank request, so reading it inline invites the `??`-vs-`||` slip that
      // once persisted an empty type into a scheduled job.
      const requestedType = (dispatch.ok && dispatch.fellBackFrom) || subagentType;
      // Computed at resolution rather than after the run, so the background and
      // schedule branches carry it too — previously it existed only on the
      // foreground path. Resume deliberately doesn't: it replays the stored
      // session and ignores `subagent_type` entirely, so a note about type
      // substitution would be describing something that didn't happen.
      const fallbackNote = dispatch.ok && dispatch.fellBackFrom !== undefined
        ? `Note: Unknown agent type "${dispatch.fellBackFrom}" — using ${resolveType(subagentType) ? subagentType : "the fallback agent config"}.\n\n`
        : "";

      const displayName = getDisplayName(subagentType);

      // Get agent config (if any)
      const customConfig = getAgentConfig(subagentType);

      const resolvedConfig = resolveAgentInvocationConfig(customConfig, params, {
        worktreeAllowed: isWorktreeIsolationEnabled(),
        defaultRunInBackground: getBackgroundByDefault(),
      });

      // Resolve model from agent config first; tool-call params only fill gaps.
      let model = ctx.model;
      if (resolvedConfig.modelInput) {
        const resolved = resolveModel(resolvedConfig.modelInput, ctx.modelRegistry);
        if (typeof resolved === "string") {
          if (resolvedConfig.modelFromParams) return errorResult(resolved);
          // config-specified: silent fallback to parent
        } else {
          model = resolved;
        }
      }

      // Scope validation: the effective resolved model is checked against the
      // user's enabledModels list. Policy (hard error vs warn-and-proceed) lives
      // in model-scope.ts so the nested delegation tools apply the same rule.
      const scopeVerdict = checkModelScope({
        model,
        cwd: ctx.cwd,
        modelRegistry: ctx.modelRegistry,
        callerSupplied: resolvedConfig.modelFromParams,
        agentLabel: customConfig?.displayName ?? subagentType,
        modelInput: resolvedConfig.modelInput,
      });
      if (scopeVerdict.kind === "error") return errorResult(scopeVerdict.message);
      if (scopeVerdict.kind === "warn") ctx.ui.notify(scopeVerdict.message, "warning");

      const thinking = resolvedConfig.thinking;
      const inheritContext = resolvedConfig.inheritContext;
      const runInBackground = resolvedConfig.runInBackground;
      const isolated = resolvedConfig.isolated;
      const isolation = resolvedConfig.isolation;
      // Whether this spawn writes its .output transcript. Per-agent
      // frontmatter (`output_transcript`) wins; otherwise the project/global
      // default applies. `attachTranscript` below is the SOLE gate — every
      // downstream consumer keys off record.outputFile being set, so no spawn
      // path can re-enable the transcript by accident.
      const outputTranscript = customConfig?.outputTranscript ?? getOutputTranscriptDefault();
      const attachTranscript = (rec: AgentRecord | undefined, agentId: string): void => {
        if (!rec || !outputTranscript) return;
        rec.outputFile = createOutputFilePath(ctx.cwd, agentId, ctx.sessionManager.getSessionId());
        writeInitialEntry(rec.outputFile, agentId, params.prompt, ctx.cwd);
      };

      // Unconditional, not "only when it differs from the parent": a thinking
      // level reads as a property of a model, and an agent that inherited the
      // parent's model used to show the level with nothing to attach it to.
      // This is the pre-session snapshot — agent-manager overwrites it with the
      // effective values the moment a session reports them.
      const { modelName, modelId } = model ? describeModel(model) : { modelName: undefined, modelId: undefined };
      // What the caller SPELLED, kept only if it names a different model than the
      // one that won. Model input is fuzzy — `"haiku"` and
      // `"anthropic/claude-haiku-4-5"` are the same model — so comparing the two
      // strings would disclose an override that never happened. A spelling that
      // resolves to nothing is still worth disclosing: it cannot have taken effect.
      const askedModel = ((asked: string | undefined) => {
        if (!asked) return undefined;
        const resolvedAsked = resolveModel(asked, ctx.modelRegistry);
        if (typeof resolvedAsked === "string") return asked;
        return resolvedAsked.provider === model?.provider && resolvedAsked.id === model?.id ? undefined : asked;
      })(resolvedConfig.overridden?.model);
      const effectiveMaxTurns = normalizeMaxTurns(resolvedConfig.maxTurns ?? getDefaultMaxTurns());
      const agentInvocation: AgentInvocation = {
        modelName,
        modelId,
        thinking,
        // Only set where the agent file outranked the caller, so the surfaces can
        // disclose a parameter that was accepted but could not take effect (#182).
        requestedThinking: resolvedConfig.overridden?.thinking,
        requestedModel: askedModel,
        // Explicit value only — the default fallback would just add noise.
        // Normalize so `0` (unlimited) doesn't surface as a misleading "max turns: 0".
        maxTurns: normalizeMaxTurns(resolvedConfig.maxTurns),
        isolated,
        inheritContext,
        runInBackground,
        isolation,
      };
      // Tool-result render shows the mode label too; viewer's header already does.
      const modeLabel = getPromptModeLabel(subagentType);
      const { tags: invocationTags } = buildInvocationTags(agentInvocation);
      const agentTags = modeLabel ? [modeLabel, ...invocationTags] : invocationTags;
      const detailBase = {
        displayName,
        description: params.description,
        subagentType,
        modelName,
        tags: agentTags.length > 0 ? agentTags : undefined,
      };

      /**
       * `detailBase` for a record that exists, which outranks it: the base is a
       * snapshot of what this call REQUESTED, and pi may have resolved a
       * different model or clamped the thinking level (agent-manager writes the
       * effective values back when the session reports them). Resume goes
       * further and ignores the model/thinking parameters outright — it runs on
       * the session it is reopening — so rendering the base there advertises
       * settings the run never used.
       *
       * The mode label is rebuilt rather than carried over: it hangs off the
       * agent TYPE, not the invocation, so tags taken straight from
       * buildInvocationTags would silently drop `twin`.
       */
      const detailBaseFor = (rec: AgentRecord | undefined): typeof detailBase => {
        if (!rec?.invocation) return detailBase;
        const type = rec.type;
        const { modelName: recModelName, tags } = buildInvocationTags(rec.invocation);
        const recModeLabel = getPromptModeLabel(type);
        const recTags = recModeLabel ? [recModeLabel, ...tags] : tags;
        return {
          displayName: getDisplayName(type),
          description: rec.description,
          subagentType: type,
          modelName: recModelName,
          tags: recTags.length > 0 ? recTags : undefined,
        };
      };

      // ---- Schedule: register a job, don't spawn now ----
      if (params.schedule) {
        if (!isSchedulingEnabled()) {
          return errorResult("Scheduling is disabled in this project. Enable via /agents → Settings → Scheduling.");
        }
        if (params.resume) {
          return errorResult("Cannot combine `schedule` with `resume` — schedules create fresh agents.");
        }
        if (params.inherit_context) {
          return errorResult("Cannot combine `schedule` with `inherit_context` — there is no parent conversation at fire time.");
        }
        if (params.run_in_background === false) {
          return errorResult("Cannot combine `schedule` with `run_in_background: false` — scheduled jobs always run in background.");
        }
        if (!scheduler.isActive()) {
          return errorResult("Scheduler is not active in this session yet. Try again after the session has fully started.");
        }
        try {
          const job = scheduler.addJob({
            name: params.description as string,
            description: params.description as string,
            schedule: params.schedule as string,
            // The caller's own name, not the substitute — the scheduler re-resolves
            // at fire time, and the original is what a user edits.
            subagent_type: requestedType,
            prompt: params.prompt as string,
            model: params.model as string | undefined,
            thinking: thinking,
            max_turns: effectiveMaxTurns,
            isolated: isolated,
            isolation: isolation,
          });
          const next = scheduler.getNextRun(job.id);
          return textResult(
            `${fallbackNote}Scheduled "${job.name}" (id: ${job.id}, type: ${job.scheduleType}). ` +
            `Next run: ${next ?? "(unknown)"}. ` +
            `Manage via /agents → Scheduled jobs.`,
          );
        } catch (err) {
          return errorResult(err instanceof Error ? err.message : String(err));
        }
      }

      // Resume existing agent
      if (params.resume) {
        const existing = manager.getRecord(params.resume);
        if (!existing || !isTopLevelAgent(existing)) {
          return errorResult(`Agent not found: "${params.resume}". It may have been cleaned up.`);
        }
        if (!existing.session) {
          return errorResult(`Agent "${params.resume}" has no active session to resume.`);
        }

        // Background resume: detached run that notifies on completion, mirroring
        // a background spawn. Previously run_in_background was silently ignored
        // on resume (this branch returned before the background branch below),
        // so a resumed agent always blocked the main loop until it finished.
        if (runInBackground) {
          const id = existing.id;
          // A detached resume hands control back while the record stays
          // "running", so nothing stops the model from resuming the same agent
          // again mid-run. manager.resume() refuses that (it would orphan the
          // live run's abort controller); say why here, where the model can act
          // on it, instead of letting it read as a generic failure.
          if (existing.status === "running" || existing.status === "queued") {
            return errorResult(
              `Agent "${params.resume}" is still ${existing.status} — it can only be resumed once its current run finishes.\n` +
              `Use steer_subagent to send it a message mid-run, or get_subagent_result to wait for it.`,
            );
          }

          const record = await startBackgroundResume(ctx, existing, params.prompt, {
            outputTranscript,
            maxTurns: effectiveMaxTurns,
            toolCallId,
          });
          if (!record) {
            return errorResult(`Failed to resume agent "${params.resume}".`);
          }

          const isQueued = record.status === "queued";
          return textResult(
            `Agent ${isQueued ? "queued" : "resumed"} in background.\n` +
            `Agent ID: ${id}\n` +
            `Type: ${existing.type}\n` +
            (record.outputFile ? `Output file: ${record.outputFile}\n` : "") +
            (isQueued ? `Position: queued (max ${manager.getMaxConcurrent()} concurrent)\n` : "") +
            `\nYou will be notified when this agent completes.\n` +
            `Use get_subagent_result to retrieve full results, or steer_subagent to send it messages.`,
            { ...detailBaseFor(record), toolUses: record.toolUses, tokens: "", durationMs: 0, status: "background" as const, agentId: id },
          );
        }

        const record = await manager.resume(params.resume, params.prompt, signal);
        if (!record) {
          return errorResult(`Failed to resume agent "${params.resume}".`);
        }
        // A failed resume surfaces the error, plus any partial output THIS
        // resume produced (never the previous turn's answer, #144).
        if (record.status === "error") {
          return errorResult(`Agent failed: ${record.error}${partialOutputSuffix(record)}`, buildDetails(detailBaseFor(record), record));
        }
        return textResult(
          record.result?.trim() || "No output.",
          buildDetails(detailBaseFor(record), record),
        );
      }

      // Background execution
      if (runInBackground) {
        const { state: bgState, callbacks: bgCallbacks } = createActivityTracker(effectiveMaxTurns);

        // Wrap onSessionCreated to wire output file streaming.
        // The callback lazily reads record.outputFile (set right after spawn)
        // rather than closing over a value that doesn't exist yet.
        let id: string;
        const origBgOnSession = bgCallbacks.onSessionCreated;
        bgCallbacks.onSessionCreated = (session: any) => {
          origBgOnSession(session);
          const rec = manager.getRecord(id);
          if (rec?.outputFile) {
            rec.outputCleanup = streamToOutputFile(session, rec.outputFile, id, ctx.cwd);
          }
        };

        // A throw here means the agent never started. Let it out: pi marks the
        // tool call failed, whereas a returned message reads to the model as a
        // subagent that ran and reported this (#179).
        id = manager.spawn(pi, ctx, subagentType, params.prompt, {
          description: params.description,
          name: params.name as string | undefined,
          model,
          maxTurns: effectiveMaxTurns,
          isolated,
          inheritContext,
          thinkingLevel: thinking,
          isBackground: true,
          isolation,
          invocation: agentInvocation,
          rootSessionId: ctx.sessionManager.getSessionId(),
          ...bgCallbacks,
        });

        // Set output file + join mode synchronously after spawn, before the
        // event loop yields — onSessionCreated is async so this is safe.
        const joinMode = resolveJoinMode(defaultJoinMode, true);
        const record = manager.getRecord(id);
        if (record && joinMode) {
          record.joinMode = joinMode;
          record.toolCallId = toolCallId;
          attachTranscript(record, id);
        }

        // With isolation: "worktree" the agent isn't running yet — the repo
        // copy is an awaited git call. Wait for it here, after the synchronous
        // wiring above, so a strict-isolation failure still fails THIS tool
        // call instead of being reported as a subagent that ran (#179).
        await manager.awaitStartup(id);

        if (joinMode == null || joinMode === 'async') {
          // Foreground/no join mode or explicit async — not part of any batch
        } else {
          // smart or group — add to current batch
          currentBatchAgents.push({ id, joinMode });
          // Debounce: reset timer on each new agent so parallel tool calls
          // dispatched across multiple event loop ticks are captured together
          if (batchFinalizeTimer) clearTimeout(batchFinalizeTimer);
          batchFinalizeTimer = setTimeout(finalizeBatch, 100);
        }

        agentActivity.set(id, bgState);
        widget.ensureTimer();
        widget.update();
        fleet.ensureTimer();
        fleet.update();

        // Emit created event
        pi.events.emit("subagents:created", {
          id,
          type: subagentType,
          description: params.description,
          isBackground: true,
        });

        const isQueued = record?.status === "queued";
        return textResult(
          `${fallbackNote}Agent ${isQueued ? "queued" : "started"} in background.\n` +
          `Agent ID: ${id}\n` +
          `Type: ${displayName}\n` +
          `Description: ${params.description}\n` +
          (record?.outputFile ? `Output file: ${record.outputFile}\n` : "") +
          (isQueued ? `Position: queued (max ${manager.getMaxConcurrent()} concurrent)\n` : "") +
          `\nYou will be notified when this agent completes.\n` +
          `Use get_subagent_result to retrieve full results, or steer_subagent to send it messages.\n` +
          `Do not duplicate this agent's work.`,
          { ...detailBaseFor(record), toolUses: 0, tokens: "", durationMs: 0, status: "background" as const, agentId: id },
        );
      }

      // Foreground (synchronous) execution — stream progress via onUpdate
      let spinnerFrame = 0;
      const startedAt = Date.now();
      let fgId: string | undefined;
      // Set only while the spawn is parked on a foreground concurrency slot
      // (maxConcurrentForeground); undefined the rest of the time, including
      // always when the limit is unset.
      let queuedAhead: number | undefined;

      const streamUpdate = () => {
        // Spend from the record, everything else from the live tracker. `fgId`
        // is set in onSessionCreated below, which fires before the first
        // assistant message — so nothing is spent while this reads zero.
        const fgRecord = fgId ? manager.getRecord(fgId) : undefined;
        const details: AgentDetails = {
          ...detailBaseFor(fgRecord),
          toolUses: fgState.toolUses,
          tokens: fgRecord ? formatLifetimeTokens(fgRecord) : "",
          cost: fgRecord ? getLifetimeCost(fgRecord.lifetimeUsage) : 0,
          turnCount: fgState.turnCount,
          maxTurns: fgState.maxTurns,
          durationMs: Date.now() - startedAt,
          // Deliberately still "running" while queued: the renderer routes any
          // status it doesn't know to raw text (see the catch-all below), which
          // would drop the spinner and read as hung. Only the activity line
          // changes — "thinking…" would be a lie for an agent that has not
          // started and may not for minutes.
          status: "running",
          activity: queuedAhead === undefined
            ? describeActivity(fgState.activeTools, fgState.responseText)
            : `queued — waiting for a foreground slot${queuedAhead > 0 ? ` (${queuedAhead} ahead)` : ""}`,
          spinnerFrame: spinnerFrame % SPINNER.length,
        };
        onUpdate?.({
          content: [{ type: "text", text: `${fgState.toolUses} tool uses...` }],
          details: details as any,
        });
      };

      const { state: fgState, callbacks: fgCallbacks } = createActivityTracker(effectiveMaxTurns, streamUpdate);

      // Wire session creation: register in widget + stream to output file.
      // The output file path is set synchronously after spawn (below),
      // before onSessionCreated fires — same pattern as background agents.
      const origOnSession = fgCallbacks.onSessionCreated;
      fgCallbacks.onSessionCreated = (session: any) => {
        origOnSession(session);
        // It really started — stop reporting it as queued, and repaint now
        // rather than leaving the stale line up for the next spinner tick.
        // Guarded, so a spawn that never queued emits no extra update.
        if (queuedAhead !== undefined) {
          queuedAhead = undefined;
          streamUpdate();
        }
        for (const a of manager.listAgents()) {
          if (a.session === session) {
            fgId = a.id;
            agentActivity.set(a.id, fgState);
            widget.ensureTimer();
            fleet.ensureTimer();
            fleet.update();
            break;
          }
        }
        // Stream conversation to output file (foreground agent logging)
        if (fgId) {
          const rec = manager.getRecord(fgId);
          if (rec?.outputFile) {
            rec.outputCleanup = streamToOutputFile(session, rec.outputFile, fgId, ctx.cwd);
          }
        }
      };

      // Animate spinner at ~80ms (smooth rotation through 10 braille frames)
      const spinnerInterval = setInterval(() => {
        spinnerFrame++;
        streamUpdate();
      }, 80);

      streamUpdate();

      let record: AgentRecord;
      try {
        const fgResult = await manager.spawnAndWait(pi, ctx, subagentType, params.prompt, {
          description: params.description,
          name: params.name as string | undefined,
          model,
          maxTurns: effectiveMaxTurns,
          isolated,
          inheritContext,
          thinkingLevel: thinking,
          isolation,
          invocation: agentInvocation,
          signal,
          rootSessionId: ctx.sessionManager.getSessionId(),
          // Deliberately does NOT set fgId: that drives agentActivity, the
          // widget and the `finally` cleanup below, none of which should see an
          // agent that has no session and may never get one.
          onQueued: (_id, ahead) => { queuedAhead = ahead; streamUpdate(); },
          ...fgCallbacks,
        }, (fgAgentId) => {
          // onSpawned: called synchronously after spawn, before onSessionCreated fires.
          // Set up the output file so streamToOutputFile can pick it up.
          const fgRec = manager.getRecord(fgAgentId);
          attachTranscript(fgRec, fgAgentId);
        });
        record = fgResult.record;
      } finally {
        // Runs on both paths, so a startup throw — which now propagates, see
        // the background spawn above (#179) — no longer leaves the spinner
        // ticking or a finished agent on the widget.
        clearInterval(spinnerInterval);
        if (fgId) {
          agentActivity.delete(fgId);
          widget.markFinished(fgId);
          fleet.onAgentFinished(fgId);
        }
      }

      // Get final token count — from the record, like the cost below it, so the
      // two describe the same work when the agent delegated to nested children.
      const tokenText = formatLifetimeTokens(record);

      const details = buildDetails(detailBaseFor(record), record, fgState, { tokens: tokenText });

      if (record.status === "error") {
        // Error headline + any partial output the run produced before failing.
        return errorResult(`${fallbackNote}Agent failed: ${record.error}${partialOutputSuffix(record)}`, details);
      }

      const durationMs = (record.completedAt ?? Date.now()) - record.startedAt;
      const statsParts = [`${record.toolUses} tool uses`];
      if (tokenText) statsParts.push(tokenText);
      if (showCost) {
        const costText = formatCost(getLifetimeCost(record.lifetimeUsage));
        if (costText) statsParts.push(costText);
      }
      return textResult(
        `${fallbackNote}Agent completed in ${formatMs(durationMs)} (${statsParts.join(", ")})${getForegroundOutcomeNote(record.status)}.\n\n` +
        (record.result?.trim() || "No output."),
        details,
      );
    },
  });
  /**
   * Wrap a tool so its results carry back whatever subagent spend the parent
   * session has not been told about yet (see `PendingUsagePool`).
   *
   * Pi copies `AgentToolResult.usage` onto the persisted tool-result message and
   * folds it into `getSessionStats()`, which is what the footer, the statusline
   * and `/cost` read — so this is the whole of "report usage to the parent".
   *
   * Nothing is attached to a call with no tool-call id. That is the `@handle`
   * mention path (`mention-clone.ts`), which invokes this tool from a fork of the
   * conversation that is discarded moments later: the result never becomes a
   * message in the real session, so usage hung on it would be spend the user paid
   * for and nobody counted. Skipping leaves it pending for the next real result.
   */
  function withUsageReporting<T extends { execute: (...args: any[]) => any }>(tool: T): T {
    return {
      ...tool,
      execute: async (toolCallId: string | undefined, ...rest: any[]) => {
        const result = await tool.execute(toolCallId, ...rest);
        if (!reportUsage || !toolCallId) return result;
        const usage = pendingUsage.drain();
        return usage ? { ...result, usage } : result;
      },
    };
  }
  function registerToolReportingUsage(tool: any): void {
    pi.registerTool(withUsageReporting(tool));
  }

  // The mention path is handed THIS object, not the bare `agentTool` — see the
  // mention-clone header on why the clone must call the registered tool.
  const registeredAgentTool = withUsageReporting(agentTool);
  pi.registerTool(registeredAgentTool);

  // ---- Workflow tool ----

  /**
   * Live runs, by task id. The tool returns before the run finishes, so its
   * result card looks the task up here on every render rather than freezing a
   * snapshot into `details` — that is what makes the inline card follow a
   * background run.
   */
  const workflowTasks = new Map<string, WorkflowTask>();
  const projection = new ObservationProjection({ maxEvents: 4_096, maxNodes: 2_000, maxEdges: 4_000, maxQuery: WORKBENCH_PROJECTION_MAX_QUERY });
  /**
   * wb-752.13: a record, per Run, of Attempt refs answered furnace_observe reads refreshed into the projection above, so a
   * failed read of a Run can mark refs held for that Run stale beside the Run (docs/09 "Freshness and ambiguity";
   * test/workbench-furnace-observe-reply.test.ts states the sessions it pins this for and the modes it does not claim, an
   * Attempt two Runs' reads both returned among them); it holds refs only, never the projection, and at most
   * FURNACE_OBSERVED_ATTEMPTS_MAX of them across Runs (which ref it forgets first is NOT CLAIMED outside the suite's capped
   * cases, and a forgotten ref is not marked: residual R-RECORDER-CAP).
   */
  const furnaceObservedAttempts = new FurnaceObservedAttempts();
  /**
   * wb-79k.3 (W13/VC-7): the local-detached observe-wiring of this process. Both launch seams hand it the receipt their launch
   * returned and workflow_detached's inspect hands it the reading it took; it applies that reading to the projection above
   * under host-owned context only, and it is handed values, never a client, so it sends nothing of its own.
   */
  const detachedObservation = new DetachedObserveWiring();
  /**
   * forge_gate_run (wb-a3s): the Forge operations THIS process started and still observes, keyed by the server's operation
   * id. Each owns its connection; session_shutdown disposes them, which reaps the spawned app-servers — process ownership at
   * teardown, never a control verb.
   */
  const liveForgeOperations = new Map<string, ForgeOperationObserver>();
  /**
   * workflow_control (wb-cra): the live Claude SDK queries THIS process runs, keyed by invocation and call index, each
   * with the SDK session it has reported. The host fires onQueryLive/onQueryDone around every query whose stream exposes
   * interrupt(); the session binding comes from the init message. An ended query is dropped the moment the host says so,
   * so a control request can only ever reach a query that is live here — never a detached host's, never a replay.
   */
  interface LiveClaudeQuery { readonly invocationId: string; readonly call: ClaudeCallIdentity; readonly seam: { interrupt(): Promise<unknown> }; sessionId?: string }
  const liveClaudeQueries = new Map<string, LiveClaudeQuery>();
  const liveClaudeSessions = new Map<string, string>();
  const liveClaudeKey = (invocationId: string, call: ClaudeCallIdentity): string => `${invocationId}:${call.index}`;
  /**
   * workflow_control (wb-hqa): the acknowledged Claude interrupts awaiting the observer's report of the call's own terminal,
   * keyed like liveClaudeQueries. Separate from the live maps because onQueryDone deletes those BEFORE onSettled publishes
   * the terminal; the observer's control hooks settle from here, and session_shutdown disposes it.
   */
  const claudeControlRetention = createClaudeControlRetention({ projection, tasks: workflowTasks, now: () => new Date().toISOString() });
  /** Each scope's registry, beside the RF root it was built with (wb-v30k, EAT-R371). */
  const registries = new Map<string, { readonly registry: CapabilityRegistry; readonly rfRoot: string | undefined }>();
  let workbenchToolsRegistered = false;
  /**
   * wb-v30k (EAT-R371): the RF root registryFor binds for a configured setting, resolved by realpath(3) (realpathSync.native
   * reads a symlink before a later '..' segment, where fs.realpathSync applies path.resolve first). Claimed only for the
   * settings pinned in the wb-v30k workspace-binding suite: its B1 spellings bind their realpath, and its B4 settings
   * (a realpath that fails with ENOENT, ENOTDIR, ELOOP or ENAMETOOLONG, or one carrying 0x01 or DEL) bind as written; no other
   * form is claimed.
   */
  function canonicalRfRoot(configured: string): string {
    try {
      const real = realpathSync.native(configured);
      return isCleanAbsolutePath(real) ? real : configured;
    } catch {
      return configured;
    }
  }
  function registryFor(cwd: string): CapabilityRegistry {
    const scope = realpathSync(cwd);
    // wb-973.4: the swarm's RF workspace (validated setting) replaces the scope for the RF capability only; absent keeps the scope.
    // wb-v30k (EAT-R371): the setting is read again on each call and bound by canonicalRfRoot, and a scope's registry is rebuilt
    // when the RF root it was built with differs. Claimed only for the changes pinned in the wb-v30k workspace-binding suite
    // B2a-B2c (setting text rewrites, and a symlink setting retargeted under unchanged text); no other change is claimed.
    const configured = loadSettings(cwd).workbench?.reactivefiberWorkspaceRoot;
    const reactivefiberWorkspaceRoot = configured === undefined ? undefined : canonicalRfRoot(configured);
    const bound = registries.get(scope);
    if (bound !== undefined && bound.rfRoot === reactivefiberWorkspaceRoot) return bound.registry;
    const registry = new CapabilityRegistry();
    // Only reached behind the validated feature config, after the native
    // modules loaded (wb-cax.10); the registration order is the one the
    // identity capture has always digested.
    workbenchNative().registerNativeProviders(registry, scope, reactivefiberWorkspaceRoot === undefined ? undefined : { reactivefiberWorkspaceRoot });
    registries.set(scope, { registry, rfRoot: reactivefiberWorkspaceRoot });
    return registry;
  }
  // The local OS user and Pi session identify a local operator, not remote
  // authentication. The script cannot choose or serialize this authority.
  function localPrincipal(ctx: ExtensionContext): string {
    return `local-operator:${process.getuid?.() ?? userInfo().username}:${ctx.sessionManager.getSessionId()}`;
  }
  function observerScope(ctx: ExtensionContext): ObservationScope {
    return { workspace: realpathSync(ctx.cwd), principal: localPrincipal(ctx) };
  }
  function grants(ctx: ExtensionContext): readonly string[] {
    return loadSettings(ctx.cwd).workbench?.capabilityGrants ?? [];
  }
  /**
   * A run this process holds no record of, recovered from this session's own task directory (wb-q0on, EAT-R357): the
   * script the host persisted at launch and the journal beside it, under the same run id. Bound to the session and
   * workspace of `ctx` and to the run-id shape, so a model-supplied id can name no other directory.
   */
  function recoverWorkflowRun(ctx: ExtensionContext, runId: string): { journalPath: string; scriptPath: string } | undefined {
    if (!/^wf_[a-z0-9-]{6,}$/.test(runId)) return undefined;
    try {
      const dir = sessionTaskDir(ctx.cwd, ctx.sessionManager.getSessionId());
      const scriptPath = join(dir, `${runId}.workflow.js`);
      if (!existsSync(scriptPath)) return undefined;
      return { scriptPath, journalPath: join(dir, `${runId}.workflow.jsonl`) };
    } catch {
      return undefined;
    }
  }
  /**
   * Recovered runs as workflow_reconcile reads them, one record per journal so the evidence receipts it holds on a
   * task survive between its calls. Never in workflowTasks: no surface lists a run this process did not start.
   */
  const recoveredWorkflowTasks = new Map<string, WorkflowTask>();
  function recoveredWorkflowTask(ctx: ExtensionContext, runId: string): WorkflowTask | undefined {
    const found = recoverWorkflowRun(ctx, runId);
    if (found === undefined) return undefined;
    const cached = recoveredWorkflowTasks.get(found.journalPath);
    if (cached !== undefined) return cached;
    let script: string;
    try {
      script = readFileSync(found.scriptPath, "utf-8");
    } catch {
      return undefined;
    }
    const task = createWorkflowTask({ id: runId, script, scriptPath: found.scriptPath, journalPath: found.journalPath });
    // Not live here: the process that ran it is gone, so nothing in this one can still be running it.
    task.status = "killed";
    task.observationScope = { ...observerScope(ctx), sessionId: ctx.sessionManager.getSessionId() };
    recoveredWorkflowTasks.set(found.journalPath, task);
    return task;
  }
  /** The gate.run root: an absolute path resolving to the bound workspace or a package inside it; anything else is undefined, never repaired. */
  function forgeRunRoot(target: string, workspace: string): string | undefined {
    if (!isAbsolute(target)) return undefined;
    try {
      const resolved = realpathSync(target);
      return resolved === workspace || resolved.startsWith(`${workspace}/`) ? resolved : undefined;
    } catch {
      return undefined;
    }
  }
  function sourceSettings(ctx: ExtensionContext): WorkbenchSettings | undefined {
    return loadSettings(ctx.cwd).workbench;
  }
  const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  // Files of THIS installed host, rather than executable names or a mutable
  // package version string. Local vendor tarballs/lock come from identity.ts.
  const hostLane = dirname(fileURLToPath(import.meta.url)).endsWith(`${sep}dist`) ? "dist" : "src";
  function implementationFiles(root: string, extensions: readonly string[]): string[] {
    const paths: string[] = [];
    function visit(directory: string): void {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (entry.name === "node_modules") continue;
        const path = join(directory, entry.name);
        if (entry.isDirectory()) visit(path);
        else if (entry.isFile() && extensions.some(extension => entry.name.endsWith(extension))) paths.push(realpathSync(path));
        if (paths.length > 4096) throw new Error("Identity implementation file budget exceeded.");
      }
    }
    visit(root);
    return paths.sort();
  }
  const hostArtifacts = implementationFiles(join(packageRoot, hostLane), hostLane === "src" ? [".ts"] : [".js", ".mjs", ".cjs"]);
  function runtimeArtifacts(): string[] {
    const artifacts = new Set<string>();
    for (const specifier of ["@anthropic-ai/claude-agent-sdk", "@forge/sdk", "@furnace/sdk", "@hyperunix/sdk", "typebox"]) {
      const entry = fileURLToPath(import.meta.resolve(specifier));
      let root = dirname(entry);
      while (!existsSync(join(root, "package.json"))) {
        const parent = dirname(root);
        if (parent === root) throw new Error("Resolved SDK package manifest unavailable.");
        root = parent;
      }
      artifacts.add(realpathSync(join(root, "package.json")));
      for (const path of implementationFiles(root, [".js", ".mjs", ".cjs", ".json"])) artifacts.add(path);
    }
    if (artifacts.size > 4096) throw new Error("Identity runtime SDK file budget exceeded.");
    return [...artifacts].sort();
  }

  function invocationInput(ctx: ExtensionContext, task: WorkflowTask, settings: WorkbenchSettings,
    descriptors: readonly CapabilityDescriptor[]): IdentityCaptureInput {
    const basis = workspaceCandidateBasis(ctx.cwd);
    if (task.workspaceSourceState === "measured" && basis.state !== "measured") {
      throw new Error("IDENTITY_CONFLICT: measured Git candidate is no longer measurable.");
    }
    task.workspaceSourceState = basis.state;
    return {
      definition: { kind: "script", id: task.scriptPath ?? task.id, schemaVersion: WORKFLOW_SCRIPT_SCHEMA_VERSION },
      scriptPath: task.scriptPath ?? "", packageRoot, hostArtifacts, runtimeArtifacts: runtimeArtifacts(),
      logicalInvocationId: task.id,
      principal: { issuer: "pi-local-operator", subject: localPrincipal(ctx) },
      workspace: { path: realpathSync(ctx.cwd), sourceBasis: basis.sourceBasis },
      effectiveConfig: {
        workflowAgentBackend: "claude", model: settings.model ?? null,
        permissionMode: settings.permissionMode ?? "dontAsk", settingSources: settings.settingSources ?? [],
        tools: settings.tools ?? [], roles: settings.roles ?? {}, grants: settings.capabilityGrants ?? [],
        inputDigest: identityDigest("workflow-input", task.args === undefined ? { supplied: false } : { supplied: true, value: task.args }),
      },
      hostAbi: { runtime: "node", version: process.versions.node, platform: process.platform,
        arch: process.arch, interfaceVersion: "pi-workbench/v1" },
      providerDescriptors: descriptors.map(descriptor => ({
        id: descriptor.id, version: descriptor.version, contractSource: descriptor.contractSource ?? "unavailable",
        inputSchema: descriptor.inputSchema as IdentityCaptureInput["providerDescriptors"][number]["inputSchema"],
        ...(descriptor.outputSchema ? { outputSchema: descriptor.outputSchema as IdentityCaptureInput["providerDescriptors"][number]["inputSchema"] } : {}),
        effectClass: descriptor.effectClass, permissions: descriptor.permissions,
        supportedModes: descriptor.supportedModes,
      })),
    };
  }

  /**
   * wb-413a: the readings the run's Claude host replays under (replay-dependencies.ts, whose module doc lists the Git
   * candidate forms claimed): the source reading of the cwd's HEAD with the identity capture's Git candidate, and the
   * instruction and provider readings of the setting sources the run names (as the wiring suite names them: user,
   * project, local, and user with local) under claudeUserConfigDir (CLAUDE_CONFIG_DIR, else ~/.claude). A run whose
   * settingSources is unset hands both readers no source: the eight user, project and local instruction and setting
   * files the fail-closed suite changes leave the readings equal and the recorded answer replays (wb-6b3z
   * FCB-UNNAMED-SOURCES). NOT CLAIMED: which identity the provider reading is handed here (one process cannot vary its
   * SDK), and a settingSources set to the empty list.
   */
  function claudeReplayDependencies(ctx: ExtensionContext, task: WorkflowTask, settings: WorkbenchSettings,
    input: IdentityCaptureInput): ClaudeReplayDependencies {
    const cwd = realpathSync(ctx.cwd);
    const sources = settings.settingSources ?? [];
    const configDir = claudeUserConfigDir(process.env, homedir(), cwd);
    return {
      source: sourceDependency(observedPackageHead(cwd), { sourceBasis: input.workspace.sourceBasis, state: task.workspaceSourceState ?? "unknown" }),
      instructions: instructionDependency(cwd, sources, configDir),
      provider: providerDependency(task.identityReceipt, cwd, sources, configDir),
    };
  }

  /** A native reference scope the pure reply builder admits (clean text within its 256-byte identity bound), else none. */
  function referenceScope(path: string): { scope: string } | Record<string, never> {
    return Buffer.byteLength(path) <= 256 && stripUnsafeText(path) === path ? { scope: path } : {};
  }
  // workflow_execute launchers (wb-syh). Each receives the admission and its host-bound provenance (principal,
  // workspace scope, session, grant, admission policy); neither reads authority from the model, and each resolves to
  // the native references the host can report now, never to completion.
  async function launchEmbeddedWorkflow(ctx: ExtensionContext, launch: ExecuteLaunch): Promise<readonly NativeRef[]> {
    if (!isWorkflowsEnabled()) throw new Error("Workflows are disabled in this session.");
    const meta = extractMeta(launch.source.source).meta;
    const runId = launch.invocationId;
    let journalPath: string | undefined;
    try {
      const dir = sessionTaskDir(ctx.cwd, ctx.sessionManager.getSessionId());
      writeFileSync(join(dir, `${runId}.workflow.js`), launch.source.source, "utf-8");
      journalPath = join(dir, `${runId}.workflow.jsonl`);
    } catch (err) {
      console.warn(`[pi-subagents] could not persist workflow script: ${err instanceof Error ? err.message : String(err)}`);
    }
    const task = createWorkflowTask({
      id: runId, script: launch.source.source, scriptPath: launch.source.sourceRef, args: launch.input, meta,
      toolCallId: launch.toolCallId, ...(journalPath !== undefined ? { journalPath } : {}),
    });
    workflowTasks.set(runId, task);
    widget.update();
    fleet.update();
    // Background, like SubagentWorkflow: the reference comes back now and completion is read through workflow_observe.
    void runWorkflowTask(ctx, task).then(() => notifyWorkflowFinished(task));
    return [{ provider: "pi-workflow", type: "task", id: runId, ...referenceScope(launch.scope.workspace) }];
  }
  /**
   * workflow_execute's function branch (wb-4bxo, packet P04), composed only from SubagentsExtensionInjection.functionHosting.
   * The chain host's authority reads are this session's own on every call (the grants from settings, the local principal and the
   * session: RF01, RF09); source admission, the installed package, the SDK edge and the installed host's start are the hosting's
   * (RF07, RF08, RF17, RF17b). The detached run is composed only where the hosting sets startDetached (wb-zswl: DF02; RF12 where
   * it does not).
   */
  function hostedFunctionDeps(hosting: WorkflowFunctionHosting): WorkflowFunctionDeps {
    const startDetached = hosting.startDetached;
    return {
      contract: hosting.contract,
      chainHost: toolCtx => ({
        authority: {
          grants: () => grants(toolCtx),
          identity: () => ({ principal: localPrincipal(toolCtx), sessionId: toolCtx.sessionManager.getSessionId() }),
        },
        source: hosting.source,
        package: hosting.package,
        ...(hosting.sdk !== undefined ? { sdk: hosting.sdk } : {}),
      }),
      run: (toolCtx, launch, started) => runHostedFunction(toolCtx, hosting, launch, started),
      ...(startDetached !== undefined
        ? {
            runDetached: (toolCtx: ExtensionContext, launch: ExecuteFunctionLaunch, started: (nativeRefs: readonly NativeRef[]) => void) =>
              runDetachedFunction(toolCtx, request => startDetached.call(hosting, request), launch, started),
          }
        : {}),
    };
  }
  /**
   * The journal of one hosted function invocation (wb-mwsy, MNI packet P06: EAT-R250 criteria 1 and 2, extending EAT-R041 and
   * EAT-R042; the cases of test/workbench-function-intent-journal.test.ts in brackets): <invocation id>.workflow.jsonl in the
   * session's task directory, appended through journalAppender, which reads a dispatched marker back before it answers true
   * [FJ14: a row appended that cannot be read back answers false]. A task directory that cannot be made answers false, so the
   * intent row does not reach the file [FJ01, FJ09]. runHostedFunction appends the intent row before the host is asked to start
   * the run, and the start is not called when that row does not reach the file [FJ01, FJ14]; the dispatched row once the start
   * answered [FJ04]; the settled row once the run's settlement resolved [FJ05]. A start or a settlement that rejects appends no
   * row, so the last row stays a marker [FJ03, FJ06].
   */
  function functionJournal(toolCtx: ExtensionContext, launch: ExecuteFunctionLaunch): (entry: WorkflowJournalEntry) => boolean {
    try {
      return journalAppender(join(sessionTaskDir(toolCtx.cwd, launch.scope.sessionId), `${launch.invocationId}.workflow.jsonl`));
    } catch {
      return () => false;
    }
  }
  /** The intent the launch is decided under (journal.ts WorkflowJournalIntent), read from the chain's frozen grant [FJ02, FJ10]. */
  function functionIntent(launch: ExecuteFunctionLaunch): NonNullable<WorkflowJournalEntry["intent"]> {
    const { authority, source, sdkRights, packageIdentity } = launch.grant;
    return {
      invocationId: launch.invocationId,
      definitionId: launch.definition.id,
      definitionDigest: launch.definition.artifactDigest,
      inputDigest: launch.inputDigest,
      principal: authority.identity.principal,
      sessionId: authority.identity.sessionId,
      grants: [...authority.grants],
      sdkRights: [...sdkRights],
      operatorId: source.operatorId,
      sourceIdentity: source.identity.digest,
      packageIdentity,
    };
  }
  /**
   * One row of the invocation's journal, at position 0 under one key (the admission's digest of the call's input), capability
   * (the reviewed entrypoint id) and effect class: the intent row is a dispatched marker carrying the intent, the dispatched row
   * a marker carrying the host's native references, and the settled row reads ok and carries them, with no marker.
   */
  function functionJournalRow(launch: ExecuteFunctionLaunch, phase: "intent" | "dispatched" | "settled", nativeRefs: readonly NativeRef[] = []): WorkflowJournalEntry {
    const row: WorkflowJournalEntry = {
      index: 0,
      key: launch.inputDigest,
      ok: phase === "settled",
      kind: "node",
      capabilityId: launch.entrypoint.id,
      effectClass: FUNCTION_EFFECT_CLASS,
    };
    if (phase !== "settled") row.dispatched = true;
    if (phase === "intent") row.intent = functionIntent(launch);
    else row.nativeRefs = [...nativeRefs];
    return row;
  }
  /**
   * One hosted function run, the chain's one effect (cases of test/workbench-registered-function.test.ts in brackets). The
   * invocation is registered in the existing workflow task store, scoped to the launching session, workspace and principal
   * [RF02], before the host is asked to start it [RF16: inside the start, workflow_observe reads it running]; a host that rejects
   * at start leaves no task [RF14]. Once the host started it, the Pi task reference and the host's references are reported
   * [RF01]; the task then settles with the run: completed [RF03], or failed with a fixed text that carries none of the
   * producer's [RF03b]. A run that settles with one of the four original Mechanical outcomes keeps it on the task as its
   * mechanicalOutcome, beside the completed status (wb-9a1o, packet P05, EAT-R242). What it keeps is claimed only for the outcome
   * objects, settled values and rejection reasons that the cases of test/workbench-function-outcome-projection.test.ts pin
   * (RO01-RO05, as that file's header lists them); for any other this comment claims nothing.
   */
  async function runHostedFunction(toolCtx: ExtensionContext, hosting: WorkflowFunctionHosting, launch: ExecuteFunctionLaunch, started: (nativeRefs: readonly NativeRef[]) => void): Promise<void> {
    // The intent row (functionJournal): after a launch refused with the task directory path held by a file, /agents lists Workflows (0) [FJ09].
    const journal = functionJournal(toolCtx, launch);
    if (!journal(functionJournalRow(launch, "intent"))) throw new Error(FUNCTION_INTENT_UNWRITTEN);
    const task = createWorkflowTask({
      id: launch.invocationId, script: "", args: launch.input, toolCallId: launch.toolCallId,
      meta: { name: launch.entrypoint.id, description: "Mechanical function (reviewed entrypoint)" },
    });
    task.inputDigest = launch.inputDigest;
    task.observationScope = Object.freeze({ ...launch.scope });
    workflowTasks.set(task.id, task);
    widget.update();
    fleet.update();
    let hosted: FunctionHostStarted;
    try {
      hosted = await hosting.start(Object.freeze({
        invocationId: launch.invocationId, entrypoint: launch.entrypoint, definition: launch.definition, input: launch.input,
        grant: launch.grant, signal: task.abortController.signal,
      }));
    } catch (error) {
      workflowTasks.delete(task.id);
      widget.update();
      fleet.update();
      throw error;
    }
    journal(functionJournalRow(launch, "dispatched", hosted.nativeRefs));
    started([{ provider: "pi-workflow", type: "task", id: task.id, ...referenceScope(launch.scope.workspace) }, ...hosted.nativeRefs]);
    let failed = false;
    let settled: unknown;
    try {
      settled = await hosted.settled;
    } catch {
      failed = true;
    }
    if (!failed) journal(functionJournalRow(launch, "settled", hosted.nativeRefs));
    if (task.status === "running") {
      task.status = failed ? "failed" : "completed";
      if (failed) task.error = FUNCTION_RUN_FAILED;
      const outcome = failed ? undefined : projectMechanicalOutcome(settled);
      if (outcome !== undefined) task.mechanicalOutcome = outcome;
    }
    task.endTime = Date.now();
    notifyWorkflowFinished(task);
  }
  /**
   * One detached function run, the chain's one effect for hostMode detached (wb-zswl, MWI EAT-R064; the cases of
   * test/workbench-detached-function.test.ts in brackets). The intent row reaches the invocation's journal before the detached
   * host is asked to start [DF08, DF10]; its start receives one frozen request and no AbortSignal of this session [DF03]; once it
   * answered, the dispatched row carries its native references [DF08] and they alone are reported [DF02]; this effect settles with
   * the detached host's settlement, so the chain's writer lease is held until then [DF07].
   */
  async function runDetachedFunction(
    toolCtx: ExtensionContext,
    start: (request: FunctionHostDetachedStart) => Promise<FunctionHostStarted>,
    launch: ExecuteFunctionLaunch,
    started: (nativeRefs: readonly NativeRef[]) => void,
  ): Promise<void> {
    const journal = functionJournal(toolCtx, launch);
    if (!journal(functionJournalRow(launch, "intent"))) throw new Error(FUNCTION_INTENT_UNWRITTEN);
    const hosted = await start(Object.freeze({
      invocationId: launch.invocationId, entrypoint: launch.entrypoint, definition: launch.definition, input: launch.input,
      inputDigest: launch.inputDigest, grant: launch.grant,
    }));
    journal(functionJournalRow(launch, "dispatched", hosted.nativeRefs));
    started(hosted.nativeRefs);
    try {
      await hosted.settled;
    } catch {
      return;
    }
    journal(functionJournalRow(launch, "settled", hosted.nativeRefs));
  }
  /**
   * The Claude half of a registered detached launch, its Claude config and its grants, for both producers (wb-wupg, MWI
   * EAT-R012/EAT-R013). What it returns is claimed only for the settings, held rights and launches that
   * test/workbench-detached-grants.test.ts pins through both producers, as that file's header lists them; for any other
   * settings shape, held right list or launch it is NOT CLAIMED here.
   */
  function detachedClaudeLaunch(ctx: ExtensionContext, settings: WorkbenchSettings | undefined) {
    const tools = settings?.tools ?? [];
    const roles = settings?.roles;
    const roleTools = Object.values(roles ?? {}).flatMap(role => role.tools ?? []);
    const required = new Set(["claude:invoke", ...[...tools, ...roleTools].map(tool => `claude:tool:${tool}`)]);
    const held = grants(ctx);
    return {
      claude: {
        ...(settings?.model !== undefined ? { model: settings.model } : {}),
        ...(settings?.tools !== undefined ? { tools: settings.tools } : {}),
        ...(roles !== undefined ? { roles } : {}),
      },
      grants: [...required].filter(grant => held.includes(grant)),
    };
  }
  /**
   * The extension-owned detached base of the registered launch paths (wb-r1bz, EAT-R341): join(<agent dir>,
   * "workbench-detached") with the agent directory resolved to its real path first, so a HOME spelled through a symlink
   * (/home/<user> -> /local/home/<user>) reaches the launcher's unchanged owner, mode and ancestor checks as the canonical
   * path it names. Only the agent directory is resolved: the base and everything under it reach those checks as spelled,
   * so a base replaced by a symlink still refuses. An agent directory whose realpath fails with ENOENT (it does not exist)
   * or ELOOP (a symlink loop) stays as spelled, for the launcher's own checks to refuse.
   */
  function detachedBase(): string {
    const agentDir = getAgentDir();
    let resolved = agentDir;
    try {
      resolved = realpathSync(agentDir);
    } catch {}
    return join(resolved, "workbench-detached");
  }
  async function launchDetachedWorkflow(ctx: ExtensionContext, launch: ExecuteLaunch): Promise<readonly NativeRef[]> {
    const settings = sourceSettings(ctx);
    const claude = settings?.workflowAgentBackend === "claude" ? detachedClaudeLaunch(ctx, settings) : undefined;
    // The review assertion is the operator's own: a digest-pinned saved source launched under the execute+detach conjunction.
    const receipt = await workbenchNative().launchDetachedWorkflow({
      directory: detachedBase(), invocationId: launch.invocationId, scriptPath: launch.source.sourceRef,
      cwd: ctx.cwd, input: launch.input, trustedScript: true, backend: claude ? "claude" : "deterministic",
      providers: [], grants: claude?.grants ?? [], permissions: ["inspect", "execute"], sourceFiles: [launch.source.sourceRef],
      ...(claude ? { claude: claude.claude } : {}),
    });
    detachedObservation.launched(receipt);
    return [
      { provider: "local-detached", type: "invocation", id: receipt.invocationId, ...referenceScope(receipt.invocationDirectory) },
      { provider: "local-detached", type: "host-instance", id: receipt.hostInstanceId },
    ];
  }

  // Both tools are registered through Pi, so their permissions apply on the
  // real model path; neither accepts a caller-supplied principal or workspace.
  async function registerWorkbenchTools(ctx: ExtensionContext): Promise<void> {
    if (workbenchToolsRegistered || sourceSettings(ctx)?.workflowAgentBackend !== "claude") return;
    workbenchToolsRegistered = true;
    // The validated feature config is the switch (docs/workbench/17 § "Install
    // profile"): the native SDKs and provider adapters load here, once, and
    // nowhere earlier, so a Pi install with the Workbench off never resolves
    // them. A load that fails leaves the standard upstream surface intact,
    // says why, and lets the next session start try again.
    try {
      await (injected.loadWorkbenchNative ?? loadWorkbenchNative)();
    } catch (error) {
      workbenchToolsRegistered = false;
      // The load error's message is a producer string, so it is display text: the one helper's label layout redacts every
      // reading of a gap before anything is stripped (wb-72c), where deleting unsafe units first left a split credential readable.
      const reason = sanitizeWorkbenchText(error instanceof Error ? error.message : String(error), 300, "label");
      const message = `Workbench tools not registered: native modules failed to load (${reason}).`;
      if (ctx.hasUI) ctx.ui.notify(message, "warning");
      else console.warn(`[pi-subagents] ${message}`);
      return;
    }
    // Metadata only (wb-h8f.6, owner R2 on the wb-h8f.4 gate): the wb-69g.2 catalog builder's tool-reply/v1 page applies
    // the exact discover:<id> grant, and no provider invoke() or inspect() is ever called from here.
    pi.registerTool(defineTool({
      name: "workbench_catalog",
      label: "Workbench catalog",
      description: `List host-registered native capabilities visible under independent discover grants, as a bounded ${TOOL_REPLY_CONTRACT_VERSION} page: filter matches a capability id or description, limit sizes the page and nextCursor continues it. Discovery never implies invoke.`,
      parameters: Type.Object({
        filter: Type.Optional(Type.String()),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: TOOL_REPLY_MAX_LIMIT })),
        cursor: Type.Optional(Type.String()),
      }),
      execute: async (_id, params, _signal, _onUpdate, ctx) =>
        textResult(sanitizeWorkbenchJsonText(buildWorkflowCatalogReply(registryFor(ctx.cwd).catalogSnapshot(), grants(ctx), { filter: params.filter, limit: params.limit, cursor: params.cursor }))),
    }));
    // Metadata only: the reply builder applies the exact inspect:<id> grant and an advertised, implemented
    // inspect mode, and no provider invoke() or inspect() is ever called from here.
    pi.registerTool(defineTool({
      name: "workflow_inspect",
      label: "Inspect workflow capability",
      description: "Read a bounded, static projection of one host-registered capability (definition, schema or operations). Requires the exact inspect:<capabilityId> grant and an advertised inspect mode; never invokes the capability.",
      parameters: Type.Object({
        target: Type.String({ minLength: 1, maxLength: 200 }),
        view: Type.Optional(Type.Union(INSPECT_VIEWS.map(view => Type.Literal(view)))),
      }),
      execute: async (_id, params, _signal, _onUpdate, ctx) =>
        textResult(sanitizeWorkbenchJsonText(buildWorkflowInspectReply(registryFor(ctx.cwd).catalogSnapshot(), grants(ctx), params.target, params.view))),
    }));
    /**
     * workflow_validate shows the model one dialect (wb-h8f.6; the wb-69g.6 gate F2 wiring requirement, owner 14:55Z): the
     * builder's workbench.validate-reply/v1 record is folded into workbench.tool-reply/v1 member by member, and its own
     * contract string never reaches the model. A refusal takes tool-reply's error shape, with the builder's fixed typed
     * reason as the message. A cut reply carries tool-reply's byte-cap marker naming the tool's cap. Every string is the
     * builder's, already through its per-field sanitizers, and the folded envelope passes sanitizeWorkbenchJsonText again.
     */
    interface WorkflowValidateToolRefusal {
      readonly contract: typeof TOOL_REPLY_CONTRACT_VERSION;
      readonly tool: "workflow_validate";
      readonly ok: false;
      readonly invoked: false;
      readonly executed: false;
      readonly status: "refused";
      readonly error: { readonly code: ValidateRefusalCode; readonly category: CapabilityErrorCategory; readonly message: string };
    }
    type WorkflowValidateToolCompleted = Omit<ValidateCompletedReply, "contractVersion" | "truncation"> & {
      readonly contract: typeof TOOL_REPLY_CONTRACT_VERSION;
      readonly tool: "workflow_validate";
      readonly ok: true;
      readonly invoked: false;
      readonly truncated?: ByteCapMarker;
    };

    function workflowValidateToolReply(reply: WorkflowValidateReply, maxBytes: number): WorkflowValidateToolRefusal | WorkflowValidateToolCompleted {
      if (reply.status === "refused") {
        const { code, category, reason } = reply.refusal;
        return { contract: TOOL_REPLY_CONTRACT_VERSION, tool: "workflow_validate", ok: false, invoked: false, executed: false, status: "refused", error: { code, category, message: reason } };
      }
      const { contractVersion: _builderContract, truncation, ...body } = reply;
      return {
        contract: TOOL_REPLY_CONTRACT_VERSION, tool: "workflow_validate", ok: true, invoked: false, ...body,
        ...(truncation ? { truncated: { reason: "byte-cap", maxBytes } } : {}),
      };
    }

    /**
     * The tool's cap is tool-reply's default and holds for the folded text the model reads. The builder fits its own record
     * to the budget it is given, and its 4096-byte throwing floor stays internal, so an envelope over the cap is rebuilt
     * under a budget smaller by the measured overshoot.
     */
    function workflowValidateToolText(input: Omit<BuildWorkflowValidateReplyInput, "maxBytes">): string {
      const cap = TOOL_REPLY_DEFAULT_MAX_BYTES;
      let budget = cap;
      for (;;) {
        const text = sanitizeWorkbenchJsonText(workflowValidateToolReply(buildWorkflowValidateReply({ ...input, maxBytes: budget }).reply, cap));
        const over = Buffer.byteLength(text) - cap;
        if (over <= 0) return text;
        budget -= over;
      }
    }

    // wb-h8f.6: the wb-69g.6 builder over the host-resolved source, with the grant snapshot from grants(ctx) only; its
    // reply reaches the model folded into workbench.tool-reply/v1 (workflowValidateToolText). The grant refusal and the
    // outside-workspace denial keep today's bytes and run before any source read.
    pi.registerTool(defineTool({
      name: "workflow_validate",
      label: "Validate workflow source",
      description: `Read and validate saved workflow syntax, literal metadata and possible calls without executing or editing source. Requires workbench:design. Name the source by name or scriptPath, or by the sourceRef a catalog lists; a digest (sha256:<64 lowercase hex>) beside sourceRef pins its exact bytes, and a source that does not match is refused, never validated. mode is "static" only: syntax is compiled, never executed. inputs are checked against the source's declared meta.inputSchema: a mismatch, or a declared schema this host cannot check, is a typed refusal, and a source that declares none reports them as uncertain. bindings map capability ids to versions and are compared with the authorized registry snapshot: a malformed map or a version the snapshot does not bind is a typed refusal, and a capability the snapshot does not show is reported as uncertain. The reply is ${TOOL_REPLY_CONTRACT_VERSION}: errors, warnings and uncertain conditions in three arrays with offered and returned counts, and a byte-cap marker when the reply was cut.`,
      parameters: Type.Object({
        name: Type.Optional(Type.String()),
        scriptPath: Type.Optional(Type.String()),
        sourceRef: Type.Optional(Type.String()),
        digest: Type.Optional(Type.String()),
        mode: Type.Optional(Type.Literal("static")),
        inputs: Type.Optional(Type.Unknown()),
        bindings: Type.Optional(Type.Unknown()),
      }),
      execute: async (_id, params, _signal, _onUpdate, ctx) => {
        const rights = grants(ctx);
        if (!rights.includes(VALIDATE_REPLY_GRANT)) return textResult("Permission denied: workbench:design grant required.");
        try {
          // name or scriptPath locates the source as before; sourceRef alone locates it (docs/11), and beside a locator it
          // is an identity the builder checks against the resolved source.
          const locator = params.name || params.scriptPath ? { name: params.name, scriptPath: params.scriptPath } : { scriptPath: params.sourceRef };
          if (locator.scriptPath) {
            const root = realpathSync(ctx.cwd);
            const target = realpathSync(resolve(root, locator.scriptPath));
            if (target !== root && !target.startsWith(`${root}${sep}`)) return textResult("Source denied outside workspace.");
          }
          const source = inspectWorkflowSource(locator, ctx.cwd);
          // An identity the caller did not assert is the host-resolved one; the builder still re-hashes the bytes against it.
          const request: WorkflowValidateRequest = {
            sourceRef: params.sourceRef ?? source.sourceRef,
            digest: params.digest ?? source.definition.artifactDigest,
            ...(params.mode !== undefined ? { mode: params.mode } : {}),
            ...(params.inputs !== undefined ? { inputs: params.inputs } : {}),
            ...(params.bindings !== undefined ? { bindings: params.bindings } : {}),
          };
          return textResult(workflowValidateToolText({ request, source, grants: rights, registry: registryFor(ctx.cwd) }));
        } catch (error) { return textResult(sanitizeWorkbenchText(error instanceof Error ? error.message : String(error), WORKBENCH_TEXT_LIMIT, "text")); }
      },
    }));
    pi.registerTool(defineTool({
      name: "workflow_catalog",
      label: "Workflow source catalog",
      description: "Read a bounded catalog of saved workflow definitions and source digests. Requires workbench:design; does not execute source.",
      parameters: Type.Object({ filter: Type.Optional(Type.String()), limit: Type.Optional(Type.Integer({minimum:1,maximum:20})), cursor: Type.Optional(Type.String({maxLength:2048})) }),
      execute: async (_id, params, _signal, _onUpdate, ctx) => {
        if (!grants(ctx).includes("workbench:design")) return textResult("Permission denied: workbench:design grant required.");
        if (params.limit !== undefined && (!Number.isSafeInteger(params.limit) || params.limit < 1 || params.limit > 20)) return textResult("Invalid catalog limit.");
        try {
          const catalog = catalogWorkflows(ctx.cwd, params);
          return textResult(sanitizeWorkbenchJsonText({ ...catalog, entries: catalog.entries.map(({name,source}) => ({name,definition:source.definition,sourceRef:source.sourceRef})) }));
        } catch (error) { return textResult(sanitizeWorkbenchText(error instanceof Error ? error.message : String(error))); }
      },
    }));
    // wb-h8f.7: the bounded compare-tool.ts reply over today's compareWorkflowRuns result, with the grant snapshot from
    // grants(ctx) and the native references this handler's projection read collected; grants, scope and principal stay
    // host-owned, and the design+observe refusal and the scope refusal keep today's bytes in today's order.
    pi.registerTool(defineTool({
      name: "workflow_compare",
      label: "Compare workflow evidence",
      description: `Compare captured workflow source/config/input cohorts without claiming causal gains or complete native metrics. Requires workbench:design and workbench:observe. Name the reference and candidate tasks; dimensions selects metrics by name. The reply is ${TOOL_REPLY_CONTRACT_VERSION}: source, config and basis alignment rows with every confound, the comparison protocol's pins, measured metrics with their run counts or declined rows with their reasons, the raw native references of both tasks, offered and returned counts, and a byte-cap marker when the reply was cut.`,
      parameters: Type.Object({
        referenceTask: Type.String(),
        candidateTask: Type.String(),
        dimensions: Type.Optional(Type.Array(Type.String(), { maxItems: COMPARE_REPLY_MAX_DIMENSIONS })),
      }),
      execute: async (_id, params, _signal, _onUpdate, ctx) => {
        const rights = grants(ctx);
        if (!rights.includes("workbench:design") || !rights.includes("workbench:observe")) return textResult("Permission denied: design and observe grants required.");
        const scope = observerScope(ctx);
        const runs: CompareRun[] = [];
        for (const id of [params.referenceTask, params.candidateTask]) {
          const task = workflowTasks.get(id);
          if (!task?.identityReceipt || task.observationScope?.principal !== scope.principal || task.observationScope.workspace !== scope.workspace) return textResult("Comparison receipt unavailable in this operator/workspace scope.");
          // The host-measured Git basis label travels with the receipt: identical unmeasured subject-basis digests must read as a confound, not a match.
          // Metrics are the task's own native latency rows from this projection (wb-rz62), never a list written here.
          runs.push(nativeCompareRun(projection, { snapshot: task.identityReceipt, scope, invocationId: id, inputDigest: task.inputDigest, workspaceSourceState: task.workspaceSourceState }));
        }
        return textResult(buildWorkflowCompareReply({
          comparison: compareWorkflowRuns([runs[0]], [runs[1]]),
          grants: rights,
          ...(params.dimensions !== undefined ? { dimensions: params.dimensions } : {}),
          nativeRefs: { reference: runs[0].nativeRefs, candidate: runs[1].nativeRefs },
        }).text);
      },
    }));
    pi.registerTool(defineTool({
      name: "forge_gate_run",
      label: "Run a Forge gate as an observed operation",
      description: "Start one Forge gate.run on an absolute package path inside this workspace over a connection this process keeps open, observe the server's own operation and gate-step frames into the session projection, and return the server-named operation id. Requires forge:run. The operation outlives the call and completes on its own; cancel it through workflow_control under control:forge.cancel.",
      parameters: Type.Object({ target: Type.String({ minLength: 1, maxLength: 1024 }) }),
      execute: async (_id, params, _signal, _onUpdate, ctx) => {
        if (!grants(ctx).includes("forge:run")) return textResult("Permission denied: forge:run grant required.");
        const scope = observerScope(ctx);
        const root = forgeRunRoot(params.target, scope.workspace);
        if (root === undefined) return textResult("Forge gate.run denied outside the authorized workspace scope.");
        try {
          const connection = await workbenchNative().openForgeOperationConnection();
          const observer = await observeForgeGateRun(connection, {
            root, projection, scope, now: controlNow, timeoutMs: 30_000,
            // wb-cra.1: the issuing connection is retained under the server's operation id, so workflow_control's forge leg can reach it.
            retain: (operationId, issuing) => retainForgeOperation(operationId, { operations: issuing.operations, connection: issuing, workspaceRoot: scope.workspace }),
            // wb-4ap.17: the reply's run-start pin is the verdict's basis, compared with the host's own HEAD reading when the reply settles.
            observedHead: () => observedPackageHead(root),
          });
          liveForgeOperations.set(observer.operationId, observer);
          void observer.settled.then(() => { liveForgeOperations.delete(observer.operationId); });
          return textResult(sanitizeWorkbenchJsonText({ contract: "workbench.forge-gate-run/v1", operationId: observer.operationId, target: root, startedAt: observer.startedAt, completion: "not-asserted" }));
        } catch (error) {
          return textResult(sanitizeWorkbenchText(error instanceof Error ? error.message : String(error)));
        }
      },
    }));
    pi.registerTool(defineTool({
      name: "furnace_observe",
      label: "Observe external Furnace Run",
      description: "Read one bounded snapshot of an externally launched native Run and Attempt/log references in this workspace, answered in the shared tool-reply dialect: the Run's provenance and facts beside a paged, byte-capped view of its Run and Attempt rows (limit, cursor, maxBytes as workflow_observe takes them). Requires furnace:inspect. Never controls the Run.",
      parameters: Type.Object({
        runId: Type.String({minLength:1,maxLength:128}),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: OBSERVE_MAX_LIMIT })),
        cursor: Type.Optional(Type.String({ maxLength: OBSERVE_CURSOR_MAX_BYTES })),
        maxBytes: Type.Optional(Type.Integer({ minimum: OBSERVE_MIN_MAX_BYTES, maximum: OBSERVE_MAX_MAX_BYTES })),
      }),
      execute: async (_id, params, signal, _onUpdate, ctx) => {
        if (!grants(ctx).includes("furnace:inspect")) return textResult(furnaceObserveRefusal("not-granted", "Permission denied: furnace:inspect grant required."));
        // The Run identity (its landed grammar, unchanged) and the paging and byte-cap bounds, refused typed before any native read.
        const refused = furnaceObserveRequestRefusal(params);
        if (refused !== undefined) return textResult(refused);
        const scope = observerScope(ctx);
        // wb-752.13: the reply reads the Run's own viewport of the session projection, at the byte budget its builder leaves it.
        const view = { runId: params.runId, maxBytes: params.maxBytes, read: (maxBytes: number) => observeInvocation(projection, { scope, invocationId: params.runId, maxBytes,
          ...(params.limit === undefined ? {} : { limit: params.limit }), ...(params.cursor === undefined ? {} : { cursor: params.cursor }) }) };
        const { Furnace } = workbenchNative();
        const client = new Furnace({binary:"furnace",cwd:scope.workspace,timeoutMs:10_000});
        // wb-752.13: the reply reads the Run's own viewport, so the Run snapshot carries the Run ID as its trace (traceRun).
        const observer = new FurnaceObserver(client, { workspaceRoot:scope.workspace,runId:params.runId,scope,traceRun:true,
          limits:{maxPolls:1,intervalMs:1000,maxElapsedMs:30_000,attemptLimit:20,logBytes:512,callTimeoutMs:10_000}, signal });
        try {
          const reading = await observer.snapshot();
          projection.refresh(observer.projectionSnapshot(reading));
          // The Attempt rows and their native-confirmed Run->Attempt ownership edges (the topology's Run snapshot is the one above).
          const topology = observer.projectionTopology(reading);
          furnaceObservedAttempts.record(params.runId, topology.snapshots.slice(1).map(snapshot => snapshot.source));
          for (const attempt of topology.snapshots.slice(1)) projection.refresh(attempt);
          for (const relation of topology.relations) projection.relate(relation);
          return textResult(furnaceObserveReply(view, reading));
        } catch (error) {
          projection.markStale({ scope, ref: {provider:"furnace",type:"run",id:params.runId,scope:scope.workspace} });
          // wb-752.13 (docs/09 "Freshness and ambiguity"): the Attempt rows earlier answered reads of this Run refreshed are no
          // more confirmed than the Run, so the refs the recorder hands back for the Run are marked stale too, in the order the
          // recorder hands them back, under this call's scope (test/workbench-furnace-observe-reply.test.ts states the sessions
          // it pins this for).
          for (const ref of furnaceObservedAttempts.refs(params.runId)) projection.markStale({ scope, ref });
          return textResult(furnaceObserveFailure(view, error));
        }
        finally { observer.close(); }
      },
    }));
    pi.registerTool(defineTool({
      name: "workflow_detached",
      label: "Local detached workflow host",
      description: "Explicit same-machine private host launch or reattachment. Survives Pi disconnect, not host crash. Requires local-host grants; reviewed source only, never remote authentication or automatic retry.",
      parameters: Type.Object({ action: Type.Union([Type.Literal("launch"),Type.Literal("inspect")]), invocationId:Type.String({minLength:1,maxLength:100}), scriptPath:Type.Optional(Type.String()), trustedScript:Type.Optional(Type.Boolean()), backend:Type.Optional(Type.Union([Type.Literal("deterministic"),Type.Literal("claude")])) }),
      execute: async (_id, params, _signal, _onUpdate, ctx) => {
        if (!grants(ctx).includes(params.action === "launch" ? "workbench:detach" : "workbench:observe")) return textResult("Permission denied: explicit detached launch or observe grant required.");
        // EAT-R485: the master switch closes the launch; inspect only reads a run that exists, so it stays open.
        if (params.action === "launch" && !isWorkflowsEnabled()) return textResult(sanitizeWorkbenchText(WORKFLOWS_DISABLED_REASON, WORKBENCH_TEXT_LIMIT, "text"));
        const directory=detachedBase();
        try {
          if (params.action === "inspect") {
            const snapshot = await workbenchNative().connectDetachedWorkflow(directory,params.invocationId).inspect();
            // wb-79k.3 (W13/VC-7): the reading this inspect took reaches the session's live projection, under this session's scope,
            // the detached host's local operator and the host clock. Observation only: the reply stays the inspect snapshot.
            try {
              detachedObservation.observe({ projection, scope: observerScope(ctx), operator: () => workbenchNative().localOperator(), now: () => new Date().toISOString() },
                params.invocationId, snapshot);
            } catch {
              // The wiring answers its own refusals; a scope read that throws projects nothing and never changes the reply.
            }
            return textResult(sanitizeWorkbenchJsonText(snapshot, 4096));
          }
          if (params.trustedScript !== true || !params.scriptPath) return textResult("Launch requires an explicitly reviewed trusted scriptPath.");
          const source=inspectWorkflowSource({scriptPath:params.scriptPath},ctx.cwd);
          const claude=params.backend === "claude" ? detachedClaudeLaunch(ctx,sourceSettings(ctx)) : undefined;
          const receipt=await workbenchNative().launchDetachedWorkflow({ directory,invocationId:params.invocationId,scriptPath:source.sourceRef,cwd:ctx.cwd,input:null,trustedScript:true,
            backend:params.backend ?? "deterministic",providers:[],grants:claude?.grants ?? [],permissions:["inspect","execute"],sourceFiles:[source.sourceRef],
            ...(claude ? {claude:claude.claude} : {}),
          });
          detachedObservation.launched(receipt);
          return textResult(sanitizeWorkbenchJsonText(receipt, 4096));
        } catch (error) { return textResult(sanitizeWorkbenchText(error instanceof Error ? error.message : String(error))); }
      },
    }));
    pi.registerTool(defineTool({
      name: "workflow_observe",
      label: "Observe workflow",
      description: "Read a bounded, redacted workflow projection by task ID: paged nodes (cursor), tone/kind/relations/events selectors, the scope's typed identity refusals (identityRefusals selector), freshness summary, anomalies and a byte cap. Requires workbench:observe; not an execution authority.",
      parameters: Type.Object({
        taskId: Type.String(),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: OBSERVE_MAX_LIMIT })),
        cursor: Type.Optional(Type.String({ maxLength: OBSERVE_CURSOR_MAX_BYTES })),
        maxBytes: Type.Optional(Type.Integer({ minimum: OBSERVE_MIN_MAX_BYTES, maximum: OBSERVE_MAX_MAX_BYTES })),
        selectors: Type.Optional(Type.Object({
          tone: Type.Optional(Type.Union([Type.Literal("active"), Type.Literal("success"), Type.Literal("failure"), Type.Literal("waiting"), Type.Literal("unknown")])),
          kind: Type.Optional(Type.String({ minLength: 1 })),
          relations: Type.Optional(Type.Boolean()),
          events: Type.Optional(Type.Object({
            limit: Type.Integer({ minimum: 1, maximum: OBSERVE_MAX_LIMIT }),
            after: Type.Optional(Type.Object({
              source: Type.Object({ provider: Type.String(), type: Type.String(), id: Type.String(), scope: Type.Optional(Type.String()) }),
              projectionEventId: Type.String(),
            })),
          })),
          // wb-86q: one bounded page of the request scope's typed identity refusals (closed vocabulary, never the refused text).
          identityRefusals: Type.Optional(Type.Object({ limit: Type.Integer({ minimum: 1, maximum: OBSERVE_MAX_LIMIT }) })),
        })),
      }),
      execute: async (_id, params, _signal, _onUpdate, ctx) => {
        if (!grants(ctx).includes("workbench:observe")) return textResult("Permission denied: workbench:observe grant required.");
        if (!/^wf_[a-z0-9-]{6,}$/.test(params.taskId)) return textResult("Invalid workflow task ID.");
        if (params.limit !== undefined && (!Number.isSafeInteger(params.limit) || params.limit < 1 || params.limit > OBSERVE_MAX_LIMIT))
          return textResult(`Invalid observation limit (1..${OBSERVE_MAX_LIMIT}).`);
        const task = workflowTasks.get(params.taskId);
        const scope = observerScope(ctx);
        if (!task || task.observationScope?.sessionId !== ctx.sessionManager.getSessionId() ||
          task.observationScope.workspace !== scope.workspace || task.observationScope.principal !== scope.principal)
          return textResult("Workflow unavailable in this local operator/session/workspace scope.");
        // Node labels come from the script and `error` from whatever it threw; both are redacted and stripped by the shared serializer.
        // A failed run's typed capability diagnostic rides beside its error, only when it has one (wb-q0on, EAT-R364).
        const diagnostic = task.capabilityError;
        const capability = diagnostic === undefined ? {} : { capabilityError: { category: diagnostic.category, message: diagnostic.message,
          ...(diagnostic.path !== undefined ? { path: diagnostic.path } : {}), ...(diagnostic.constraint !== undefined ? { constraint: diagnostic.constraint } : {}) } };
        // A hosted function's original Mechanical outcome rides as a member of its own beside the task's envelope (wb-9a1o, EAT-R242).
        const outcome = task.mechanicalOutcome;
        const mechanical = outcome === undefined ? {} : { mechanicalOutcome: outcome };
        const envelopes = [
          { taskId: task.id, status: task.status, identity: task.identityReceipt?.identity ?? null, inputDigest: task.inputDigest ?? null,
            workspaceSourceState: task.workspaceSourceState ?? "unknown", error: task.error ?? null, ...capability, ...mechanical },
          // A tight maxBytes cannot carry the digests, the error text or the outcome: say so instead of dropping them silently.
          { taskId: task.id, status: task.status, envelopeOmitted: ["identity", "inputDigest", "workspaceSourceState", "error", ...(diagnostic === undefined ? [] : ["capabilityError"]),
            ...(outcome === undefined ? [] : ["mechanicalOutcome"])] },
        ];
        // maxBytes bounds the WHOLE reply, so it is checked as requested, before the task envelope is subtracted from it (gate F2).
        if (params.maxBytes !== undefined && (!Number.isSafeInteger(params.maxBytes) || params.maxBytes < OBSERVE_MIN_MAX_BYTES || params.maxBytes > OBSERVE_MAX_MAX_BYTES))
          return textResult(`Invalid observe request: maxBytes must be a safe integer ${OBSERVE_MIN_MAX_BYTES}..${OBSERVE_MAX_MAX_BYTES}.`);
        const requested = params.maxBytes ?? OBSERVE_DEFAULT_MAX_BYTES;
        const request = { scope, invocationId: task.id, ...(params.cursor === undefined ? {} : { cursor: params.cursor }),
          ...(params.limit === undefined ? {} : { limit: params.limit }), ...(params.selectors === undefined ? {} : { selectors: params.selectors }) };
        try {
          let floor = 0;
          for (const envelope of envelopes) {
            // The builder's cap leaves room for the task-level envelope, so truncatedForBytes/droppedForBytes stay the only truncation path.
            const overhead = Buffer.byteLength(sanitizeWorkbenchJsonText(envelope), "utf8");
            floor = OBSERVE_MIN_MAX_BYTES + overhead;
            if (requested < floor) continue;
            const reply = observeInvocation(projection, { ...request, maxBytes: requested - overhead });
            const text = sanitizeWorkbenchJsonText({ ...envelope, ...reply });
            if (Buffer.byteLength(text, "utf8") <= requested) return textResult(text);
          }
          return textResult(`Invalid observe request: maxBytes ${requested} leaves under ${OBSERVE_MIN_MAX_BYTES} bytes for the reply after the task envelope (at least ${floor} needed).`);
        } catch (error) {
          if (error instanceof CapabilityError && error.category === "validation") return textResult(`Invalid observe request: ${sanitizeWorkbenchText(error.message, WORKBENCH_TEXT_LIMIT, "text")}`);
          throw error;
        }
      },
    }));
    pi.registerTool(createWorkflowReconcileTool({
      tasks: workflowTasks,
      recover: (taskId, toolCtx) => recoveredWorkflowTask(toolCtx, taskId),
      registryFor,
      grants,
      observerScope,
      localPrincipal,
      sessionIdOf: toolCtx => toolCtx.sessionManager.getSessionId(),
      now: () => new Date().toISOString(),
    }));
    // workflow_execute (wb-syh): the launch tool over the pure admission module in execute.ts. Grants, principal,
    // workspace and session come from host context on every call; a script definition's id is its saved source
    // path (designer.ts) and the shell re-checks the pinned digest against the bytes before either launcher runs.
    pi.registerTool(createWorkflowExecuteTool({
      grants,
      observerScope,
      localPrincipal,
      sessionIdOf: toolCtx => toolCtx.sessionManager.getSessionId(),
      mintInvocationId: workflowRunId,
      resolveSource: (definition, cwd) => inspectWorkflowSource({ scriptPath: definition.id }, cwd),
      launchEmbedded: launchEmbeddedWorkflow,
      launchDetached: launchDetachedWorkflow,
      ...(injected.functionHosting !== undefined ? { functions: hostedFunctionDeps(injected.functionHosting) } : {}),
      workflowsEnabled: isWorkflowsEnabled,
    }));
    // workflow_control (wb-cra): the explicit native control tool over the pure decision core (control.ts) and the
    // adapter legs. Grants, principal, workspace and session come from host context on every call; the target, the
    // action and the operator's confirmed flag are the only params. Forge keeps no retained operation connection in this
    // process (cancel needs the connection that issued the operation), so its leg is the typed unavailable refusal.
    const controlNow = (): string => new Date().toISOString();
    const controlExecutors: Readonly<Record<string, ControlExecutor>> = {
      "claude-agent-sdk": async (decision, request, signal): Promise<ControlExecutionSummary> => {
        const key = liveClaudeSessions.get(request.target.id);
        const live = key !== undefined ? liveClaudeQueries.get(key) : undefined;
        if (live === undefined) {
          throw Object.assign(new CapabilityError("unavailable", "No live Claude SDK query is retained in this process for the target session."), { code: "no-live-query" });
        }
        const execution = await executeClaudeControl(decision, {
          seam: live.seam,
          call: { invocationId: live.invocationId, index: live.call.index, ...(live.sessionId !== undefined ? { sessionId: live.sessionId } : {}) },
          now: controlNow, timeoutMs: 10_000, ...(signal !== undefined ? { signal } : {}),
        });
        claudeControlRetention.retain(execution);
        return { receipt: execution.receipt, status: execution.status };
      },
      furnace: async (decision, request, signal): Promise<ControlExecutionSummary> => {
        const { Furnace } = workbenchNative();
        const client = new Furnace({ binary: "furnace", cwd: request.scope.workspace, timeoutMs: 10_000 });
        const execution = await executeFurnaceControl(decision, {
          client, workspaceRoot: request.scope.workspace, now: controlNow, timeoutMs: 10_000, ...(signal !== undefined ? { signal } : {}),
        });
        return { receipt: execution.receipt, status: execution.status };
      },
      "local-detached": async (_decision, request): Promise<ControlExecutionSummary> => {
        const directory = join(getAgentDir(), "workbench-detached");
        const execution = await executeDetachedControl({
          request, deps: { projection }, connect: invocationId => workbenchNative().connectDetachedWorkflow(directory, invocationId), now: controlNow,
        });
        // The adapter decides from the same host-bound request; its own denial or refusal surfaces as the typed error it is.
        if (execution.status === "denied") {
          throw Object.assign(new CapabilityError(execution.decision.category, execution.decision.reason), { code: execution.decision.policy });
        }
        if (execution.status === "refused") {
          throw Object.assign(new CapabilityError(execution.refusal.category, `Detached control refused (${execution.refusal.category}).`), { code: "detached-refused" });
        }
        return { receipt: execution.receipt, status: execution.status };
      },
      forge: createRetainedForgeControlExecutor(controlNow),
    };
    pi.registerTool(createWorkflowControlTool({
      grants,
      observerScope,
      localPrincipal,
      sessionIdOf: toolCtx => toolCtx.sessionManager.getSessionId(),
      projection,
      tasks: workflowTasks,
      now: controlNow,
      executors: controlExecutors,
    }));
  }

  /**
   * Workflow runs as the fleet list wants them.
   *
   * Mapped here rather than handing `WorkflowTask` over the seam: the list is
   * deliberately ignorant of the workflow engine, and a run's counters live in
   * the progress log rather than on the record, so they are derived per call
   * the same way the card derives them.
   */
  function fleetWorkflows(): FleetWorkflow[] {
    // Cached counters only, no derivation: the fleet list calls this on a
    // 200ms tick and reads the roster several times per update, so walking a
    // run's progress log here would put O(log) work in the render loop.
    return [...workflowTasks.values()].map(task => ({
      id: task.id,
      name: task.meta?.name ?? task.workflowName ?? task.id,
      status: task.status,
      doneCount: task.doneCount,
      totalCount: task.agentCount,
      startedAt: task.startTime,
      ...(task.endTime !== undefined ? { completedAt: task.endTime } : {}),
      tokens: task.totalTokens,
    }));
  }

  /**
   * Run a task to completion against the real manager, settling the record
   * either way. Never rejects: a run that cannot start (bad `meta`, oversized
   * source, non-JSON `args`) is a failed workflow, and both callers here are
   * detached — a rejection would surface as an unhandled one.
   */
  async function runWorkflowTask(ctx: ExtensionContext, task: WorkflowTask): Promise<void> {
    try {
      const configured = sourceSettings(ctx);
      const settings = configured?.workflowAgentBackend === "claude"
        ? structuredClone(configured) : undefined;
      const nativeRows = new Map<number, WorkflowAgentEntry>();
      const nativeSnapshots = new Map<number, ClaudeNativeObservation>();
      const scope = observerScope(ctx);
      task.observationScope = { ...scope, sessionId: ctx.sessionManager.getSessionId() };
      const emitNumbers = new Map<string, number>();
      function emitObservation(source: NativeRef, presentation: Presentation, kind: string,
        evidenceRefs?: readonly string[], subjectBasis?: string): void {
        const refKey = JSON.stringify(source);
        const sequence = (emitNumbers.get(refKey) ?? 0) + 1;
        emitNumbers.set(refKey, sequence);
        projection.ingest({
          projectionEventId: `${task.id}:${kind}:${sequence}`,
          source, scope, sourceSequence: sequence, observedAt: new Date().toISOString(), kind,
          node: { presentation, definitionDigest: task.identityReceipt?.scriptDigest },
          trace: { invocationId: task.id },
          ...(subjectBasis ? { subjectBasis } : {}),
          ...(evidenceRefs?.length ? { evidenceRefs: evidenceRefs.slice(0, 32) } : {}),
        });
      }
      // Script labels and statuses are display text, so they take the one helper's label layout, which redacts every
      // reading of a gap before anything is stripped: a separator put in first splits the very credential it hides
      // (wb-zo9). The projection refuses an empty title, so text that sanitizes to nothing shows a fixed placeholder.
      const clamp = (value: string) => sanitizeWorkbenchText(value, 120, "label") || "unknown";
      // The Claude backend is the only native path of a run; the Pi backend
      // never touches the SDKs, so nothing native is loaded for it (wb-cax.10).
      const native = settings ? await loadWorkbenchNative() : undefined;
      const observer = native?.createClaudeObserver((call, snapshot) => {
        nativeSnapshots.set(call.index, snapshot);
        const row = nativeRows.get(call.index);
        const live = !snapshot.terminal;
        // An evidence reference is an identity, not display text: exact or withheld, never repaired (wb-72c, the F1 closure).
        const messageRef = claudeMessageEvidenceRef(snapshot.lastMessageId);
        // Native session id is supplied by the SDK, never derived from a Pi
        // workflow agent id. Before init the node is explicitly local-only.
        emitObservation({ provider: snapshot.sessionId ? "claude-agent-sdk" : "pi-workflow",
          type: snapshot.sessionId ? "session" : "agent-call", id: snapshot.sessionId ?? `${task.id}:${call.index}` },
          { title: clamp(call.label), type: "agent", statusText: snapshot.terminal ?? (live ? "observed-running" : "unknown"),
            statusTone: snapshot.terminal === "succeeded" ? "success" : snapshot.terminal === "failed" ? "failure"
              : snapshot.terminal ? "unknown" : "active" }, "claude.stream",
          messageRef ? [messageRef] : undefined,
          task.identityReceipt?.identity.subjectBasis);
        if (!row) return;
        const rowLive = row.state === "start" || row.state === "progress";
        const updated: WorkflowAgentEntry = {
          ...row, nativeObservation: snapshot,
          ...(snapshot.sessionId ? { sessionId: snapshot.sessionId } : {}),
          ...(rowLive ? {
            state: "progress", lastProgressAt: Date.now(), toolCalls: Math.max(row.toolCalls ?? 0, snapshot.tools.length),
            resultPreview: `Claude streaming · ${snapshot.assistantCharacters} characters · ${snapshot.tools.at(-1)?.name ?? "no tools"}`,
          } : {}),
        };
        nativeRows.set(call.index, updated);
        updateWorkflowProgressBatch(task, [updated]);
      }, createClaudeControlObserver({ invocationId: task.id, scope, projection, now: () => new Date().toISOString(), retention: claudeControlRetention }));
      let beforeDispatch: (() => void) | undefined;
      let replayDependencies: ClaudeReplayDependencies | undefined;
      if (settings) {
        const registry = registryFor(ctx.cwd);
        const descriptors = registry.discover({ grants: [
          "discover:forge.gate.status", "discover:hyperunix.find",
          "discover:furnace.run.inspect", "discover:reactivefiber.render.preview",
        ] });
        const input = invocationInput(ctx, task, settings, descriptors);
        task.identityReceipt = captureInvocationIdentity(input);
        task.inputDigest = identityDigest("workflow-input", task.args === undefined ? { supplied: false } : { supplied: true, value: task.args });
        replayDependencies = claudeReplayDependencies(ctx, task, settings, input);
        beforeDispatch = () => {
          // Re-read operator settings and measured candidate; pinned settings
          // alone would hide a mid-run grant revocation from verification.
          const current = loadSettings(ctx.cwd).workbench ?? { workflowAgentBackend: "pi" as const };
          const check = invocationInput(ctx, task, current, descriptors);
          verifyInvocationIdentity(task.identityReceipt!, check);
        };
      }
      if (settings && task.identityReceipt?.scriptSource !== task.script) {
        throw new Error("IDENTITY_CONFLICT: workflow script changed between read and pinned capture.");
      }
      const result = await runWorkflow({
        script: task.identityReceipt?.scriptSource ?? task.script,
        args: task.args,
        signal: task.abortController.signal,
        host: settings && native && observer
          ? native.createClaudeWorkflowHost({
              cwd: ctx.cwd,
              signal: task.abortController.signal,
              ...(settings.model ? { model: settings.model } : {}),
              ...(settings.permissionMode ? { permissionMode: settings.permissionMode } : {}),
              settingSources: settings.settingSources ?? [],
              tools: settings.tools ?? [],
              roles: settings.roles,
              capabilities: registryFor(ctx.cwd),
              grants: settings.capabilityGrants ?? [],
              invocationId: task.id,
              principal: { id: scope.principal, role: "local-operator" },
              beforeDispatch,
              replayDependencies,
              // wb-79k.1: the live projection a returned hyperunix.find value is observed into, under this run's scope and the host clock.
              observation: {
                refresh: snapshot => projection.refresh(snapshot), relate: statement => projection.relate(statement),
                scope, now: () => new Date().toISOString(),
              },
              onMessage: (message, call) => {
                if (message.type === "system" && message.subtype === "init") {
                  const live = liveClaudeQueries.get(liveClaudeKey(task.id, call));
                  if (live !== undefined) { live.sessionId = message.session_id; liveClaudeSessions.set(message.session_id, liveClaudeKey(task.id, call)); }
                }
                observer.onMessage(message, call);
              },
              onSettled: observer.onSettled,
              onQueryLive: (call, seam) => { liveClaudeQueries.set(liveClaudeKey(task.id, call), { invocationId: task.id, call, seam }); },
              onQueryDone: call => {
                const key = liveClaudeKey(task.id, call);
                const live = liveClaudeQueries.get(key);
                if (live?.sessionId !== undefined && liveClaudeSessions.get(live.sessionId) === key) liveClaudeSessions.delete(live.sessionId);
                liveClaudeQueries.delete(key);
              },
              // wb-79k.2 (W13/VC-2): a ReactiveFiber preview a node() call answers with reaches this run's live projection
              // through the observe-wiring, under host-owned context only. registryFor registers the native providers, so
              // every reading here came through the real registered CLI path; a refused reading leaves one workflow_log line.
              onNodeValue: nativeReactiveFiberNodeObserver({
                projection, scope, invocationId: task.id, now: () => new Date().toISOString(),
                ...(settings.reactivefiberWorkspaceRoot !== undefined ? { authorizedRfRoot: settings.reactivefiberWorkspaceRoot } : {}),
                log: message => updateWorkflowProgressBatch(task, [{ type: "workflow_log", message }]),
              }),
            })
          : createWorkflowHost({
              pi, ctx, manager, signal: task.abortController.signal,
              rootSessionId: ctx.sessionManager.getSessionId(), workflowId: task.id,
            }),
        onProgress: entries => {
          updateWorkflowProgressBatch(task, entries.map(entry => {
            if (entry.type === "workflow_node") {
              const source: NativeRef = entry.nativeId
                ? { provider: entry.capabilityId.split(".")[0], type: "operation", id: entry.nativeId }
                : { provider: "pi-workflow", type: "node-call", id: `${task.id}:${entry.callId}` };
              emitObservation(source, { title: clamp(entry.label), type: "sdk-operation",
                statusText: clamp(entry.domainStatus ?? (entry.state === "error" ? "error" : entry.state)),
                statusTone: entry.state === "error" ? "failure" : entry.state === "done" ? "unknown" : "active" },
                "native.node", entry.evidenceRefs, entry.sourceBasis);
              return entry;
            }
            if (entry.type !== "workflow_agent") return entry;
            const snapshot = nativeSnapshots.get(entry.index);
            const updated = snapshot ? { ...entry, nativeObservation: snapshot,
              ...(snapshot.sessionId ? { sessionId: snapshot.sessionId } : {}) } : entry;
            nativeRows.set(entry.index, updated);
            return updated;
          }));
        },
        onControl: control => { task.control = control; },
        journal: {
          ...(task.replay !== undefined ? { entries: task.replay } : {}),
          ...(task.journalPath !== undefined
            ? { append: journalAppender(task.journalPath) }
            : {}),
        },
      });
      completeWorkflowTask(task, result);
      if (task.identityReceipt) {
        try { beforeDispatch?.(); } catch (error) {
          failWorkflowTask(task, error instanceof Error ? `IDENTITY_CONFLICT: ${error.message}` : String(error));
        }
      }
    } catch (err) {
      failWorkflowTask(task, err instanceof Error ? err.message : String(err));
    }
  }

  /**
   * Hand a finished run back to the model through the SAME channel a background
   * agent uses — held briefly by `scheduleNudge`, delivered as a follow-up that
   * triggers a turn, rendered by the existing `subagent-notification` renderer.
   */
  function notifyWorkflowFinished(task: WorkflowTask) {
    widget.update();
    fleet.update();
    const result = workflowResultText(task);
    scheduleNudge(task.id, () => {
      pi.sendMessage<NotificationDetails>({
        customType: "subagent-notification",
        content: formatWorkflowNotification(task),
        display: true,
        details: {
          id: task.id,
          description: `Workflow ${task.workflowName ?? task.id}`,
          status: task.status === "completed" ? "completed" : task.status === "killed" ? "stopped" : "error",
          toolUses: task.totalToolCalls,
          // A workflow has agents, not turns; rendering "↻0" would be noise.
          turnCount: 0,
          totalTokens: task.totalTokens,
          durationMs: elapsedMs(task, Date.now()),
          error: task.error,
          resultPreview: result.length > 500 ? `${result.slice(0, 500)}…` : result,
        },
      }, { deliverAs: "followUp", triggerTurn: true });
    });
  }

  // Defined unconditionally, registered only when the feature is on — the same
  // shape the Agent tool uses. Keeping the definition out of the `if` means the
  // switch changes exactly one thing: whether pi is ever told about the tool.
  const workflowTool = defineTool({
    name: SUBAGENT_TOOL_NAMES.WORKFLOW,
    label: "SubagentWorkflow",
    description: renderToolDescriptionTemplate(fullWorkflowToolDescription),
    promptSnippet: "Run a deterministic script that orchestrates many subagents",
    promptGuidelines: [
      "Use SubagentWorkflow when the number of agents depends on something discovered at runtime, when work flows through stages, or when findings should be independently verified. Use Agent for one delegated task or a handful you can name up front.",
      "Prefer `pipeline` over `parallel` — a barrier costs wall-clock whenever the stages are unevenly sized.",
      "A workflow runs in the background and notifies you when it finishes — do not poll or sleep waiting for it.",
    ],
    parameters: Type.Object({
      script: Type.Optional(
        Type.String({
          maxLength: 524288,
          description: "Inline workflow source. Must begin with `export const meta = { name, description }`.",
        }),
      ),
      scriptPath: Type.Optional(
        Type.String({
          description:
            "Path to a workflow script file, absolute or relative to the project. Takes precedence over `script` — this is how you re-run an edited workflow.",
        }),
      ),
      name: Type.Optional(
        Type.String({
          description:
            "Name of a saved workflow — `<name>.js` in .pi/workflows/, .agents/workflows/ or the user's agent dir. Lowest precedence: `scriptPath` and `script` both win over it.",
        }),
      ),
      args: Type.Optional(
        Type.Any({
          description: "Exposed to the script as the global `args`, verbatim. Must be JSON-shaped.",
        }),
      ),
      resumeFromRunId: Type.Optional(
        Type.String({
          pattern: "^wf_[a-z0-9-]{6,}$",
          description:
            "Run id of an earlier workflow in this session. Its unchanged leading agent() calls return their recorded results instantly; the first changed or failed call, and everything after it, runs live. Same script and args means nothing re-runs.",
        }),
      ),
      // Accepted and ignored, as in Claude Code. Models reach for them because
      // every other tool has them, and a hard schema rejection would cost a
      // whole turn to re-emit a script that was already correct. The `meta`
      // block is the one place a workflow is named.
      title: Type.Optional(
        Type.String({ description: "Ignored — set the workflow title in the script's `meta` block." }),
      ),
      description: Type.Optional(
        Type.String({ description: "Ignored — set the workflow description in the script's `meta` block." }),
      ),
    }),

    renderCall(args, theme) {
      return new Text(
        `${theme.fg("toolTitle", "▸ ")}${theme.bold(theme.fg("toolTitle", "SubagentWorkflow"))}  ${theme.fg("muted", workflowCallName(args))}`,
        0,
        0,
      );
    },

    renderResult(result, _options, theme, renderContext) {
      const text = result.content[0]?.type === "text" ? result.content[0].text : "";
      const taskId = (result.details as { taskId?: string } | undefined)?.taskId;
      const task = taskId !== undefined ? workflowTasks.get(taskId) : undefined;
      // No task means the run predates this session (a reloaded transcript) or
      // the call never started one — show what `execute` said instead.
      if (renderContext.isError || !task) return new Text(text, 0, 0);
      return renderWorkflowCard(
        {
          progress: task.workflowProgress,
          task: {
            status: task.status,
            workflowName: task.workflowName,
            startTime: task.startTime,
            endTime: task.endTime,
            totalPausedMs: task.totalPausedMs,
            replayedCount: task.replayedCount,
            replayedNodeCount: task.replayedNodeCount,
            reconciledNodeCount: task.reconciledNodeCount,
          },
          meta: task.meta,
          agentCount: task.agentCount,
          totalTokens: task.totalTokens,
        },
        theme,
      );
    },

    execute: async (toolCallId, params, _signal, _onUpdate, ctx) => {
      // A run this process holds no record of is looked up in this session's own task directory only: a restart of the
      // same session and workspace finds it (wb-q0on, EAT-R357); another session or workspace never does.
      const resumeFrom = resolveResumeTarget(params.resumeFromRunId, workflowTasks, runId => recoverWorkflowRun(ctx, runId));
      if (resumeFrom !== undefined && !resumeFrom.ok) return textResult(resumeFrom.message);
      // EAT-R485: registered while the switch was on, this tool still reads it on every call, so a session that turned
      // it off since (standing down for another extension's workflow tool, or the settings toggle) launches nothing.
      if (!isWorkflowsEnabled()) return textResult(sanitizeWorkbenchText(WORKFLOWS_DISABLED_REASON, WORKBENCH_TEXT_LIMIT, "text"));

      // A resume with no source of its own re-runs what that run ran. The
      // common case is an edited script, but "run that again, cheaply" should
      // not require repeating a path the run already knows.
      const resolved = resolveWorkflowScript(
        params.script === undefined && params.scriptPath === undefined && params.name === undefined
          && resumeFrom !== undefined
          ? { scriptPath: resumeFrom.scriptPath }
          : params,
        ctx.cwd,
      );
      if (!resolved.ok) return textResult(resolved.message);

      // Parsed before anything is scheduled: a bad `meta` is an authoring error
      // the model can fix immediately, and reporting it as a background run
      // that failed a second later would just cost a turn.
      let meta: WorkflowMeta;
      let body: string;
      try {
        ({ meta, body } = extractMeta(resolved.script));
      } catch (err) {
        return textResult(err instanceof Error ? err.message : String(err));
      }
      // Compiled the way the worker will compile it, and never run (wb-9btr, EAT-R323): a script that cannot compile is
      // the same authoring error, refused here with its line and column instead of a background run that fails a turn later.
      // test/workflow-script-syntax-refusal.test.ts R323-W1 pins the refusal and R323-D1 its display form.
      const syntaxFault = workflowSyntaxFault(body);
      if (syntaxFault !== undefined) {
        return textResult(sanitizeWorkbenchText(
          `Workflow "${sanitizeWorkbenchText(meta.name, 200, "label")}" was not started: its script does not compile.\n${describeWorkflowSyntaxFault(syntaxFault)}\nFix the script and call SubagentWorkflow again.`,
          WORKBENCH_TEXT_LIMIT,
          "lines",
        ));
      }

      const runId = workflowRunId();
      // The source journal is admitted before anything of the new run exists (wb-q0on): classified from its raw bytes
      // first (EAT-R360), refused while a recovered run's dispatch is unsettled (EAT-R357), and every live operator
      // override spent and read back before anything runs (EAT-R359) — the runtime receives the entries as read
      // (unspent) and may re-run once, while any second resume finds the authorization already consumed, so a
      // prompt-injected repetition of one authorization is impossible. Each refusal is typed and dispatches nothing.
      let replay: WorkflowJournalEntry[] | undefined;
      if (resumeFrom !== undefined) {
        const admitted = admitResumeJournal(resumeFrom.journalPath, { runId: resumeFrom.runId, recovered: resumeFrom.recovered === true });
        if (!admitted.ok) return textResult(admitted.message);
        const spend = spendOverridesAtResume(resumeFrom.journalPath, admitted.entries, { byRunId: runId, at: new Date().toISOString() });
        if (!spend.ok) return textResult(spend.message);
        replay = admitted.entries;
      }

      // Every invocation lands on disk next to the agent transcripts, so
      // iterating is edit-the-file-then-rerun-with-scriptPath rather than
      // re-emitting the whole source. The journal sits beside it under the same
      // id, which is what makes a run id enough to resume from.
      let savedPath: string | undefined;
      let journalPath: string | undefined;
      try {
        const dir = sessionTaskDir(ctx.cwd, ctx.sessionManager.getSessionId());
        savedPath = join(dir, `${runId}.workflow.js`);
        writeFileSync(savedPath, resolved.script, "utf-8");
        journalPath = join(dir, `${runId}.workflow.jsonl`);
      } catch (err) {
        savedPath = undefined;
        journalPath = undefined;
        console.warn(`[pi-subagents] could not persist workflow script: ${err instanceof Error ? err.message : String(err)}`);
      }

      const task = createWorkflowTask({
        id: runId,
        script: resolved.script,
        scriptPath: resolved.scriptPath ?? savedPath,
        args: params.args,
        meta,
        toolCallId,
        ...(journalPath !== undefined ? { journalPath } : {}),
        ...(replay !== undefined && replay.length > 0 ? { replay, resumedFrom: resumeFrom!.runId } : {}),
      });
      workflowTasks.set(runId, task);
      // The run's own row has to appear now, not when it settles. Its agents
      // are owned by it, so their lifecycle callbacks no longer refresh these
      // surfaces — nothing else would register the widget for a run whose
      // first agent has not started yet.
      widget.update();
      fleet.update();

      // Background, like Claude Code: the id comes back now and the run keeps
      // going without the tool call.
      void runWorkflowTask(ctx, task).then(() => notifyWorkflowFinished(task));

      return {
        content: [{
          type: "text" as const,
          text:
            `Workflow "${meta.name}" started in the background.\n` +
            `Task ID: ${runId}\n` +
            (task.scriptPath ? `Script: ${task.scriptPath}\n` : "") +
            (task.resumedFrom !== undefined
              ? `${describeResumeJournal(task.resumedFrom, task.replay ?? [])}\n`
              : params.resumeFromRunId !== undefined
                ? `Nothing to replay from ${params.resumeFromRunId} — every agent runs live.\n`
                : "") +
            `\nYou will be notified when it finishes — do NOT poll or sleep waiting for it.\n` +
            `To iterate, edit the script file and call SubagentWorkflow again with scriptPath.`,
        }],
        details: { taskId: runId },
      };
    },
  });

  if (isWorkflowsEnabled()) pi.registerTool(workflowTool);

  /**
   * Act on {@link decideWorkflowCollision} — the half that needs the host.
   *
   * The policy (what counts as a conflict, what a pin changes, whether there is
   * anything left to withdraw) lives in `workflow/collisions.ts`; this is the
   * host-facing shell around it: read the registry, warn, and take our tool out
   * of the active set.
   *
   * ## Why this can only happen at session_start
   *
   * `getAllTools` throws during extension loading ("Action methods cannot be
   * called during extension loading"), and load order means a check at
   * registration time could not see an extension that has not loaded yet. So
   * the decision cannot gate `registerTool`; it has to undo it. `setActiveTools`
   * is what makes that real rather than cosmetic — pi rebuilds the system
   * prompt from the new set, and `session_start` runs before any turn, so the
   * model never sees a spec we withdrew. A later `_refreshToolRegistry` keeps
   * the active set it had and only adds names new to the registry, so ours does
   * not creep back.
   *
   * Best-effort and swallowed. A diagnostic that took the session down would be
   * worse than the collision it reports.
   */
  let collisionsChecked = false;
  function resolveWorkflowCollisions(ctx: ExtensionContext): void {
    if (collisionsChecked) return;
    collisionsChecked = true;

    const warn = (message: string) => {
      if (ctx.hasUI) ctx.ui.notify(message, "warning");
      else console.warn(`[pi-subagents] ${message}`);
    };

    try {
      if (!isWorkflowsEnabled()) return;

      const verdict = decideWorkflowCollision({
        tools: pi.getAllTools(),
        // Identifies our own registration: this extension does not know its
        // install path, and the description is the one field certainly ours.
        ownDescription: workflowTool.description,
        pinned: isWorkflowsPinned(),
      });
      if (verdict.kind === "none") return;
      if (verdict.kind === "report") {
        warn(verdict.message);
        return;
      }

      workflowsEnabled = false; // not setWorkflowsEnabled: this is not the user pinning it
      widget.update();
      fleet.update();
      warn(verdict.message);

      if (!verdict.withdraw) return;
      const active = pi.getActiveTools();
      if (active.includes(SUBAGENT_TOOL_NAMES.WORKFLOW)) {
        pi.setActiveTools(active.filter(name => name !== SUBAGENT_TOOL_NAMES.WORKFLOW));
      }
    } catch {
      // getAllTools/setActiveTools are unavailable in some hosts (print mode,
      // RPC). Not being able to check is not a reason to fail the session.
    }
  }

  /**
   * `--subagents-workflow-file=<path>` — run a script at startup, with no LLM
   * round-trip deciding whether to call the tool.
   *
   * Read here rather than at activation because that is the only place the real
   * value exists: the host activates extensions first and applies collected CLI
   * flags second, so `getFlag` during activation returns the registered default
   * and nothing else. `examples/extensions/ssh.ts` reads its flag from
   * session_start for exactly this reason.
   */
  let workflowFlagHandled = false;
  function runWorkflowFlag(ctx: ExtensionContext): void {
    if (workflowFlagHandled) return;
    const flag = pi.getFlag(WORKFLOW_FILE_FLAG);
    if (flag === undefined || flag === false) return;
    workflowFlagHandled = true;

    const report = (message: string, level: "info" | "warning") => {
      if (ctx.hasUI) ctx.ui.notify(message, level);
      else console.warn(`[pi-subagents] ${message}`);
    };

    // The flag is the same machinery by another door, so the master switch has
    // to close it too — silently ignoring a flag the user typed would be worse
    // than saying why nothing ran.
    if (!isWorkflowsEnabled()) {
      report(
        `--${WORKFLOW_FILE_FLAG} ignored: workflows are off. Turn them on in /agents → Settings → Workflows, ` +
          'or set `"workflowsEnabled": true` in .pi/subagents.json.',
        "warning",
      );
      return;
    }

    // A bare `--subagents-workflow-file` parses to boolean `true`. Say what was
    // missing rather than reading a file called "true".
    if (typeof flag !== "string" || flag.trim() === "") {
      report(`--${WORKFLOW_FILE_FLAG} needs a path: --${WORKFLOW_FILE_FLAG}=<path>`, "warning");
      return;
    }

    const path = isAbsolute(flag.trim()) ? flag.trim() : join(ctx.cwd, flag.trim());
    let script: string;
    try {
      script = readFileSync(path, "utf-8");
    } catch (err) {
      report(`Could not read ${path}: ${err instanceof Error ? err.message : String(err)}`, "warning");
      return;
    }

    let meta: WorkflowMeta | undefined;
    try {
      meta = extractMeta(script).meta;
    } catch (err) {
      report(err instanceof Error ? err.message : String(err), "warning");
      return;
    }

    const task = createWorkflowTask({ id: workflowRunId(), script, scriptPath: path, meta });
    workflowTasks.set(task.id, task);
    widget.update();
    fleet.update();
    report(`Running workflow ${meta.name}…`, "info");

    // Detached: session_start is awaited by the host, and a workflow can run for
    // minutes — blocking here would hold the whole session's startup.
    void runWorkflowTask(ctx, task).then(() => {
      // No tool call to attach a result card to, so the card becomes a session
      // entry (same layout), and the outcome is handed to the model as context
      // for its next turn rather than forcing one.
      pi.appendEntry<WorkflowEntryData>(WORKFLOW_ENTRY_TYPE, workflowEntryData(task));
      pi.sendMessage({
        customType: "workflow-result",
        content: formatWorkflowNotification(task),
        display: false,
      }, { deliverAs: "nextTurn" });
      widget.update();
      fleet.update();
    });
  }

  // ---- get_subagent_result tool ----

  registerToolReportingUsage(defineTool({
    name: SUBAGENT_TOOL_NAMES.GET_RESULT,
    label: "Get Agent Result",
    description:
      "Check status and retrieve a background agent's full result — its completion notification carries only a preview. Use the agent ID returned by Agent.",
    promptSnippet: "Check status and retrieve results from a background agent",
    parameters: Type.Object({
      agent_id: Type.String({
        description: "The agent ID to check. The agent's handle also works — its `name` if you gave it one, otherwise its type (`explore`, `explore-2`).",
      }),
      wait: Type.Optional(
        Type.Boolean({
          description: "If true, wait for the agent to complete before returning. Default: false.",
        }),
      ),
      verbose: Type.Optional(
        Type.Boolean({
          description: "If true, include the agent's full conversation (messages + tool calls). Default: false.",
        }),
      ),
    }),
    execute: async (_toolCallId, params, signal, _onUpdate, _ctx) => {
      const record = resolveAgentRef(params.agent_id);
      if (!record || !isTopLevelAgent(record)) {
        return errorResult(`Agent not found: "${params.agent_id}". It may have been cleaned up.`);
      }

      // Wait for completion if requested. Cancellation stops only this tool
      // call; the background agent keeps running and remains unconsumed so its
      // completion notification can still be delivered.
      // Queued agents have no promise yet (it's created when the queue starts
      // them), so poll until they leave the queue, then await like a running one.
      if (params.wait && (record.status === "running" || record.status === "queued")) {
        while (record.status === "queued") {
          await abortable(
            new Promise<void>((resolve) => setTimeout(resolve, QUEUE_WAIT_POLL_MS)),
            signal,
          );
        }
        if (record.promise) await abortable(record.promise, signal);
      }

      const displayName = getDisplayName(record.type);
      const duration = formatDuration(record.startedAt, record.completedAt);
      const tokens = formatLifetimeTokens(record);
      const contextPercent = getSessionContextPercent(record.session);
      const statsParts = [`Tool uses: ${record.toolUses}`];
      if (tokens) statsParts.push(tokens);
      if (showCost) {
        const costText = formatCost(getLifetimeCost(record.lifetimeUsage));
        if (costText) statsParts.push(`Cost: ${costText}`);
      }
      if (contextPercent !== null) statsParts.push(`Context: ${Math.round(contextPercent)}%`);
      if (record.compactionCount) statsParts.push(`Compactions: ${record.compactionCount}`);
      statsParts.push(`Duration: ${duration}`);

      let output =
        `Agent: ${record.id}\n` +
        `Type: ${displayName} | Status: ${record.status}${getStatusNote(record.status)} | ${statsParts.join(" | ")}\n` +
        `Description: ${record.description}\n\n`;

      if (record.status === "running") {
        output += "Agent is still running. Use wait: true or check back later.";
      } else if (record.status === "error") {
        output += `Error: ${record.error}${partialOutputSuffix(record)}`;
      } else {
        output += record.result?.trim() || "No output.";
      }

      // Mark result as consumed — suppresses the completion notification
      if (record.status !== "running" && record.status !== "queued") {
        record.resultConsumed = true;
        cancelNudge(params.agent_id);
      }

      // Verbose: include full conversation
      if (params.verbose && record.session) {
        const conversation = getAgentConversation(record.session);
        if (conversation) {
          output += `\n\n--- Agent Conversation ---\n${conversation}`;
        }
      }

      // A failed run is reported as one (EAT-R311), as the nested variant does.
      return record.status === "error" ? errorResult(output) : textResult(output);
    },
  }));

  // ---- steer_subagent tool ----

  registerToolReportingUsage(defineTool({
    name: SUBAGENT_TOOL_NAMES.STEER,
    label: "Steer Agent",
    description:
      "Send a steering message to a running agent. The message will interrupt the agent after its current tool execution " +
      "and be injected into its conversation, allowing you to redirect its work mid-run. Only works on running agents.",
    promptSnippet: "Send a steering message to redirect a running background agent",
    parameters: Type.Object({
      agent_id: Type.String({
        description: "The agent ID to steer (must be currently running). The agent's handle also works — its `name` if you gave it one, otherwise its type (`explore`, `explore-2`).",
      }),
      message: Type.String({
        description: "The steering message to send. This will appear as a user message in the agent's conversation.",
      }),
    }),
    execute: async (_toolCallId, params, _signal, _onUpdate, _ctx) => {
      const record = resolveAgentRef(params.agent_id);
      if (!record || !isTopLevelAgent(record)) {
        return errorResult(`Agent not found: "${params.agent_id}". It may have been cleaned up.`);
      }
      if (record.status !== "running") {
        return errorResult(`Agent "${params.agent_id}" is not running (status: ${record.status}). Cannot steer a non-running agent.`);
      }
      if (!record.session) {
        // Session not ready yet — queue the steer for delivery once initialized
        if (!record.pendingSteers) record.pendingSteers = [];
        record.pendingSteers.push(params.message);
        pi.events.emit("subagents:steered", { id: record.id, message: params.message });
        return textResult(`Steering message queued for agent ${record.id}. It will be delivered once the session initializes.`);
      }

      try {
        await steerAgent(record.session, params.message);
        pi.events.emit("subagents:steered", { id: record.id, message: params.message });
        const tokens = formatLifetimeTokens(record);
        const contextPercent = getSessionContextPercent(record.session);
        const stateParts: string[] = [];
        if (tokens) stateParts.push(tokens);
        if (showCost) {
          const costText = formatCost(getLifetimeCost(record.lifetimeUsage));
          if (costText) stateParts.push(costText);
        }
        stateParts.push(`${record.toolUses} tool ${record.toolUses === 1 ? "use" : "uses"}`);
        if (contextPercent !== null) stateParts.push(`context ${Math.round(contextPercent)}% full`);
        if (record.compactionCount) stateParts.push(`${record.compactionCount} compaction${record.compactionCount === 1 ? "" : "s"}`);
        return textResult(
          `Steering message sent to agent ${record.id}. The agent will process it after its current tool execution.\n` +
          `Current state: ${stateParts.join(" · ")}`,
        );
      } catch (err) {
        return errorResult(`Failed to steer agent: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  }));

  // ---- /agents interactive menu ----

  // Directory resolution and the frontmatter edits live in agent-file-toggle.ts
  // so they are reachable from tests — this command handler is only registered
  // through `registerCommand`, which every test mocks.

  function getModelLabel(type: string, registry?: ModelRegistry): string {
    const cfg = getAgentConfig(type);
    if (!cfg?.model) return "inherit"; // no model configured → really inherits parent
    const label = getModelLabelFromConfig(cfg.model);
    if (!registry) return label;
    const resolved = resolveModel(cfg.model, registry);
    // Configured but unresolvable: the runtime silently falls back to the parent
    // model, so flag it (and the fallback) rather than hiding the config.
    if (typeof resolved === "string") return `${label} (unavailable, fallback: inherit)`;
    // Surface what it actually resolved to when that differs from the config —
    // e.g. a provider fallback or a looser version pin. Cosmetic separator/date
    // differences are normalized away so an effectively-identical match stays quiet.
    const resolvedFull = `${resolved.provider}/${resolved.id}`;
    const norm = (s: string) => s.toLowerCase().replace(/\./g, "-").replace(/-\d{8}$/, "");
    if (norm(cfg.model) === norm(resolvedFull)) return label;
    return `${label} (→ ${resolvedFull.replace(/-\d{8}$/, "")})`;
  }

  async function showAgentsMenu(ctx: ExtensionCommandContext) {
    reloadCustomAgents();
    const allNames = getAllTypes();

    // Build select options
    const options: string[] = [];

    // Running agents entry (only if there are active agents)
    const agents = manager.listAgents().filter(isTopLevelAgent);
    if (agents.length > 0) {
      const running = agents.filter(a => a.status === "running" || a.status === "queued").length;
      const done = agents.filter(a => a.status === "completed" || a.status === "steered").length;
      options.push(`Running agents (${agents.length}) — ${running} running, ${done} done`);
    }

    // Agent types list
    if (allNames.length > 0) {
      options.push(`Agent types (${allNames.length})`);
    }

    // Scheduled jobs entry (always present when scheduler is active)
    if (scheduler.isActive()) {
      const jobCount = scheduler.list().length;
      options.push(`Scheduled jobs (${jobCount})`);
    }

    // Workflow runs, on the same terms as scheduled jobs: shown only when the
    // feature is on, so the menu never advertises something switched off.
    if (isWorkflowsEnabled()) {
      options.push(`Workflows (${workflowTasks.size})`);
    }

    // Actions
    options.push("Create new agent");
    options.push("Settings");

    const noAgentsMsg = allNames.length === 0 && agents.length === 0
      ? "No agents found. Create specialized subagents that can be delegated to.\n\n" +
        "Each subagent has its own context window, custom system prompt, and specific tools.\n\n" +
        "Try creating: Code Reviewer, Security Auditor, Test Writer, or Documentation Writer.\n\n"
      : "";

    if (noAgentsMsg) {
      ctx.ui.notify(noAgentsMsg, "info");
    }

    const choice = await ctx.ui.select("Agents", options);
    if (!choice) return;

    if (choice.startsWith("Running agents (")) {
      await showRunningAgents(ctx);
      await showAgentsMenu(ctx);
    } else if (choice.startsWith("Agent types (")) {
      await showAllAgentsList(ctx);
      await showAgentsMenu(ctx);
    } else if (choice.startsWith("Scheduled jobs (")) {
      await showSchedulesMenu(ctx, scheduler);
      await showAgentsMenu(ctx);
    } else if (choice.startsWith("Workflows (")) {
      await showWorkflowsMenu(ctx, workflowMenuDeps);
      await showAgentsMenu(ctx);
    } else if (choice === "Create new agent") {
      await showCreateWizard(ctx);
    } else if (choice === "Settings") {
      await showSettings(ctx);
      await showAgentsMenu(ctx);
    }
  }

  async function showAllAgentsList(ctx: ExtensionCommandContext) {
    const allNames = getAllTypes();
    if (allNames.length === 0) {
      ctx.ui.notify("No agents.", "info");
      return;
    }

    // Source indicators: defaults unmarked, custom agents get • (project) or ◦ (global)
    // Disabled agents get ✕ prefix
    const sourceIndicator = (cfg: AgentConfig | undefined) => {
      const disabled = cfg?.enabled === false;
      if (cfg?.source === "project") return disabled ? "✕• " : "•  ";
      if (cfg?.source === "global") return disabled ? "✕◦ " : "◦  ";
      if (disabled) return "✕  ";
      return "   ";
    };

    // One row per agent (name in the left column, model on the right); the
    // full description renders below the highlighted row via SettingsList,
    // exactly like the Settings menu — so long descriptions never wrap the list.
    const items: SettingItem[] = allNames.map(name => {
      const cfg = getAgentConfig(name);
      const disabled = cfg?.enabled === false;
      const model = getModelLabel(name, ctx.modelRegistry);
      return {
        id: name,
        label: `${sourceIndicator(cfg)}${name}`,
        currentValue: model,
        description: disabled ? "(disabled)" : (cfg?.description ?? name),
        // Single-value list so Enter "activates" the row (fires onChange with the
        // agent's id) without offering anything to actually cycle.
        values: [model],
      };
    });

    const hasCustom = allNames.some(n => { const c = getAgentConfig(n); return c && !c.isDefault && c.enabled !== false; });
    const hasDisabled = allNames.some(n => getAgentConfig(n)?.enabled === false);
    const legendParts: string[] = [];
    if (hasCustom) legendParts.push("• = project  ◦ = global");
    if (hasDisabled) legendParts.push("✕ = disabled");

    const selected = await ctx.ui.custom<string | undefined>((_tui, _theme, _kb, done) => {
      const slTheme = getSettingsListTheme();
      const list = new SettingsList(
        items,
        Math.min(items.length, 12),
        slTheme,
        id => done(id), // Enter/Space on a row → return that agent's name
        () => done(undefined), // Esc → cancel
      );
      const container = new Container();
      container.addChild(new Text("Agent types", 0, 0));
      if (legendParts.length) container.addChild(new Text(slTheme.hint(legendParts.join("  ")), 0, 0));
      container.addChild(new Spacer(1));
      container.addChild(list);
      return {
        render: (w: number) => container.render(w),
        invalidate: () => container.invalidate(),
        handleInput: (data: string) => list.handleInput?.(data),
      };
    });

    if (selected && getAgentConfig(selected)) {
      await showAgentDetail(ctx, selected);
      await showAllAgentsList(ctx);
    }
  }

  async function showRunningAgents(ctx: ExtensionCommandContext) {
    const agents = manager.listAgents().filter(isTopLevelAgent);
    if (agents.length === 0) {
      ctx.ui.notify("No agents.", "info");
      return;
    }

    // Numbered + item-paired. Two same-type agents spawned together with the
    // same description render identically here, and resolving the choice by
    // string match would open whichever came first.
    const record = await selectItem(ctx.ui, "Running agents", agents, a => {
      const dn = getDisplayName(a.type);
      const dur = formatDuration(a.startedAt, a.completedAt);
      return `${dn} (${a.description}) · ${a.toolUses} tools · ${a.status} · ${dur}`;
    });
    if (!record) return;

    await viewAgentConversation(ctx, record);
    // Back-navigation: re-show the list
    await showRunningAgents(ctx);
  }

  async function viewAgentConversation(ctx: ExtensionCommandContext, record: AgentRecord) {
    if (!record.session) {
      ctx.ui.notify(`Agent is ${record.status === "queued" ? "queued" : "expired"} — no session available.`, "info");
      return;
    }

    const { ConversationViewer, VIEWPORT_HEIGHT_PCT } = await import("./ui/conversation-viewer.js");
    const session = record.session;
    const activity = agentActivity.get(record.id);

    await ctx.ui.custom<undefined>(
      (tui, theme, keybindings, done) => {
        return new ConversationViewer(tui, session, record, activity, theme, done, () => {
          if (manager.abort(record.id)) {
            ctx.ui.notify(`Stopped "${record.description}".`, "info");
          }
        }, keybindings, (message: string) => manager.steer(record.id, message), showCost, getViewerMarkdown, (mode) => chooseViewerMarkdown(mode, ctx));
      },
      {
        overlay: true,
        overlayOptions: { anchor: "center", width: "90%", maxHeight: `${VIEWPORT_HEIGHT_PCT}%` },
      },
    );
  }

  async function showAgentDetail(ctx: ExtensionCommandContext, name: string) {
    const cfg = getAgentConfig(name);
    if (!cfg) {
      ctx.ui.notify(`Agent config not found for "${name}".`, "warning");
      return;
    }

    const file = locateAgentFile(name, cfg.sourcePath);
    const isDefault = cfg.isDefault === true;
    const disabled = cfg.enabled === false;

    let menuOptions: string[];
    if (disabled && file) {
      // Disabled agent with a file — offer Enable
      menuOptions = isDefault
        ? ["Enable", "Edit", "Reset to default", "Delete", "Back"]
        : ["Enable", "Edit", "Delete", "Back"];
    } else if (isDefault && !file) {
      // Default agent with no .md override
      menuOptions = ["Eject (export as .md)", "Disable", "Back"];
    } else if (isDefault && file) {
      // Default agent with .md override (ejected)
      menuOptions = ["Edit", "Disable", "Reset to default", "Delete", "Back"];
    } else {
      // User-defined agent
      menuOptions = ["Edit", "Disable", "Delete", "Back"];
    }

    const choice = await ctx.ui.select(name, menuOptions);
    if (!choice || choice === "Back") return;

    if (choice === "Edit" && file) {
      const content = readFileSync(file.path, "utf-8");
      const edited = await ctx.ui.editor(`Edit ${name}`, content);
      if (edited !== undefined && edited !== content) {
        const { writeFileSync } = await import("node:fs");
        writeFileSync(file.path, edited, "utf-8");
        reloadCustomAgents();
        ctx.ui.notify(`Updated ${file.path}`, "info");
      }
    } else if (choice === "Delete") {
      if (file) {
        const confirmed = await ctx.ui.confirm("Delete agent", `Delete ${name} from ${file.location} (${file.path})?`);
        if (confirmed) {
          unlinkSync(file.path);
          reloadCustomAgents();
          ctx.ui.notify(`Deleted ${file.path}`, "info");
        }
      }
    } else if (choice === "Reset to default" && file) {
      const confirmed = await ctx.ui.confirm("Reset to default", `Delete override ${file.path} and restore embedded default?`);
      if (confirmed) {
        unlinkSync(file.path);
        reloadCustomAgents();
        ctx.ui.notify(`Restored default ${name}`, "info");
      }
    } else if (choice.startsWith("Eject")) {
      await ejectAgent(ctx, name, cfg);
    } else if (choice === "Disable") {
      await disableAgent(ctx, name);
    } else if (choice === "Enable") {
      await enableAgent(ctx, name);
    }
  }

  /** Eject a default agent: write its embedded config as a .md file. */
  async function ejectAgent(ctx: ExtensionCommandContext, name: string, cfg: AgentConfig) {
    const location = await ctx.ui.select("Choose location", [
      "Project (.pi/agents/)",
      `Personal (${personalAgentsDir()})`,
    ]);
    if (!location) return;

    const targetDir = location.startsWith("Project") ? projectAgentsDir() : personalAgentsDir();
    mkdirSync(targetDir, { recursive: true });

    const targetPath = join(targetDir, `${name}.md`);
    if (existsSync(targetPath)) {
      const overwrite = await ctx.ui.confirm("Overwrite", `${targetPath} already exists. Overwrite?`);
      if (!overwrite) return;
    }

    const content = serializeAgentFile(cfg);

    const { writeFileSync } = await import("node:fs");
    writeFileSync(targetPath, content, "utf-8");
    reloadCustomAgents();
    ctx.ui.notify(`Ejected ${name} to ${targetPath}`, "info");
  }

  /** Disable an agent: set enabled: false in its .md file, or create a stub for built-in defaults. */
  async function disableAgent(ctx: ExtensionCommandContext, name: string) {
    const file = locateAgentFile(name, getAgentConfig(name)?.sourcePath);
    if (file) {
      // Existing file — set enabled: false in frontmatter (idempotent)
      const content = readFileSync(file.path, "utf-8");
      const { content: updated, outcome } = disableInContent(content);
      if (outcome === "already-disabled") {
        ctx.ui.notify(`${name} is already disabled.`, "info");
        return;
      }
      if (outcome === "no-frontmatter") {
        // Nothing to edit — say so rather than rewriting the file unchanged and
        // reporting success for a change that never happened.
        ctx.ui.notify(`Cannot disable ${name}: ${file.path} has no frontmatter block.`, "error");
        return;
      }
      const { writeFileSync } = await import("node:fs");
      writeFileSync(file.path, updated, "utf-8");
      reloadCustomAgents();
      ctx.ui.notify(`Disabled ${name} (${file.path})`, "info");
      return;
    }

    // No file (built-in default) — create a stub
    const location = await ctx.ui.select("Choose location", [
      "Project (.pi/agents/)",
      `Personal (${personalAgentsDir()})`,
    ]);
    if (!location) return;

    const targetDir = location.startsWith("Project") ? projectAgentsDir() : personalAgentsDir();
    mkdirSync(targetDir, { recursive: true });

    const targetPath = join(targetDir, `${name}.md`);
    const { writeFileSync } = await import("node:fs");
    writeFileSync(targetPath, "---\nenabled: false\n---\n", "utf-8");
    reloadCustomAgents();
    ctx.ui.notify(`Disabled ${name} (${targetPath})`, "info");
  }

  /** Enable a disabled agent by removing enabled: false from its frontmatter. */
  async function enableAgent(ctx: ExtensionCommandContext, name: string) {
    const file = locateAgentFile(name, getAgentConfig(name)?.sourcePath);
    if (!file) return;

    const content = readFileSync(file.path, "utf-8");
    const { content: updated, changed } = enableInContent(content);
    if (!changed && !isEmptyStub(updated)) {
      // The file carries no `enabled: false` to remove, so it was never disabled
      // by us — reporting success here would hide a no-op.
      ctx.ui.notify(`${name} is not disabled in ${file.path}.`, "info");
      return;
    }
    const { writeFileSync } = await import("node:fs");

    // If the file was just a stub ("---\n---\n"), delete it to restore the built-in default
    if (isEmptyStub(updated)) {
      unlinkSync(file.path);
      reloadCustomAgents();
      ctx.ui.notify(`Enabled ${name} (removed ${file.path})`, "info");
    } else {
      writeFileSync(file.path, updated, "utf-8");
      reloadCustomAgents();
      ctx.ui.notify(`Enabled ${name} (${file.path})`, "info");
    }
  }

  async function showCreateWizard(ctx: ExtensionCommandContext) {
    const location = await ctx.ui.select("Choose location", [
      "Project (.pi/agents/)",
      `Personal (${personalAgentsDir()})`,
    ]);
    if (!location) return;

    const targetDir = location.startsWith("Project") ? projectAgentsDir() : personalAgentsDir();

    const method = await ctx.ui.select("Creation method", [
      "Generate with Claude (recommended)",
      "Manual configuration",
    ]);
    if (!method) return;

    if (method.startsWith("Generate")) {
      await showGenerateWizard(ctx, targetDir);
    } else {
      await showManualWizard(ctx, targetDir);
    }
  }

  async function showGenerateWizard(ctx: ExtensionCommandContext, targetDir: string) {
    const description = await ctx.ui.input("Describe what this agent should do");
    if (!description) return;

    const name = await ctx.ui.input("Agent name (filename, no spaces)");
    if (!name) return;

    mkdirSync(targetDir, { recursive: true });

    const targetPath = join(targetDir, `${name}.md`);
    if (existsSync(targetPath)) {
      const overwrite = await ctx.ui.confirm("Overwrite", `${targetPath} already exists. Overwrite?`);
      if (!overwrite) return;
    }

    ctx.ui.notify("Generating agent definition...", "info");

    const generatePrompt = `Create a custom pi sub-agent definition file based on this description: "${description}"

Write a markdown file to: ${targetPath}

The file format is a markdown file with YAML frontmatter and a system prompt body:

\`\`\`markdown
---
description: <one-line description shown in UI>
color: <optional agent name badge color: red, blue, green, yellow, purple, orange, pink, cyan, an Agency Agents alias, or quoted "#RRGGBB">
tools: <comma-separated built-in tools: read, bash, edit, write, grep, find, ls. Use "none" for no tools. Omit for all tools>
model: <optional model as "provider/modelId", e.g. "anthropic/claude-haiku-4-5". Omit to inherit parent model>
thinking: <optional thinking level: ${THINKING_LEVELS.join(", ")}. Omit to inherit>
max_turns: <optional max agentic turns. 0 or omit for unlimited (default)>
prompt_mode: <"replace" (body IS the full system prompt) or "append" (body is appended to default prompt). Default: replace>
extensions: <true (inherit all MCP/extension tools), false (none), or comma-separated names. Default: true>
skills: <true (inherit all), false (none), or comma-separated skill names to preload into prompt. Default: true>
disallowed_tools: <comma-separated tool names to block, even if otherwise available. Omit for none>
inherit_context: <true to fork parent conversation into agent so it sees chat history. Default: false>
run_in_background: <pin this agent to background (true) or foreground (false). Omit to follow the backgroundByDefault setting, which is background>
output_transcript: <false to write no transcript file or path for this agent. Independent of persist_session. Default: true>
isolated: <true for no extension/MCP tools, only built-in tools. Default: false>
memory: <"user" (global), "project" (per-project), or "local" (gitignored per-project) for persistent memory. Omit for none>${
      // Offering the field on a project that turned worktrees off would bake a
      // request that is refused at spawn time into a file that outlives the
      // session — the #231 pathology (models fill the fields they are shown)
      // one layer up. Built per invocation, so this read is live.
      isWorktreeIsolationEnabled()
        ? `\nisolation: <"worktree" to run in isolated git worktree; "off" to refuse one even when the caller asks. Omit for normal>`
        : ""
    }
---

<system prompt body — instructions for the agent>
\`\`\`

Guidelines for choosing settings:
- For read-only tasks (review, analysis): tools: read, bash, grep, find, ls
- For code modification tasks: include edit, write
- Use prompt_mode: append if the agent should keep the default system prompt and add specialization on top
- Use prompt_mode: replace for fully custom agents with their own personality/instructions
- Set inherit_context: true if the agent needs to know what was discussed in the parent conversation
- Set isolated: true if the agent should NOT have access to MCP servers or other extensions
- Set output_transcript: false to skip writing this agent's transcript; this alone doesn't keep the run off disk (persist_session, isolation: worktree commits, and memory still write) — set those too if that's the goal
- Only include frontmatter fields that differ from defaults — omit fields where the default is fine

Write the file using the write tool. Only write the file, nothing else.`;

    const { record } = await manager.spawnAndWait(pi, ctx, "general-purpose", generatePrompt, {
      description: `Generate ${name} agent`,
      maxTurns: 5,
      // Exempt from maxConcurrentForeground. This runs from a modal wizard, not
      // a tool call: it passes no signal, and Esc in `ctx.ui` never reaches the
      // manager — so a user waiting behind a full pool would have no way to
      // cancel at all. It is also one human action that cannot fan out, which
      // is what the limit exists to bound. It still counts once started.
      bypassQueue: true,
    });

    if (record.status === "error") {
      ctx.ui.notify(`Generation failed: ${record.error}`, "warning");
      return;
    }

    reloadCustomAgents();

    if (existsSync(targetPath)) {
      ctx.ui.notify(`Created ${targetPath}`, "info");
    } else {
      ctx.ui.notify("Agent generation completed but file was not created. Check the agent output.", "warning");
    }
  }

  async function showManualWizard(ctx: ExtensionCommandContext, targetDir: string) {
    // 1. Name
    const name = await ctx.ui.input("Agent name (filename, no spaces)");
    if (!name) return;

    // 2. Description
    const description = await ctx.ui.input("Description (one line)");
    if (!description) return;

    // 3. Tools
    const toolChoice = await ctx.ui.select("Tools", ["all", "none", "read-only (read, bash, grep, find, ls)", "custom..."]);
    if (!toolChoice) return;

    let tools: string;
    if (toolChoice === "all") {
      tools = BUILTIN_TOOL_NAMES.join(", ");
    } else if (toolChoice === "none") {
      tools = "none";
    } else if (toolChoice.startsWith("read-only")) {
      tools = "read, bash, grep, find, ls";
    } else {
      const customTools = await ctx.ui.input("Tools (comma-separated)", BUILTIN_TOOL_NAMES.join(", "));
      if (!customTools) return;
      tools = customTools;
    }

    // 4. Model
    const modelChoice = await ctx.ui.select("Model", [
      "inherit (parent model)",
      "haiku",
      "sonnet",
      "opus",
      "custom...",
    ]);
    if (!modelChoice) return;

    let model: string | undefined;
    if (modelChoice === "haiku") model = "anthropic/claude-haiku-4-5";
    else if (modelChoice === "sonnet") model = "anthropic/claude-sonnet-4-6";
    else if (modelChoice === "opus") model = "anthropic/claude-opus-4-6";
    else if (modelChoice === "custom...") {
      model = (await ctx.ui.input("Model (provider/modelId)")) || undefined;
    }

    // 5. Thinking
    // "inherit" is a UI-only pseudo-choice (omit the field); the rest mirror pi.
    const thinkingChoice = await ctx.ui.select("Thinking level", ["inherit", ...THINKING_LEVELS]);
    if (!thinkingChoice) return;

    // 6. System prompt
    const systemPrompt = await ctx.ui.editor("System prompt", "");
    if (systemPrompt === undefined) return;

    const content = buildNewAgentFile({
      description,
      tools,
      model,
      thinking: thinkingChoice === "inherit" ? undefined : thinkingChoice,
      systemPrompt,
    });

    mkdirSync(targetDir, { recursive: true });
    const targetPath = join(targetDir, `${name}.md`);

    if (existsSync(targetPath)) {
      const overwrite = await ctx.ui.confirm("Overwrite", `${targetPath} already exists. Overwrite?`);
      if (!overwrite) return;
    }

    const { writeFileSync } = await import("node:fs");
    writeFileSync(targetPath, content, "utf-8");
    reloadCustomAgents();
    ctx.ui.notify(`Created ${targetPath}`, "info");
  }

  /**
   * Every settings mutation writes this WHOLE object back to disk, so a field
   * missing here is erased from the user's subagents.json the next time they
   * toggle something unrelated. `SubagentsSettings` has every field optional,
   * so a `: SubagentsSettings` return annotation would let a newly-added setting
   * be forgotten here and still type-check. `satisfies` instead: it still checks
   * each value's type and rejects a mistyped key, but leaves the return type
   * inferred so `_NoMissingSettingsKeys` below can check completeness.
   */
  function snapshotSettings() {
    return {
      maxConcurrent: manager.getMaxConcurrent(),
      // 0 = unlimited, and the default — see SubagentsSettings.
      maxConcurrentForeground: manager.getMaxConcurrentForeground(),
      // 0 = unlimited — per SubagentsSettings.defaultMaxTurns docstring and
      // normalizeMaxTurns() in agent-runner.ts (which maps 0 → undefined).
      defaultMaxTurns: getDefaultMaxTurns() ?? 0,
      graceTurns: getGraceTurns(),
      defaultJoinMode: getDefaultJoinMode(),
      backgroundByDefault: getBackgroundByDefault(),
      schedulingEnabled: isSchedulingEnabled(),
      scopeModels: isScopeModelsEnabled(),
      strictAgentFiles,
      disableDefaultAgents: isDefaultsDisabled(),
      toolDescriptionMode: getToolDescriptionMode(),
      fleetView: isFleetViewEnabled(),
      agentMentions: getAgentMentionMode(),
      rememberAgents: getRememberAgents(),
      widgetMode: getWidgetMode(),
      outputTranscript: getOutputTranscriptDefault(),
      worktreeIsolation: isWorktreeIsolationEnabled(),
      // The user's answer, not the effective one. A stand-down for another
      // extension's workflow tool is scoped to the session it was detected in;
      // writing it here would let an unrelated settings change three menus away
      // freeze it into the file as an explicit `false`, which then survives
      // uninstalling the extension it was deferring to. undefined is dropped by
      // JSON.stringify, so unset stays unset — same reasoning as
      // `fallbackSubagent` below.
      workflowsEnabled: isWorkflowsPinned() ? isWorkflowsEnabled() : undefined,
      workbench: workbenchSettings,
      maxSubagentDepth: getMaxSubagentDepth(),
      // Deliberately NOT `?? "general-purpose"`: every settings change writes the
      // whole snapshot, and materializing the implicit default would turn it into
      // explicit configuration — which then fails loudly if general-purpose later
      // goes away. undefined is dropped by JSON.stringify.
      fallbackSubagent: getFallbackSubagent(),
      reportUsage: isReportUsageEnabled(),
      showCost: isShowCostEnabled(),
      showModel: isShowModelEnabled(),
      viewerMarkdown: getViewerMarkdown(),
    } satisfies SubagentsSettings;
  }

  // Compile-time completeness guard for snapshotSettings(). If a field is added
  // to SubagentsSettings and not mirrored above, this Exclude is non-empty and
  // fails to satisfy `never` — turning a silent settings-erasure bug into a
  // typecheck error. `npm run typecheck` runs in CI.
  type _NoMissingSettingsKeys =
    Exclude<keyof SubagentsSettings, keyof ReturnType<typeof snapshotSettings>> extends never
      ? true
      : ["snapshotSettings() is missing a SubagentsSettings key"];
  const _settingsSnapshotIsComplete: _NoMissingSettingsKeys = true;
  void _settingsSnapshotIsComplete;

  const NUMERIC_IDS = new Set([
    "maxConcurrent", "maxConcurrentForeground", "defaultMaxTurns", "graceTurns", "maxSubagentDepth",
  ]);

  async function showSettings(ctx: ExtensionCommandContext) {
    function buildItems(): SettingItem[] {
      const mc = manager.getMaxConcurrent();
      const mcf = manager.getMaxConcurrentForeground();
      const dmt = getDefaultMaxTurns() ?? 0;
      const gt = getGraceTurns();
      const msd = getMaxSubagentDepth();
      // Label what unset actually does — it targets general-purpose even when
      // that is unregistered (the permissive hardcoded tier), so showing "none"
      // there would advertise strict dispatch for the most permissive state.
      // `values` still offers only resolvable targets, so the user cannot
      // persist a fallback that would hard-error on every dispatch.
      const fallbackValue = getFallbackSubagent() ?? "general-purpose";
      const fallbackValues = [...new Set([...getAvailableTypes(), NO_FALLBACK])];

      return [
        {
          id: "maxConcurrent",
          label: "Max concurrency",
          description: "Max concurrent background agents (Enter to type)",
          currentValue: String(mc),
          values: [String(mc)],
        },
        {
          id: "maxConcurrentForeground",
          label: "Max foreground concurrency",
          description: "Max concurrent foreground (blocking) agents (0 = unlimited, Enter to type)",
          currentValue: String(mcf),
          values: [String(mcf)],
        },
        {
          id: "defaultMaxTurns",
          label: "Default max turns",
          description: "Default max turns before wrap-up (0 = unlimited, Enter to type)",
          currentValue: String(dmt),
          values: [String(dmt)],
        },
        {
          id: "graceTurns",
          label: "Grace turns",
          description: "Grace turns after wrap-up steer (Enter to type)",
          currentValue: String(gt),
          values: [String(gt)],
        },
        {
          id: "maxSubagentDepth",
          label: "Nested depth",
          description: "Hard cap on nested delegation — main is 0, its subagents 1 (0/1 = nesting off, Enter to type)",
          currentValue: String(msd),
          values: [String(msd)],
        },
        {
          id: "joinMode",
          label: "Join mode",
          description: "Default join mode for background agents",
          currentValue: getDefaultJoinMode(),
          values: ["smart", "async", "group"],
        },
        {
          id: "backgroundByDefault",
          label: "Background by default",
          description: "An Agent call that doesn't say runs detached (off = blocks the turn and returns inline)",
          currentValue: getBackgroundByDefault() ? "on" : "off",
          values: ["on", "off"],
        },
        {
          id: "schedulingEnabled",
          label: "Scheduling",
          description: "Schedule subagent feature (off removes `schedule` param from Agent tool spec on next pi session)",
          currentValue: isSchedulingEnabled() ? "on" : "off",
          values: ["on", "off"],
        },
        {
          id: "workflowsEnabled",
          label: "Workflows",
          description:
            "Scripted workflows, on unless another extension provides a workflow tool "
            + "(off keeps the SubagentWorkflow tool out of the tool spec; applies on next pi session)",
          currentValue: isWorkflowsEnabled() ? "on" : "off",
          values: ["on", "off"],
        },
        {
          id: "scopeModels",
          label: "Scope models",
          description: "Validate subagent models against scoped models (/scoped-models)",
          currentValue: isScopeModelsEnabled() ? "on" : "off",
          values: ["on", "off"],
        },
        {
          id: "strictAgentFiles",
          label: "Strict agent files",
          description: "Fail startup on an unreadable/unparseable agent .md instead of skipping it with a warning",
          currentValue: strictAgentFiles ? "on" : "off",
          values: ["on", "off"],
        },
        {
          id: "disableDefaultAgents",
          label: "Disable defaults",
          description: "Hide built-in agents (general-purpose, Explore, Plan) — custom agents are unaffected",
          currentValue: isDefaultsDisabled() ? "on" : "off",
          values: ["on", "off"],
        },
        {
          id: "fallbackSubagent",
          label: "Fallback agent",
          description: `Agent used when subagent_type is unknown, disabled, or ambiguous; "${NO_FALLBACK}" rejects the call instead (strict dispatch)`,
          currentValue: fallbackValue,
          values: fallbackValues,
        },
        {
          id: "outputTranscript",
          label: "Output transcript",
          description: "Write each subagent's .output transcript by default. A custom agent's output_transcript frontmatter overrides this.",
          currentValue: getOutputTranscriptDefault() ? "on" : "off",
          values: ["on", "off"],
        },
        {
          id: "worktreeIsolation",
          label: "Worktree isolation",
          description:
            "Allow isolation: worktree to copy the repo. Off refuses worktrees on every path immediately — for repos where a copy costs too much time or disk — and drops the `isolation` param from the Agent tool spec on next pi session.",
          currentValue: isWorktreeIsolationEnabled() ? "on" : "off",
          values: ["on", "off"],
        },
        {
          id: "reportUsage",
          label: "Report usage to session",
          description:
            "Add subagent tokens and cost to this session's own totals, so pi's footer and /cost stop reading a delegating session as nearly free. Reported on the next tool result (agents that finish in the background are counted on the one after). Context-window % is unaffected.",
          currentValue: isReportUsageEnabled() ? "on" : "off",
          values: ["on", "off"],
        },
        {
          id: "showCost",
          label: "Show cost",
          description:
            "Show an estimated `~$0.0042` beside subagent token counts in the widget, fleet view, results and notifications. Priced by pi from the model's rates — omitted entirely for a model it has no rates for.",
          currentValue: isShowCostEnabled() ? "on" : "off",
          values: ["on", "off"],
        },
        {
          id: "showModel",
          label: "Show model",
          description:
            "Name the model driving each agent, and the thinking level it is running at, on the widget's running rows. The Agent tool result and the conversation viewer show the pair either way — this adds it to the widget, where the row is already dense.",
          currentValue: isShowModelEnabled() ? "on" : "off",
          values: ["on", "off"],
        },
        {
          id: "viewerMarkdown",
          label: "Viewer markdown",
          description:
            "How much of the conversation viewer renders as Markdown. assistant = assistant text only (default); all = tool results too, for tools that emit Markdown — accepting that a Markdown pass over a diff or a log eats `#` comments, swallows a `---` line and re-fences indented output; off = everything verbatim. `m` in the viewer cycles the same setting (footer: raw / md / md+).",
          currentValue: getViewerMarkdown(),
          values: ["off", "assistant", "all"],
        },
        {
          id: "fleetView",
          label: "Fleet view",
          description: "Claude Code-style main+subagents list below the editor (↓/← to navigate, Enter to view)",
          currentValue: isFleetViewEnabled() ? "on" : "off",
          values: ["on", "off"],
        },
        {
          id: "agentMentions",
          label: "Agent mentions",
          description: "Route `@handle message` at the prompt to that agent. model = an off-screen clone of this conversation calls the Agent tool, so the agent gets a context-written prompt, a transcript and per-tool detail, and the chat stays clean; direct = started here from your text, no model call. Messaging and resuming are direct either way.",
          currentValue: getAgentMentionMode(),
          values: ["model", "direct", "off"],
        },
        {
          id: "rememberAgents",
          label: "Remember agents",
          description: "Persist subagent sessions so `@handle` can resume one long after it finished (they also appear in /resume)",
          currentValue: getRememberAgents() ? "on" : "off",
          values: ["on", "off"],
        },
        {
          id: "widgetMode",
          label: "Widget",
          description: "Above-editor agent widget: all = every agent; background = hide foreground (they already render inline); off = hide the widget.",
          currentValue: getWidgetMode(),
          values: ["all", "background", "off"],
        },
        {
          id: "toolDescriptionMode",
          label: "Tool description",
          description: "Agent tool description sent to the LLM: full (rich, default), compact (~75% fewer tokens, for small/local models), or custom (.pi/agent-tool-description.md with {{placeholders}})",
          currentValue: getToolDescriptionMode(),
          values: ["full", "compact", "custom"],
        },
      ];
    }

    function applyValue(id: string, value: string) {
      if (id === "maxConcurrent") {
        const n = parseInt(value, 10);
        if (n >= 1) {
          manager.setMaxConcurrent(n);
          notifyApplied(ctx, `Max concurrency set to ${n}`);
        }
      } else if (id === "maxConcurrentForeground") {
        // 0 is meaningful here, unlike maxConcurrent above: it means unlimited.
        const n = parseInt(value, 10);
        if (n >= 0) {
          manager.setMaxConcurrentForeground(n);
          notifyApplied(ctx, n === 0
            ? "Max foreground concurrency set to unlimited"
            : `Max foreground concurrency set to ${n}`);
        }
      } else if (id === "defaultMaxTurns") {
        const n = parseInt(value, 10);
        if (n === 0) {
          setDefaultMaxTurns(undefined);
          notifyApplied(ctx, "Default max turns set to unlimited");
        } else if (n >= 1) {
          setDefaultMaxTurns(n);
          notifyApplied(ctx, `Default max turns set to ${n}`);
        }
      } else if (id === "graceTurns") {
        const n = parseInt(value, 10);
        if (n >= 1) {
          setGraceTurns(n);
          notifyApplied(ctx, `Grace turns set to ${n}`);
        }
      } else if (id === "maxSubagentDepth") {
        const n = parseInt(value, 10);
        if (n >= 0) {
          setMaxSubagentDepth(n);
          notifyApplied(
            ctx,
            n <= 1
              ? "Nested delegation disabled"
              : `Nested depth set to ${n}. Applies to agents started from now on.`,
          );
        }
      } else if (id === "joinMode") {
        setDefaultJoinMode(value as JoinMode);
        notifyApplied(ctx, `Default join mode set to ${value}`);
      } else if (id === "backgroundByDefault") {
        const enabled = value === "on";
        setBackgroundByDefault(enabled);
        notifyApplied(
          ctx,
          enabled
            ? "Agent calls run in the background unless they pass run_in_background: false"
            : "Agent calls block and return inline unless they pass run_in_background: true",
        );
      } else if (id === "schedulingEnabled") {
        const enabled = value === "on";
        if (enabled === isSchedulingEnabled()) {
          ctx.ui.notify(`Scheduling already ${enabled ? "enabled" : "disabled"}.`, "info");
        } else {
          setSchedulingEnabled(enabled);
          if (!enabled) scheduler.stop();  // immediate kill — outstanding fires stop ticking
          notifyApplied(
            ctx,
            `Scheduling ${enabled ? "enabled" : "disabled"}. Tool spec change takes effect on next pi session.`,
          );
        }
      } else if (id === "workflowsEnabled") {
        const enabled = value === "on";
        if (enabled === isWorkflowsEnabled()) {
          ctx.ui.notify(`Workflows already ${enabled ? "enabled" : "disabled"}.`, "info");
        } else {
          setWorkflowsEnabled(enabled);
          // Runs already in flight keep going: the switch governs whether the
          // tool is offered, and killing live agents on a settings toggle would
          // lose work the user never asked to discard.
          notifyApplied(
            ctx,
            `Workflows ${enabled ? "enabled" : "disabled"}. Tool spec change takes effect on next pi session.`,
          );
        }
      } else if (id === "scopeModels") {
        const enabled = value === "on";
        setScopeModelsEnabled(enabled);
        notifyApplied(ctx, `Scope models ${enabled ? "enabled" : "disabled"}`);
      } else if (id === "strictAgentFiles") {
        const enabled = value === "on";
        strictAgentFiles = enabled;
        notifyApplied(ctx, `Strict agent files ${enabled ? "enabled" : "disabled"}. Takes effect on next pi session.`);
      } else if (id === "disableDefaultAgents") {
        const enabled = value === "on";
        setDisableDefaultAgents(enabled);
        notifyApplied(ctx, `Default agents ${enabled ? "disabled" : "enabled"}. Tool spec change takes effect on next pi session.`);
      } else if (id === "fallbackSubagent") {
        setFallbackSubagent(value);
        notifyApplied(
          ctx,
          value === NO_FALLBACK
            ? "Unknown or disabled agent types will now be rejected"
            : `Unknown agent types will fall back to ${value}`,
        );
      } else if (id === "outputTranscript") {
        const enabled = value === "on";
        setOutputTranscriptDefault(enabled);
        notifyApplied(ctx, `Output transcript ${enabled ? "enabled" : "disabled"} by default`);
      } else if (id === "worktreeIsolation") {
        const enabled = value === "on";
        setWorktreeIsolationEnabled(enabled);
        // The refusal is live, but the tool schema is built at registration, so
        // the isolation parameter only appears/disappears next session.
        notifyApplied(
          ctx,
          `Worktree isolation ${enabled ? "enabled" : "disabled"}. Tool parameter updates on next pi session.`,
        );
      } else if (id === "toolDescriptionMode") {
        setToolDescriptionMode(value as ToolDescriptionMode);
        notifyApplied(ctx, `Tool description set to ${value}. Takes effect on next pi session.`);
      } else if (id === "reportUsage") {
        const enabled = value === "on";
        setReportUsage(enabled);
        notifyApplied(
          ctx,
          enabled
            ? "Subagent usage now counted in this session's totals"
            : "Subagent usage no longer counted in this session's totals",
        );
      } else if (id === "showCost") {
        const enabled = value === "on";
        setShowCost(enabled);
        notifyApplied(ctx, `Cost display ${enabled ? "enabled" : "disabled"}`);
      } else if (id === "showModel") {
        const enabled = value === "on";
        setShowModel(enabled);
        notifyApplied(ctx, `Model display ${enabled ? "enabled" : "disabled"}`);
      } else if (id === "viewerMarkdown") {
        setViewerMarkdown(value as ViewerMarkdownMode);
        notifyApplied(ctx, `Viewer markdown set to ${value}`);
      } else if (id === "fleetView") {
        const enabled = value === "on";
        setFleetViewEnabled(enabled);
        notifyApplied(ctx, `Fleet view ${enabled ? "enabled" : "disabled"}`);
      } else if (id === "agentMentions") {
        const mode = value as AgentMentionMode;
        setAgentMentionMode(mode);
        notifyApplied(
          ctx,
          mode === "off"
            ? "Agent mentions disabled"
            : mode === "model"
              ? "Agent mentions on — a conversation clone starts a mentioned agent off-screen"
              : "Agent mentions on — a mentioned agent starts here, with no model call",
        );
      } else if (id === "rememberAgents") {
        const enabled = value === "on";
        setRememberAgents(enabled);
        notifyApplied(ctx, `Remember agents ${enabled ? "enabled" : "disabled"}`);
      } else if (id === "widgetMode") {
        setWidgetMode(value as WidgetMode);
        notifyApplied(ctx, `Widget set to ${value}`);
      }
    }

    let list: SettingsList;
    // Track current selection index directly (SettingsList doesn't expose it).
    // Updated on arrow keys so Enter knows which field is selected immediately.
    let currentIndex = 0;

    const result = await ctx.ui.custom<string | undefined>((_tui, _theme, _kb, done) => {
      const items = buildItems();

      list = new SettingsList(
        items,
        items.length + 2,
        getSettingsListTheme(),
        (id, newValue) => {
          applyValue(id, newValue);
        },
        () => done(undefined as undefined),
      );

      const container = new Container();
      container.addChild(new Text("⚙  Subagent Settings", 0, 0));
      container.addChild(new Spacer(1));
      container.addChild(list);

      return {
        render: (w: number) => container.render(w),
        invalidate: () => container.invalidate(),
        handleInput: (data: string) => {
          // Track navigation so Enter knows the current field
          if (matchesKey(data, "up")) {
            currentIndex = Math.max(0, currentIndex - 1);
          } else if (matchesKey(data, "down")) {
            currentIndex = Math.min(items.length - 1, currentIndex + 1);
          }

          // Enter on numeric field → close and prompt for typed input
          if (matchesKey(data, Key.enter) && NUMERIC_IDS.has(items[currentIndex].id)) {
            done(items[currentIndex].id);
            return;
          }
          list.handleInput?.(data);
        },
      };
    });

    // If a numeric field ID was returned, prompt for typed input
    if (result && NUMERIC_IDS.has(result)) {
      const current = result === "maxConcurrent"
        ? String(manager.getMaxConcurrent())
        : result === "maxConcurrentForeground"
          ? String(manager.getMaxConcurrentForeground())
          : result === "defaultMaxTurns"
            ? String(getDefaultMaxTurns() ?? 0)
            : result === "maxSubagentDepth"
              ? String(getMaxSubagentDepth())
              : String(getGraceTurns());

      const label = result === "maxConcurrent"
        ? "Max concurrency (1+)"
        : result === "maxConcurrentForeground"
          ? "Max foreground concurrency (0 = unlimited)"
          : result === "defaultMaxTurns"
            ? "Default max turns (0 = unlimited)"
            : result === "maxSubagentDepth"
              ? "Nested depth (0/1 = nesting off)"
              : "Grace turns (1+)";

      // Loop until user enters a valid integer or cancels (Esc / null).
      // Silently trims whitespace; rejects non-numeric input by re-prompting.
      let input: string | undefined = await ctx.ui.input(label, current);
      while (input != null) {
        const trimmed = input.trim();
        const n = Number(trimmed);
        if (trimmed !== "" && Number.isInteger(n)) {
          applyValue(result, String(n));
          await showSettings(ctx);
          return;
        }
        // Invalid — re-prompt with the user's last entry so they can edit it
        input = await ctx.ui.input(label, trimmed);
      }
    }
  }

  // Persist the current snapshot, emit `subagents:settings_changed`, and surface
  // the right toast. Successful saves show info; persistence failures downgrade
  // to warning so users aren't silently reverted on restart. Event fires regardless
  // of outcome so listeners see the in-memory change.
  /**
   * Persist + broadcast the settings, silent on success — for a change whose
   * feedback is the UI it just changed: the viewer's `m` key, where a
   * notification per press would talk over the overlay it is describing.
   *
   * A *failed* write still speaks. Every other settings path warns when the
   * value is session-only, and swallowing it here would leave a preference
   * looking persisted when the next session will not have it.
   */
  function persistSettings(ctx: ExtensionCommandContext | undefined, changeMsg: string): void {
    const { message, level } = saveAndEmitChanged(
      snapshotSettings(),
      changeMsg,
      (event, payload) => pi.events.emit(event, payload),
    );
    // `ctx` is absent only on the fleet path between sessions, where
    // `currentCtx` has been cleared and there is no UI to carry the warning to.
    // The write still happens.
    if (level === "warning") ctx?.ui.notify(message, level);
  }

  function notifyApplied(ctx: ExtensionCommandContext, successMsg: string) {
    const { message, level } = saveAndEmitChanged(
      snapshotSettings(),
      successMsg,
      (event, payload) => pi.events.emit(event, payload),
    );
    ctx.ui.notify(message, level);
  }

  pi.registerCommand("agents", {
    description: "Manage agents",
    handler: async (_args, ctx) => { await showAgentsMenu(ctx); },
  });

  /**
   * What `/agents → Workflows` and the fleet list's `workflow` rows need from
   * here. One object, built once: both entry points open the same inspector,
   * and handing them different views of the session would let the two drift.
   */
  const workflowMenuDeps: WorkflowMenuDeps = {
    tasks: workflowTasks,
    observation: {
      projection,
      relationPage: WORKBENCH_PROJECTION_MAX_QUERY,
      timelineColumns: WORKBENCH_TIMELINE_COLUMNS,
      // The overview's attention report (wb-6ze.36). Its open times are measured against this host clock, the caller clock
      // ATTENTION_CLOCK_CAVEAT names, read here at the seam and never inside the wiring.
      attention: { bottlenecks: WORKBENCH_ATTENTION_BOTTLENECKS, now: () => new Date().toISOString() },
      scope: task => task.observationScope ? { workspace: task.observationScope.workspace, principal: task.observationScope.principal } : undefined,
      // Loaders exist for the landed readers; authorization is the live
      // exact-grant check each load runs (docs/workbench/20, wb-g1g.1 ruling).
      evidence: createWorkbenchEvidenceStore({
        grants: () => { const c = currentCtx as unknown as ExtensionCommandContext | undefined; return c ? grants(c) : []; },
        scope: () => { const c = currentCtx as unknown as ExtensionCommandContext | undefined; return c ? observerScope(c) : undefined; },
        projection,
        cwd: () => (currentCtx as unknown as ExtensionCommandContext | undefined)?.cwd,
        // The one place the host clock enters the evidence path (wb-idq): every
        // capturedAt below is stamped from this injection, never from a fallback.
        now: () => new Date(),
        // The forge evidence re-read goes through the same registry the workflow
        // tools use, so one authorization ladder governs both (wb-6ze.17).
        registry: workspace => registryFor(workspace),
      }),
    },
    getRecord: id => manager.getRecord(id),
    viewAgentConversation,
    async viewClaudeTranscript(ctx, sessionId) {
      // Contract ruling 6: the existing inspector transcript path and the
      // evidence loader share the exact claude:transcript grant, so the two
      // can never diverge. Without it, nothing is read.
      if (!grants(ctx).includes("claude:transcript")) {
        ctx.ui.notify("Permission denied: claude:transcript grant required.", "warning");
        return;
      }
      const rows = await (await loadWorkbenchNative()).readClaudeTranscript(sessionId, ctx.cwd);
      const text = rows.length === 0
        ? `No Claude transcript available for session ${sessionId}.`
        // A row the adapter cut at its bound says so on its own line, so a bounded row never reads as whole (wb-idq).
        : rows.map(row => `${row.type}: ${row.text}${row.clipped ? "\n… truncated (row bound)" : ""}`).join("\n\n");
      await ctx.ui.editor(`Claude session ${sessionId}`, text);
    },
    // Read lazily: `currentCtx` is rebound on every session_start, and the
    // fleet list may act between sessions, when there is none.
    getCtx: () => currentCtx as unknown as ExtensionCommandContext | undefined,
  };

  fleet.setWorkflowSource(fleetWorkflows, id => openWorkflowFromFleet(id, workflowMenuDeps));
}
