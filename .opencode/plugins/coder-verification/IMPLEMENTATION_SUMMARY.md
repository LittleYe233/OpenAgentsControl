# CoderAgent Verification Plugin - V2 Port

## Status

Ported to the OpenCode V2 plugin API.

## Files

```
.opencode/plugins/coder-verification/
├── plugin.json           # Legacy metadata
├── index.ts              # V2 plugin implementation
├── IMPLEMENTATION_SUMMARY.md
└── README.md
```

## Hooks

| V2 API | Purpose |
|--------|---------|
| `ctx.tool.hook("execute.before")` | Detect `subagent` calls targeting `CoderAgent` |
| `ctx.tool.hook("execute.after")` | Record completion status |
| `ctx.event.subscribe()` | Log session summary on `session.idle` |

## Output

V2 plugins cannot show toast notifications. The plugin writes structured messages to
the OpenCode server console instead.

## Limitations

- The hook observes tool calls; it cannot inspect private subagent message history.
- Checks are heuristic and advisory.
