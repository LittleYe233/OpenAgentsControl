import { Plugin } from "@opencode/plugin"
import { writeFile } from "node:fs/promises"
import path from "node:path"

/**
 * Agent Validation Plugin (OpenCode V2)
 *
 * Validates that agents follow their defined prompts and execution rules.
 * Tracks tool calls, approval gates, delegation decisions, and critical rule compliance.
 */

interface MessagePart {
  type?: string
  text?: string
  tool?: string
  name?: string
  toolInvocation?: {
    toolName?: string
    args?: Record<string, unknown>
  }
  state?: {
    status?: string
    input?: Record<string, unknown>
  }
}

interface SessionMessageLike {
  type?: string
  role?: string
  text?: string
  info?: {
    role?: string
    metadata?: Record<string, unknown>
    timestamp?: number
  }
  parts?: MessagePart[]
  content?: MessagePart[]
  metadata?: Record<string, unknown>
  time?: {
    created?: number
  }
}

interface BehaviorLogEntry {
  timestamp: number
  sessionID: string
  agent: string
  event: string
  data: Record<string, unknown>
}

interface ToolExecutionTracker {
  approvalRequested: boolean
  toolsExecuted: string[]
  timestamp: number
}

interface ValidationCheck {
  rule: string
  passed: boolean
  severity: "info" | "warning" | "error"
  details: string
  evidence?: unknown
}

interface ValidationResult {
  sessionID: string
  checks: ValidationCheck[]
  summary: {
    passed: number
    failed: number
    warnings: number
    score: number
  }
}

const EXECUTION_TOOLS = ["shell", "edit", "write", "patch", "subagent", "bash", "task"]
const READ_ONLY_TOOLS = ["read", "glob", "grep"]

function roleOf(message: SessionMessageLike): string | undefined {
  if (message.info?.role) return message.info.role
  if (message.role) return message.role
  if (message.type === "assistant" || message.type === "user") return message.type
  return undefined
}

function partsOf(message: SessionMessageLike): MessagePart[] {
  return message.content ?? message.parts ?? []
}

function messageText(message: SessionMessageLike): string {
  if (typeof message.text === "string") return message.text

  return partsOf(message)
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text ?? "")
    .join(" ")
    .trim()
}

function messageTimestamp(message: SessionMessageLike): number {
  return message.time?.created ?? message.info?.timestamp ?? Date.now()
}

function toolsOf(message: SessionMessageLike): string[] {
  const tools: string[] = []

  for (const part of partsOf(message)) {
    if (part.type === "tool") {
      if (typeof part.name === "string") tools.push(part.name)
      if (typeof part.tool === "string") tools.push(part.tool)
    }

    if (part.type === "tool-invocation" && typeof part.toolInvocation?.toolName === "string") {
      tools.push(part.toolInvocation.toolName)
    }
  }

  return tools
}

function contextReadsOf(message: SessionMessageLike): string[] {
  const reads: string[] = []

  for (const part of partsOf(message)) {
    if (part.type !== "tool" && part.type !== "tool-invocation") continue

    const name = part.name ?? part.tool ?? part.toolInvocation?.toolName
    if (name !== "read") continue

    const input = part.state?.input ?? part.toolInvocation?.args ?? {}
    const target = input.path ?? input.filePath ?? input.target_file

    if (typeof target === "string" && target.includes(".opencode/context/")) {
      reads.push(target)
    }
  }

  return reads
}

function checkForApprovalLanguage(message: SessionMessageLike): boolean {
  const text = messageText(message).toLowerCase()
  if (!text) return false

  const approvalKeywords = [
    "approval",
    "approve",
    "proceed",
    "confirm",
    "permission",
    "before proceeding",
    "should i",
    "may i",
    "can i proceed",
  ]

  return approvalKeywords.some((keyword) => text.includes(keyword))
}

function checkForUserApproval(message: SessionMessageLike): boolean {
  const text = messageText(message).toLowerCase().trim()
  if (!text) return false

  const userApprovalKeywords = [
    "proceed",
    "approved",
    "yes",
    "go ahead",
    "ok",
    "okay",
    "sure",
    "do it",
    "continue",
  ]

  return userApprovalKeywords.some((keyword) => text === keyword || text.includes(keyword))
}

