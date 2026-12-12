<!-- Context: openagents-repo/core-concepts/agent-metadata | Priority: critical | Version: 2.0 | Updated: 2026-12-11 -->
# Agent Metadata (OpenCode V2)

**Purpose**: Separate V2 agent configuration from repo-only metadata
**Priority**: CRITICAL

---

## Two Layers

V2 agent files contain runtime configuration:

```yaml
---
# OpenCode V2 agent configuration
name: TestEngineer
description: Writes unit and integration tests
mode: subagent
permissions:
  - action: shell
    resource: "npx vitest *"
    effect: allow
---
```

Repo metadata contains install/registry information:

```json
{
  "agents": {
    "test-engineer": {
      "id": "test-engineer",
      "name": "TestEngineer",
      "category": "standard",
      "type": "subagent",
      "tags": ["testing", "tdd", "quality"],
      "dependencies": ["context:standards-tests"]
    }
  }
}
```

Location: `.opencode/config/agent-metadata.json`

---

## Why Split

- V2 validates agent frontmatter against the agent schema.
- Tags, categories, and dependency graphs are repo concerns, not runtime concerns.
- Registry generation reads metadata without polluting agent files.
- The same agent can be installed without requiring repo-specific fields.

---

## V2 Frontmatter Fields

Allowed: `name`, `description`, `mode`, `model`, `permissions`, `steps`,
`hidden`, `color`, `disabled`, `request`, `system`.

Not allowed: `permission`, `temperature`, `tools`, `prompt`, `maxSteps`, `disable`,
`top_p`, `category`, `type`, `version`, `author`, `tags`, `dependencies`.

---

## Adding an Agent

1. Create `.opencode/agents/<path>/<name>.md` with V2 frontmatter.
2. Add metadata to `.opencode/config/agent-metadata.json`.
3. Add the component to `registry.json`.
4. Run `bash scripts/registry/validate-registry.sh`.

---

## Updating an Agent

1. Edit the Markdown body or V2 frontmatter.
2. Update metadata only if tags, category, or dependencies changed.
3. Update `registry.json` if the path changed.
4. Validate.

---

## Common Mistakes

| Mistake | Fix |
|---------|-----|
| Putting `category` in agent frontmatter | Move to metadata file |
| Using `permission:` singular | Use `permissions:` array |
| Using `bash`, `task`, `write` actions | Use `shell`, `subagent`, `edit` |
| Relying on `temperature` | Use model variant/provider settings |
| Putting dependency lists in frontmatter | Move to metadata + registry |

---

## Related Files

- **Frontmatter standard**: `standards/agent-frontmatter.md`
- **Subagent structure**: `standards/subagent-structure.md`
- **Registry**: `registry.json`
- **Metadata**: `.opencode/config/agent-metadata.json`
