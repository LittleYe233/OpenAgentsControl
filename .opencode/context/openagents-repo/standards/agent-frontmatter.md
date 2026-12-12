<!-- Context: openagents-repo/standards/agent-frontmatter | Priority: critical | Version: 2.0 | Updated: 2026-12-11 -->
# Standard: Agent YAML Frontmatter (OpenCode V2)

**Purpose**: Valid V2 agent frontmatter and common migration mistakes
**Priority**: CRITICAL - Load before creating or editing agent files

---

## Core Principle

V2 agent frontmatter accepts only V2 agent fields. V1 fields such as `permission`,
`temperature`, `tools`, `prompt`, `maxSteps`, `disable`, `top_p`, `category`, `type`,
and `version` are deprecated.

Repo-only metadata such as tags and dependencies belongs in
`.opencode/config/agent-metadata.json`.

---

## Valid Fields

```yaml
---
# OpenCode V2 agent configuration
name: TestEngineer                 # optional ID override; otherwise path-derived
description: Test authoring agent  # shown to the model for subagents
mode: subagent                     # primary | subagent | all
model: anthropic/claude-sonnet-5-5#high
steps: 50
hidden: false
color: "#ff6b6b"
disabled: false
permissions:
  - action: edit
    resource: "*"
    effect: allow
  - action: shell
    resource: "npx vitest *"
    effect: allow
  - action: shell
    resource: "*"
    effect: ask
  - action: edit
    resource: "**/*.env*"
    effect: deny
---
```

## Required Fields

- `description` is strongly recommended; V2 shows it to the model when choosing subagents.
- `mode` defaults to `primary` for new custom agents. Set `subagent` for delegated agents.

## Name and IDs

- Without `name`, `.opencode/agents/subagents/code/test-engineer.md` becomes
  `subagents/code/test-engineer`.
- With `name: TestEngineer`, the ID is `TestEngineer`.
- Keep `name` stable; sessions, permissions, and subagent calls use the ID.

## Permissions

Use an ordered `permissions` array. Each rule needs `action`, `resource`, and `effect`.
Later matching rules win, so put broad rules first and exceptions after them.

```yaml
permissions:
  - action: shell
    resource: "*"
    effect: ask
  - action: shell
    resource: "git status *"
    effect: allow
  - action: subagent
    resource: "*"
    effect: deny
  - action: subagent
    resource: ContextScout
    effect: allow
```

## Invalid V1 Fields

| V1 field | V2 replacement |
|----------|----------------|
| `permission` | `permissions` |
| `bash` | action `shell` |
| `task` | action `subagent` |
| `write` / `patch` | action `edit` |
| `tools` | permissions (tools are always available unless denied) |
| `temperature` | model variant or provider/model settings |
| `maxSteps` | `steps` |
| `disable` | `disabled` |
| `prompt` | Markdown body |
| `category`, `type`, `version`, `author` | not agent fields; use metadata file |

## Validation

```bash
# Reject V1 fields
rg -n 'permission:|temperature:|maxSteps:|^tools:' .opencode/agents

# List agent IDs
rg -n '^name:|^mode:' .opencode/agents --glob '*.md'
```

---

## Related Files

- **Metadata**: `core-concepts/agent-metadata.md`
- **Subagent structure**: `standards/subagent-structure.md`
- **Permissions**: `standards/permission-patterns.md`