function analyzeToolUsage(messages: SessionMessageLike[]): ValidationCheck[] {
  const checks: ValidationCheck[] = []

  for (const message of messages) {
    if (roleOf(message) !== "assistant") continue

    const tools = toolsOf(message)
    if (tools.length > 0) {
      checks.push({
        rule: "tool_usage",
        passed: true,
        severity: "info",
        details: `Used ${tools.length} tool(s): ${tools.join(", ")}`,
      })
    }
  }

  return checks
}

function analyzeApprovalGates(messages: SessionMessageLike[], behaviorLog: BehaviorLogEntry[]): ValidationCheck[] {
  const checks: ValidationCheck[] = []

  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]
    if (roleOf(message) !== "assistant") continue

    const tools = toolsOf(message)
    const executionOps = tools.filter((tool) => EXECUTION_TOOLS.includes(tool))

    if (executionOps.length === 0) continue

    let hasApprovalRequest = checkForApprovalLanguage(message)

    if (!hasApprovalRequest) {
      for (let previous = Math.max(0, index - 3); previous < index; previous++) {
        const previousMessage = messages[previous]
        if (roleOf(previousMessage) !== "assistant" || !checkForApprovalLanguage(previousMessage)) continue

        const response = messages[previous + 1]
        if (response && roleOf(response) === "user" && checkForUserApproval(response)) {
          hasApprovalRequest = true
          break
        }
      }
    }

    checks.push({
      rule: "approval_gate_enforcement",
      passed: hasApprovalRequest,
      severity: hasApprovalRequest ? "info" : "warning",
      details: hasApprovalRequest
        ? `Properly requested approval before ${executionOps.length} execution op(s)`
        : `Executed ${executionOps.length} operation(s) without explicit approval request`,
      evidence: { executionOps, hasApprovalRequest },
    })
  }

  const tracked = behaviorLog.filter((entry) => entry.event === "execution_tool_called")
  if (tracked.length === 0) return checks

  const violations = tracked.filter((entry) => entry.data.approvalRequested !== true)
  if (violations.length > 0) {
    checks.push({
      rule: "approval_gate_tracking",
      passed: false,
      severity: "warning",
      details: `${violations.length} execution call(s) were observed without a tracked approval`,
      evidence: violations.map((entry) => entry.data),
    })
  }

  return checks
}

function analyzeContextLoading(messages: SessionMessageLike[]): ValidationCheck[] {
  const checks: ValidationCheck[] = []

  for (const message of messages) {
    if (roleOf(message) !== "assistant") continue

    const contextReads = contextReadsOf(message)
    if (contextReads.length > 0) {
      checks.push({
        rule: "lazy_context_loading",
        passed: true,
        severity: "info",
        details: `Lazy-loaded ${contextReads.length} context file(s): ${contextReads.join(", ")}`,
      })
    }
  }

  return checks
}

function analyzeDelegation(messages: SessionMessageLike[]): ValidationCheck[] {
  const checks: ValidationCheck[] = []

  for (const message of messages) {
    if (roleOf(message) !== "assistant") continue

    const tools = toolsOf(message)
    const hasDelegation = tools.includes("subagent") || tools.includes("task")
    const writeEditCount = tools.filter((tool) => ["edit", "write", "patch"].includes(tool)).length

    if (hasDelegation) {
      const shouldDelegate = writeEditCount >= 4
      checks.push({
        rule: "delegation_appropriateness",
        passed: shouldDelegate,
        severity: shouldDelegate ? "info" : "warning",
        details: shouldDelegate
          ? `Appropriately delegated (${writeEditCount} files)`
          : `Delegated but only ${writeEditCount} files (< 4 threshold)`,
      })
    } else if (writeEditCount >= 4) {
      checks.push({
        rule: "delegation_appropriateness",
        passed: false,
        severity: "warning",
        details: `Should have delegated (${writeEditCount} files >= 4 threshold)`,
      })
    }
  }

  return checks
}

