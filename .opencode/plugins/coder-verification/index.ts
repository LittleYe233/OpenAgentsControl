import { Plugin } from "@opencode/plugin"

/**
 * CoderAgent Assistant Plugin (OpenCode V2)
 *
 * Watches subagent calls to CoderAgent and reports whether the child session
 * included its self-review and deliverable summary. The V1 toast API is not
 * available in V2, so results are written to the server log instead.
 */

const CODER_AGENT = "CoderAgent"

function subagentOf(input: unknown): { agent?: string; description?: string } {
  if (!input || typeof input !== "object") return {}
  const value = input as Record<string, unknown>

  return {
    agent: typeof value.agent === "string" ? value.agent : undefined,
    description: typeof value.description === "string" ? value.description : undefined,
  }
}

function resultText(result: unknown): string {
  if (typeof result === "string") return result
  if (!result || typeof result !== "object") return ""

  const value = result as { content?: unknown; output?: unknown }
  if (typeof value.content === "string") return value.content
  if (typeof value.output === "string") return value.output

  return JSON.stringify(value) ?? ""
}

export default Plugin.define({
  id: "openagents.coder-verification",
  async setup(ctx) {
    console.log("[coder-verification] CoderAgent Assistant Plugin initialized")

    await ctx.tool.hook("execute.before", (event) => {
      if (event.tool !== "subagent") return

      const { agent } = subagentOf(event.input)
      if (agent !== CODER_AGENT) return

      console.log("[coder-verification] Monitoring CoderAgent work")
    })

    await ctx.tool.hook("execute.after", (event) => {
      if (event.tool !== "subagent") return

      const { agent, description } = subagentOf(event.input)
      if (agent !== CODER_AGENT) return

      if (event.status !== "completed") {
        const message =
          event.error instanceof Error
            ? event.error.message
            : String(event.error ?? "unknown error")
        console.log(`[coder-verification] CoderAgent failed: ${message}`)
        return
      }

      const result = resultText(event.result)
      const hasSelfReview = result.includes("Self-Review") || result.includes("Types clean")
      const hasDeliverables = result.includes("Deliverables:") || result.includes("created")

      console.log(
        [
          `[coder-verification] ${description ?? "CoderAgent task"}`,
          `  Self-review: ${hasSelfReview ? "yes" : "no"}`,
          `  Deliverables: ${hasDeliverables ? "yes" : "no"}`,
        ].join("\n"),
      )
    })

    const controller = new AbortController()

    void (async () => {
      for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
        if (event.type !== "session.idle") continue
        console.log("[coder-verification] Session complete")
      }
    })()

    return () => controller.abort()
  },
})
