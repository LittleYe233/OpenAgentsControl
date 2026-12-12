<!-- Context: openagents-repo/errors | Priority: medium | Version: 2.0 | Updated: 2026-12-11 -->
# Tool Permission Errors (OpenCode V2)

**Purpose**: Diagnose permission failures in V2 agents and plugins
**Priority**: MEDIUM

---

## Error: Permission Denied

### Symptom

The agent cannot run a shell command or edit a file. The client may show an approval
request or a denied tool result.

### Causes

```yaml
# ❌ V1 field is ignored by V2
permission:
  bash:
    "*": "deny"
```

```yaml
# ❌ Broad deny appears after the allow
permissions:
  - action: shell
    resource: "git status *"
    effect: allow
  - action: shell
    resource: "*"
    effect: deny
```

```yaml
# ✅ V2 broad rule first, exception last
permissions:
  - action: shell
    resource: "*"
    effect: ask
  - action: shell
    resource: "git status *"
    effect: allow
```

### Fix

1. Rename `permission` to `permissions`.
2. Convert map entries to ordered rule objects.
3. Rename actions: `bash`→`shell`, `task`→`subagent`, `write`/`patch`→`edit`.
4. Move broad rules before exceptions.
5. Restart OpenCode; config is not hot-reloaded.

---

## Error: Unknown Permission Action

### Symptom

The agent loads but a tool is never permitted.

### Cause

Using V1 actions or tool names as actions.

```yaml
# ❌
- action: bash
- action: task
- action: write
```

### Fix

```yaml
# ✅
- action: shell
- action: subagent
- action: edit
```

MCP actions use `<server>_<tool>`; skill actions use `skill`.

---

## Error: Subagent Not Available

### Symptom

`subagent` returns "agent not found".

### Causes

- Wrong ID: use the V2 `name` value, not the file path.
- Agent mode is not `subagent` or `all`.
- Parent permissions deny the subagent.
- Registry path is stale (installer only).

### Fix

```bash
rg -n '^name:|^mode:' .opencode/agents --glob '*.md'
bash scripts/registry/validate-registry.sh
```

```yaml
# Parent must allow the target ID
permissions:
  - action: subagent
    resource: "*"
    effect: deny
  - action: subagent
    resource: TestEngineer
    effect: allow
```

---

## Error: Plugin Tool Missing

### Symptom

A plugin-defined tool (for example `gemini_generate`) does not appear.

### Causes

- Plugin failed to load (check server logs).
- Plugin directory is not under `.opencode/plugins/<name>/index.ts`.
- `@opencode/plugin` is not installed in `.opencode`.
- Tool transform threw during `setup`.

### Fix

```bash
cd .opencode && npm install
npx tsc --noEmit
```

Restart OpenCode and inspect the plugin list/logs.

---

## Related Files

- **Permissions**: `standards/permission-patterns.md`
- **Agent frontmatter**: `standards/agent-frontmatter.md`
- **Plugin migration**: `dev/ai-tools/opencode/building-plugins.md`
