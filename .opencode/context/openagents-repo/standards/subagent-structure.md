<!-- Context: openagents-repo/standards/subagent-structure | Priority: critical | Version: 2.0 | Updated: 2026-12-11 -->
# Standard: Subagent File Structure (OpenCode V2)

**Purpose**: Standard V2 subagent file layout
**Priority**: CRITICAL - Load before creating subagent files

---

## Template

```markdown
---
# OpenCode V2 agent configuration
name: TestEngineer
description: Writes unit and integration tests
mode: subagent
permissions:
  - action: shell
    resource: "npx vitest *"
    effect: allow
  - action: shell
    resource: "*"
    effect: ask
---

# TestEngineer
> **Mission**: Author tests following TDD, grounded in project standards.

<context>
  <system>Role in the delegation pipeline</system>
  <domain>Testing expertise</domain>
  <task>What this agent produces</task>
  <constraints>What it must not do</constraints>
</context>

## Workflow

### Step 1: Load context
### Step 2: Implement
### Step 3: Verify
### Step 4: Report

## Output Format

```yaml
status: success | failure
summary: "..."
files: []
validation: "..."
```
```

---

## Rules

1. **Frontmatter**: use only V2 fields. Prefer `name` only when the path-derived ID is
   not the desired ID.
2. **Description**: mandatory in practice; it is how the parent model chooses the agent.
3. **Mode**: `subagent` for delegated agents.
4. **Permissions**: ordered array; broad first, exceptions later.
5. **Context**: state the role, task scope, constraints, and handoff expectations.
6. **Output**: define a compact, parseable result the parent can use.
7. **No conversation history**: subagents receive task inputs, not the parent transcript.

---

## Naming

```
.opencode/agents/subagents/code/test-engineer.md  → subagents/code/test-engineer
.opencode/agents/subagents/utils/image-specialist.md → name: Image Specialist
```

Keep IDs stable once other agents reference them.

---

## Validation

```bash
rg -n '^mode: subagent' .opencode/agents --glob '*.md'
rg -n 'temperature:|^tools:|^permission:' .opencode/agents --glob '*.md'
```

---

## Related Files

- **Frontmatter**: `standards/agent-frontmatter.md`
- **Permissions**: `standards/permission-patterns.md`
- **Metadata**: `core-concepts/agent-metadata.md`
