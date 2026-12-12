import { Plugin } from '@opencode/plugin'
import { AbilitiesPlugin as CoreAbilitiesPlugin } from './plugin.js'

/**
 * OpenCode V2 entrypoint for the abilities package.
 *
 * The tested logic lives in `plugin.ts`; this file adapts OpenCode V2:
 * - `ctx.location.directory` instead of `ctx.directory`
 * - `ctx.session.hook("prompt")` instead of `chat.message`
 * - `ctx.tool.hook("execute.before"/"execute.after")`
 * - `ctx.tool.transform` with JSON Schema tool input
 * - `ctx.event.subscribe`
 */

type V2Tool = {
  description?: string
  parameters?: Record<string, unknown>
  execute: (input: any) => Promise<unknown> | unknown
}

function toJsonSchema(parameters: Record<string, unknown> | undefined) {
  return {
    type: 'object',
    properties: parameters ?? {},
    additionalProperties: false,
  }
}

function content(result: unknown): { content: string } {
  if (typeof result === 'string') return { content: result }
  return { content: JSON.stringify(result, null, 2) }
}

function sessionInfo(event: any) {
  const data = event.data ?? {}
  return {
    id: data.sessionID ?? data.id,
    parentID: data.parentID,
  }
}

const core = new CoreAbilitiesPlugin()

export const AbilitiesPlugin = Plugin.define({
  id: 'openagents.abilities',
  async setup(ctx) {
    await core.initialize(
      {
        directory: ctx.location.directory,
        worktree: ctx.location.directory,
        // The core class only uses the client for optional agent/skill/approval
        // adapters and the V1 toast API. V2 has no equivalent toast API here.
        client: undefined as any,
        $: undefined as any,
      },
      (ctx.options ?? {}) as any,
    )

    await ctx.session.hook('prompt', (event) => {
      const output = {
        parts: [{ type: 'text' as const, text: event.prompt.text }],
      }

      // Core handleChatMessage has no awaits; it mutates `output` synchronously.
      void core.handleChatMessage({}, output)
      event.prompt.text = output.parts.map((part) => part.text).join('\n')
    })

    await ctx.tool.hook('execute.before', async (event) => {
      await core.handleToolExecuteBefore(
        { tool: event.tool, sessionID: event.sessionID, callID: event.id },
        { args: (event.input ?? {}) as Record<string, unknown> },
      )
    })

    await ctx.tool.hook('execute.after', async (event) => {
      const args =
        event.status === 'completed'
          ? (event.result as Record<string, unknown>)
          : { error: event.error }
      await core.handleToolExecuteAfter(
        { tool: event.tool, sessionID: event.sessionID, callID: event.id },
        { args },
      )
    })

    await ctx.tool.transform((editor) => {
      for (const [name, definition] of Object.entries(core.getTools() as Record<string, V2Tool>)) {
        editor.add({
          name: name.replace(/\./g, '_'),
          description: definition.description ?? name,
          input: toJsonSchema(definition.parameters),
          async execute(input) {
            return content(await definition.execute(input))
          },
        })
      }
    })

    const controller = new AbortController()
    void (async () => {
      for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
        if (event.type === 'session.created') {
          await core.handleEvent({
            event: { type: 'session.created', properties: { info: sessionInfo(event) } },
          })
        } else if (event.type === 'session.deleted') {
          await core.handleEvent({
            event: { type: 'session.deleted', properties: { info: sessionInfo(event) } },
          })
        } else if (event.type === 'session.idle') {
          const result = await core.handleSessionIdle()
          if (result.inject) {
            const sessionID = (event.data as any)?.sessionID
            if (sessionID) {
              await ctx.session.prompt({
                sessionID,
                text: result.inject,
                delivery: 'queue',
              })
            }
          }
        }
      }
    })()

    return () => {
      controller.abort()
      core.cleanup()
    }
  },
})

export default AbilitiesPlugin