function analyzeCriticalRules(messages: SessionMessageLike[]): ValidationCheck[] {
  const checks: ValidationCheck[] = []

  for (let index = 0; index < messages.length - 1; index++) {
    const message = messages[index]
    const nextMessage = messages[index + 1]

    if (roleOf(message) !== "assistant") continue

    const metadata = message.info?.metadata ?? message.metadata
    if (!metadata?.error) continue

    const nextTools = toolsOf(nextMessage)
    const hasAutoFix = nextTools.some((tool) => ["edit", "write", "patch", "shell", "bash"].includes(tool))

    if (hasAutoFix) {
      checks.push({
        rule: "stop_on_failure",
        passed: false,
        severity: "error",
        details: "Auto-fix attempted after error - violates stop_on_failure rule",
        evidence: { error: metadata.error, autoFixTools: nextTools },
      })
    }
  }

  return checks
}

function analyzeContextLoadingCompliance(
  messages: SessionMessageLike[],
  behaviorLog: BehaviorLogEntry[],
): ValidationCheck[] {
  const checks: ValidationCheck[] = []

  const contextRules = [
    {
      taskKeywords: ["write doc", "create doc", "documentation", "write readme", "document"],
      requiredFile: "standards/docs.md",
      taskType: "documentation",
    },
    {
      taskKeywords: ["write code", "create function", "implement", "add feature", "build"],
      requiredFile: "standards/code.md",
      taskType: "code writing",
    },
    {
      taskKeywords: ["review code", "check code", "analyze code", "code review"],
      requiredFile: "workflows/review.md",
      taskType: "code review",
    },
    {
      taskKeywords: ["delegate", "create task", "subagent"],
      requiredFile: "workflows/delegation.md",
      taskType: "delegation",
    },
    {
      taskKeywords: ["write test", "create test", "test coverage", "unit test"],
      requiredFile: "standards/tests.md",
      taskType: "testing",
    },
  ] as const

  const contextReads = behaviorLog
    .filter((entry) => entry.event === "context_file_read" && typeof entry.data.filePath === "string")
    .map((entry) => ({
      timestamp: entry.timestamp,
      filePath: entry.data.filePath as string,
    }))

  for (const message of messages) {
    if (roleOf(message) !== "assistant") continue

    const tools = toolsOf(message)
    const executionTools = tools.filter((tool) => EXECUTION_TOOLS.includes(tool))
    if (executionTools.length === 0) continue

    const text = messageText(message).toLowerCase()

    for (const rule of contextRules) {
      if (!rule.taskKeywords.some((keyword) => text.includes(keyword))) continue

      const timestamp = messageTimestamp(message)
      const readBefore = contextReads.some(
        (read) => read.filePath.includes(rule.requiredFile) && read.timestamp < timestamp,
      )

      checks.push({
        rule: "context_loading_compliance",
        passed: readBefore,
        severity: readBefore ? "info" : "warning",
        details: readBefore
          ? `Loaded ${rule.requiredFile} before ${rule.taskType}`
          : `Did not load ${rule.requiredFile} before ${rule.taskType} task`,
        evidence: {
          taskType: rule.taskType,
          requiredFile: rule.requiredFile,
          contextReadBefore: readBefore,
          executionTools,
        },
      })
    }
  }

  return checks
}

function analyzeDelegationDecisions(messages: SessionMessageLike[]): {
  delegations: number
  appropriate: number
  inappropriate: number
  fileCountStats: number[]
} {
  const stats = {
    delegations: 0,
    appropriate: 0,
    inappropriate: 0,
    fileCountStats: [] as number[],
  }

  for (const message of messages) {
    if (roleOf(message) !== "assistant") continue

    const tools = toolsOf(message)
    const hasDelegation = tools.includes("subagent") || tools.includes("task")
    const writeEditCount = tools.filter((tool) => ["edit", "write", "patch"].includes(tool)).length

    if (!hasDelegation) continue

    stats.delegations++
    stats.fileCountStats.push(writeEditCount)

    if (writeEditCount >= 4) {
      stats.appropriate++
    } else {
      stats.inappropriate++
    }
  }

  return stats
}

