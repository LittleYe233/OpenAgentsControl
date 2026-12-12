# CoderAgent Verification Plugin

V2 plugin that inspects `CoderAgent` tool calls and reports whether the expected
self-review and deliverables checks are present.

## Behavior

- Hooks `subagent` tool calls.
- Detects `agent="CoderAgent"`.
- Checks the prompt for self-review and deliverable requirements.
- Logs results to the OpenCode server console.
- Reports a session summary on `session.idle`.

## Installation

The plugin lives at `.opencode/plugins/coder-verification/`. Restart OpenCode after
changing it so the plugin is reloaded.

## Notes

- V2 has no plugin toast API. Results are logged with `console.log`/`console.warn`.
- Verification is advisory and does not block the subagent call.

## License

MIT
