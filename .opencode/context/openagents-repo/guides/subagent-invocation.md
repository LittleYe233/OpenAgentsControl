<!-- Context: openagents-repo/guides | Priority: high | Version: 2.0 | Updated: 2026-12-11 -->

# Guide: Subagent Invocation (OpenCode V2)

**Purpose**: How to invoke subagents with the V2 `subagent` tool
**Priority**: HIGH - Critical for agent delegation

---

## V2 Tool Shape

Use the `subagent` tool. The old `task` tool and `subagent_type` parameter are removed.

```javascript
subagent(
  agent="CoderAgent",
  description="Implement subtask",
  prompt="Detailed instructions..."
)
```

| Parameter | Required | Meaning |
|-----------|----------|---------|
| `agent` | Yes | Agent ID from the agent file path or its `name` field |
| `description` | Yes | Short 3-5 word summary |
| `prompt` | Yes | Full task instructions |
| `sessionID` | No | Continue an existing subagent session |
| `background` | No | Run asynchronously and return a task ID |

---

## How Agent IDs Are Resolved

For `.opencode/agents/subagents/code/coder-agent.md`:

- Path-derived ID: `subagents/code/coder-agent`
- If frontmatter has `name: CoderAgent`, the ID is `CoderAgent` (overrides the path)

Check the frontmatter `name` field first. If absent, use the path-derived ID.

```yaml
---
# OpenCode V2 agent configuration
name: CoderAgent
description: Executes coding subtasks in sequence
mode: subagent
---
```

---

## Current Subagent IDs

Use the exact `name` values from frontmatter:

| Purpose | Agent ID |
|---------|----------|
| Task breakdown | `TaskManager` |
| Documentation | `DocWriter` |
| Context discovery | `ContextScout` |
| External docs | `ExternalScout` |
| Coding | `CoderAgent` |
| Tests | `TestEngineer` |
| Code review | `CodeReviewer` |
| Build validation | `BuildAgent` |
| Batch execution | `BatchExecutor` |
| Stage orchestration | `StageOrchestrator` |
| Domain analysis | `DomainAnalyzer` |
| Agent generation | `AgentGenerator` |
| Context organization | `ContextOrganizer` |
| Workflow design | `WorkflowDesigner` |
| Command creation | `CommandCreator` |
| Image generation | `Image Specialist` |

---

## Correct Invocations

### TaskManager

```javascript
subagent(
  agent="TaskManager",
  description="Break down feature into subtasks",
  prompt="Break down {feature} into atomic, verifiable subtasks. Write subtask files under tasks/subtasks/{feature}/."
)
```

### CoderAgent

```javascript
subagent(
  agent="CoderAgent",
  description="Implement subtask",
  prompt="Implement subtask {id}. Files: {files}. Requirements: {requirements}."
)
```

### CodeReviewer

```javascript
subagent(
  agent="CodeReviewer",
  description="Review implementation",
  prompt="Review {files} for security, correctness, and code quality. Report blocking issues first."
)
```

### ContextScout

```javascript
subagent(
  agent="ContextScout",
  description="Find relevant context",
  prompt="Find context files related to {topic}. Return ranked file paths with brief reasons."
)
```

---

## Incorrect Invocations

```javascript
// ❌ V1 parameter name
subagent(subagent_type="CoderAgent", ...)

// ❌ V1 task tool
task(subagent_type="CoderAgent", ...)

// ❌ File path instead of agent ID
subagent(agent=".opencode/agents/subagents/code/coder-agent.md", ...)

// ❌ Missing required description
subagent(agent="CoderAgent", prompt="...")
```

---

## Validation

```bash
# Every agent file with a name field
rg '^name:' .opencode/agents --glob '*.md'

# Every V2 subagent call
rg 'subagent\(' .opencode --glob '*.md'

# Stale V1 usage (should return nothing)
rg 'subagent_type|task\(' .opencode --glob '*.md'
```

Use `./scripts/registry/validate-registry.sh` to check registry paths and dependencies.

---

## Related Files

- **Registry**: `registry.json`
- **Subagents**: `@.opencode/agents/subagents/`
- **Agent frontmatter**: `.opencode/agents/**/*.md`
- **Validation**: `scripts/registry/validate-registry.sh`

---

**Last Updated**: 2026-12-11
**Version**: 2.0