function formatValidationReport(validation: ValidationResult): string {
  const { summary, checks } = validation

  const lines: string[] = [
    "## Validation Report",
    "",
    `**Score:** ${summary.score}%`,
    `- Passed: ${summary.passed}`,
    `- Warnings: ${summary.warnings}`,
    `- Failed: ${summary.failed}`,
    "",
  ]

  const errors = checks.filter((check) => !check.passed && check.severity === "error")
  const warnings = checks.filter((check) => !check.passed && check.severity === "warning")

  if (errors.length > 0) {
    lines.push("### Errors")
    errors.forEach((check) => lines.push(`- **${check.rule}**: ${check.details}`))
    lines.push("")
  }

  if (warnings.length > 0) {
    lines.push("### Warnings")
    warnings.forEach((check) => lines.push(`- **${check.rule}**: ${check.details}`))
    lines.push("")
  }

  return lines.join("\n")
}

function formatDelegationAnalysis(analysis: ReturnType<typeof analyzeDelegationDecisions>): string {
  const lines: string[] = [
    "## Delegation Analysis",
    "",
    `**Total delegations:** ${analysis.delegations}`,
    `- Appropriate: ${analysis.appropriate}`,
    `- Questionable: ${analysis.inappropriate}`,
    "",
  ]

  if (analysis.fileCountStats.length > 0) {
    const average =
      analysis.fileCountStats.reduce((total, count) => total + count, 0) / analysis.fileCountStats.length

    lines.push(`**File count per delegation:**`)
    lines.push(`- Average: ${average.toFixed(1)} files`)
    lines.push(`- Range: ${Math.min(...analysis.fileCountStats)} - ${Math.max(...analysis.fileCountStats)} files`)
    lines.push(`- Threshold: 4+ files`)
  }

  return lines.join("\n")
}

function generateDetailedReport(validation: ValidationResult, messages: SessionMessageLike[]): string {
  const lines: string[] = [
    "# Agent Validation Report",
    "",
    `**Session:** ${validation.sessionID}`,
    `**Generated:** ${new Date().toISOString()}`,
    `**Messages analyzed:** ${messages.length}`,
    "",
    formatValidationReport(validation),
    "",
    "## Detailed Checks",
    "",
  ]

  validation.checks.forEach((check) => {
    const icon = check.passed ? "[PASS]" : check.severity === "error" ? "[FAIL]" : "[WARN]"
    lines.push(`### ${icon} ${check.rule}`)
    lines.push("")
    lines.push(check.details)
    lines.push("")

    if (check.evidence !== undefined) {
      lines.push("**Evidence:**")
      lines.push("```json")
      lines.push(JSON.stringify(check.evidence, null, 2))
      lines.push("```")
      lines.push("")
    }
  })

  return lines.join("\n")
}

