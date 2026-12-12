import { Plugin } from "@opencode/plugin"
import { execFile } from "node:child_process"

// Set to true to enable this plugin.
const ENABLED = false

export default Plugin.define({
  id: "openagents.notify",
  async setup(ctx) {
    if (!ENABLED) return

    const controller = new AbortController()

    void (async () => {
      for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
        if (event.type !== "session.idle") continue

        execFile("say", ["Your code is done!"], (error) => {
          if (error) console.error("[notify] Could not play notification sound:", error.message)
        })
      }
    })()

    return () => controller.abort()
  },
})