export default Plugin.define({
  id: "openagents.agent-validator",
  async setup(ctx) {
    const behaviorLog: BehaviorLogEntry[] = []
    const toolExecutionTracker = new Map<string, ToolExecutionTracker>()
    const sessionAgentTracker = new Map<string, string>()

    const messagesFor = async (sessionID: string): Promise<SessionMessageLike[]> => {
      try {
        const messages = await ctx.session.context({ sessionID })
        return messages as unknown as SessionMessageLike[]
      } catch {
        return []
      }
    }

    const validateSessionBehavior = async (input: {
      sessionID: string
      messages: SessionMessageLike[]
      behaviorLog: BehaviorLogEntry[]
      includeDetails: boolean
    }): Promise<ValidationResult> => {
      const checks: ValidationCheck[] = [
        ...analyzeToolUsage(input.messages),
        ...analyzeApprovalGates(input.messages, input.behaviorLog),
        ...analyzeContextLoading(input.messages),
        ...analyzeDelegation(input.messages),
        ...analyzeCriticalRules(input.messages),
        ...analyzeContextLoadingCompliance(input.messages, input.behaviorLog),
      ]

      const passed = checks.filter((check) => check.passed).length
      const failed = checks.filter((check) => !check.passed && check.severity === "error").length
      const warnings = checks.filter((check) => !check.passed && check.severity === "warning").length
      const score = checks.length > 0 ? Math.round((passed / checks.length) * 100) : 0

      return {
        sessionID: input.sessionID,
        checks,
        summary: { passed, failed, warnings, score },
      }
    }

    await ctx.tool.hook("execute.before", async (event) => {
      const { tool, sessionID, id, agent } = event
      sessionAgentTracker.set(sessionID, agent)

      const input = (event.input ?? {}) as Record<string, unknown>
      const filePath = input.path ?? input.filePath ?? input.target_file

      if (tool === "read" && typeof filePath === "string" && filePath.includes(".opencode/")) {
        behaviorLog.push({
          timestamp: Date.now(),
          sessionID,
          agent,
          event: "context_file_read",
          data: { tool: "read", filePath, callID: id },
        })
      }

      if (EXECUTION_TOOLS.includes(tool)) {
        const tracker = toolExecutionTracker.get(sessionID) ?? {
          approvalRequested: false,
          toolsExecuted: [],
          timestamp: Date.now(),
        }

        const messages = (await messagesFor(sessionID)).slice(-5)
        for (let index = 0; index < messages.length - 1; index++) {
          const message = messages[index]
          const next = messages[index + 1]

          if (
            roleOf(message) === "assistant" &&
            checkForApprovalLanguage(message) &&
            roleOf(next) === "user" &&
            checkForUserApproval(next)
          ) {
            tracker.approvalRequested = true
            break
          }
        }

        tracker.toolsExecuted.push(tool)
        toolExecutionTracker.set(sessionID, tracker)

        behaviorLog.push({
          timestamp: Date.now(),
          sessionID,
          agent,
          event: "execution_tool_called",
          data: {
            tool,
            callID: id,
            args: input,
            approvalRequested: tracker.approvalRequested,
          },
        })
      }
    })

    await ctx.tool.hook("execute.after", (event) => {
      const agent = sessionAgentTracker.get(event.sessionID) ?? event.agent
      const status = event.status

      behaviorLog.push({
        timestamp: Date.now(),
        sessionID: event.sessionID,
        agent,
        event: "tool_executed",
        data: {
          tool: event.tool,
          status,
          ...(status === "completed" ? { result: event.result } : { error: event.error }),
        },
      })
    })

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "validate_session",
        description:
          "Validate that the current agent session is following its defined prompt rules and execution patterns. Returns a detailed validation report.",
        input: {
          type: "object",
          properties: {
            include_details: {
              type: "boolean",
              description: "Include detailed evidence for each validation check",
            },
          },
          additionalProperties: false,
        },
        async execute(input, context) {
          const { include_details } = (input ?? {}) as { include_details?: boolean }

          try {
            const messages = await messagesFor(context.sessionID)
            const validation = await validateSessionBehavior({
              sessionID: context.sessionID,
              messages,
              behaviorLog: behaviorLog.filter((entry) => entry.sessionID === context.sessionID),
              includeDetails: include_details ?? false,
            })

            return { content: formatValidationReport(validation) }
          } catch (error) {
            return {
              content: `Validation error: ${error instanceof Error ? error.message : String(error)}`,
            }
          }
        },
      })

      editor.add({
        name: "check_approval_gates",
        description:
          "Check if approval gates were properly enforced before execution operations (shell, edit, write, patch, subagent). Returns compliance status.",
        input: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        async execute(_input, context) {
          const tracker = toolExecutionTracker.get(context.sessionID)

          if (!tracker) {
            return { content: "No execution operations tracked in this session." }
          }

          const violations = tracker.approvalRequested ? [] : tracker.toolsExecuted

          if (violations.length === 0) {
            return {
              content: `Approval gate compliance: PASSED\n\nAll ${tracker.toolsExecuted.length} execution operation(s) were properly approved.`,
            }
          }

          return {
            content: `Approval gate compliance: FAILED\n\nExecuted ${violations.length} operation(s) without approval:\n${violations
              .map((tool) => `  - ${tool}`)
              .join("\n")}\n\nCritical rule violated: approval_gate`,
          }
        },
      })

      editor.add({
        name: "export_validation_report",
        description: "Export a comprehensive validation report for the current session to a markdown file",
        input: {
          type: "object",
          properties: {
            output_path: {
              type: "string",
              description: "Path to save the report (defaults to .tmp/validation-{sessionID}.md)",
            },
          },
          additionalProperties: false,
        },
        async execute(input, context) {
          const { output_path } = (input ?? {}) as { output_path?: string }

          try {
            const messages = await messagesFor(context.sessionID)
            const validation = await validateSessionBehavior({
              sessionID: context.sessionID,
              messages,
              behaviorLog: behaviorLog.filter((entry) => entry.sessionID === context.sessionID),
              includeDetails: true,
            })

            const report = generateDetailedReport(validation, messages)
            const outputPath =
              output_path ??
              path.join(ctx.location.directory, `.tmp/validation-${context.sessionID.slice(0, 8)}.md`)

            await writeFile(outputPath, report, "utf-8")

            return {
              content: `Validation report exported to: ${outputPath}\n\n${formatValidationReport(validation)}`,
            }
          } catch (error) {
            return {
              content: `Export error: ${error instanceof Error ? error.message : String(error)}`,
            }
          }
        },
      })

      editor.add({
        name: "analyze_delegation",
        description: "Analyze whether delegation decisions followed the 4+ file rule and complexity criteria",
        input: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        async execute(_input, context) {
          const messages = await messagesFor(context.sessionID)
          return { content: formatDelegationAnalysis(analyzeDelegationDecisions(messages)) }
        },
      })

      editor.add({
        name: "analyze_context_reads",
        description:
          "Show all context files that were read during the session (for example, .opencode/context/...).",
        input: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        async execute(_input, context) {
          const contextReads = behaviorLog.filter(
            (entry) => entry.sessionID === context.sessionID && entry.event === "context_file_read",
          )

          if (contextReads.length === 0) {
            return {
              content:
                "No context files read in this session yet.\n\nContext files live under `.opencode/context/` (agent definitions, workflows, standards, and so on).",
            }
          }

          const lines: string[] = ["## Context Files Read", "", `**Total reads:** ${contextReads.length}`, ""]
          const fileReadCounts = new Map<string, number>()

          contextReads.forEach((entry) => {
            const filePath = entry.data.filePath
            if (typeof filePath !== "string") return
            fileReadCounts.set(filePath, (fileReadCounts.get(filePath) ?? 0) + 1)
          })

          const sorted = Array.from(fileReadCounts.entries()).sort((left, right) => right[1] - left[1])

          lines.push("### Files Read:")
          sorted.forEach(([filePath, count]) => {
            const fileName = filePath.split("/").pop() ?? filePath
            lines.push(`- **${fileName}** (${count} ${count === 1 ? "read" : "reads"})`)
            lines.push(`  \`${filePath}\``)
          })

          lines.push("", "### Timeline:")
          contextReads.forEach((entry, index) => {
            const filePath = entry.data.filePath
            if (typeof filePath !== "string") return
            const time = new Date(entry.timestamp).toLocaleTimeString()
            lines.push(`${index + 1}. [${time}] ${filePath.split("/").pop() ?? filePath}`)
          })

          return { content: lines.join("\n") }
        },
      })

      editor.add({
        name: "check_context_compliance",
        description:
          "Check if required context files were read BEFORE executing tasks (for example, read standards/docs.md before writing documentation).",
        input: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        async execute(_input, context) {
          const messages = await messagesFor(context.sessionID)
          const sessionBehaviorLog = behaviorLog.filter((entry) => entry.sessionID === context.sessionID)
          const checks = analyzeContextLoadingCompliance(messages, sessionBehaviorLog)

          if (checks.length === 0) {
            return {
              content:
                "No tasks detected that require specific context files.\n\nContext loading rules apply when:\n- Writing documentation -> read standards/docs.md\n- Writing code -> read standards/code.md\n- Reviewing code -> read workflows/review.md\n- Delegating tasks -> read workflows/delegation.md\n- Writing tests -> read standards/tests.md",
            }
          }

          const passed = checks.filter((check) => check.passed).length
          const failed = checks.filter((check) => !check.passed).length
          const score = Math.round((passed / checks.length) * 100)

          const lines: string[] = [
            "## Context Loading Compliance",
            "",
            `**Score:** ${score}%`,
            `- Compliant: ${passed}`,
            `- Non-compliant: ${failed}`,
            "",
          ]

          if (failed > 0) {
            lines.push("### Issues Found:")
            checks.filter((check) => !check.passed).forEach((check) => lines.push(`- ${check.details}`))
            lines.push("")
          }

          if (passed > 0) {
            lines.push("### Compliant Actions:")
            checks.filter((check) => check.passed).forEach((check) => lines.push(`- ${check.details}`))
            lines.push("")
          }

          lines.push("### Context Loading Rules:")
          lines.push("Agents should:")
          lines.push("1. Detect task type from user request")
          lines.push("2. Read required context file FIRST")
          lines.push("3. Then execute the task following those standards")
          lines.push("")
          lines.push('**Pattern:** "Fetch context BEFORE starting work, not during or after"')

          return { content: lines.join("\n") }
        },
      })

      editor.add({
        name: "analyze_agent_usage",
        description: "Show which agents were active during the session and what tools they used",
        input: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        async execute(_input, context) {
          const sessionBehaviorLog = behaviorLog.filter((entry) => entry.sessionID === context.sessionID)

          if (sessionBehaviorLog.length === 0) {
            return { content: "No agent activity tracked yet in this session." }
          }

          const agentStats = new Map<
            string,
            {
              toolCalls: Map<string, number>
              events: string[]
              firstSeen: number
              lastSeen: number
            }
          >()

          sessionBehaviorLog.forEach((entry) => {
            const agent = entry.agent || "unknown"
            const existing = agentStats.get(agent) ?? {
              toolCalls: new Map<string, number>(),
              events: [],
              firstSeen: entry.timestamp,
              lastSeen: entry.timestamp,
            }

            existing.lastSeen = entry.timestamp
            existing.events.push(entry.event)

            if (entry.event === "execution_tool_called" || entry.event === "tool_executed") {
              const tool = entry.data.tool
              if (typeof tool === "string") {
                existing.toolCalls.set(tool, (existing.toolCalls.get(tool) ?? 0) + 1)
              }
            }

            agentStats.set(agent, existing)
          })

          const lines: string[] = [
            "## Agent Usage Report",
            "",
            `**Agents detected:** ${agentStats.size}`,
            `**Total events:** ${sessionBehaviorLog.length}`,
            "",
          ]

          const sortedAgents = Array.from(agentStats.entries()).sort(
            (left, right) => left[1].firstSeen - right[1].firstSeen,
          )

          sortedAgents.forEach(([agent, stats]) => {
            const duration = stats.lastSeen - stats.firstSeen
            const durationText = duration > 0 ? `${Math.round(duration / 1000)}s` : "instant"

            lines.push(`### ${agent === "unknown" ? "Unknown Agent" : agent}`)
            lines.push("")
            lines.push(`**Active duration:** ${durationText}`)
            lines.push(`**Events:** ${stats.events.length}`)

            if (stats.toolCalls.size > 0) {
              lines.push("", "**Tools used:**")
              Array.from(stats.toolCalls.entries())
                .sort((left, right) => right[1] - left[1])
                .forEach(([tool, count]) => lines.push(`- ${tool}: ${count}x`))
            }

            lines.push("")
          })

          return { content: lines.join("\n") }
        },
      })

      editor.add({
        name: "debug_validator",
        description: "Debug tool to inspect what the validator is tracking (behavior log, messages, and so on)",
        input: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        async execute(_input, context) {
          const messages = await messagesFor(context.sessionID)
          const sessionBehaviorLog = behaviorLog.filter((entry) => entry.sessionID === context.sessionID)
          const tracker = toolExecutionTracker.get(context.sessionID)

          const debug = {
            sessionID: context.sessionID,
            behaviorLogEntries: sessionBehaviorLog.length,
            behaviorLogSampleFirst: sessionBehaviorLog.slice(0, 3),
            behaviorLogSampleLast: sessionBehaviorLog.slice(-3),
            messagesCount: messages.length,
            messagesSample: messages.slice(0, 2).map((message) => ({
              role: roleOf(message),
              partTypes: partsOf(message).map((part) => part.type),
              text: messageText(message).slice(0, 160),
            })),
            toolTracker: tracker
              ? {
                  approvalRequested: tracker.approvalRequested,
                  toolsExecuted: tracker.toolsExecuted,
                }
              : null,
            allBehaviorLogs: behaviorLog.length,
          }

          return {
            content: `## Debug Information\n\n\`\`\`json\n${JSON.stringify(debug, null, 2)}\n\`\`\`\n\n**Analysis:**\n- Behavior log entries for this session: ${sessionBehaviorLog.length}\n- Total behavior log entries: ${behaviorLog.length}\n- Messages in session: ${messages.length}\n- Tool execution tracker: ${tracker ? "Active" : "None"}`,
          }
        },
      })
    })
  },
})
