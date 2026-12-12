<!-- Context: openagents-repo/standards/permission-patterns | Priority: critical | Version: 2.0 | Updated: 2026-12-11 -->
# Standard: Permission Patterns (OpenCode V2)

**Purpose**: Correct permission syntax and safe patterns for agents and tools
**Priority**: CRITICAL - Load before changing agent permissions

---

## Rule Shape

V2 uses an ordered `permissions` array. Each rule has three strings:

```yaml
permissions:
  - action: shell
    resource: "*"
    effect: ask
  - action: shell
    resource: "git status *"
    effect: allow
  - action: edit
    resource: "**/*.env*"
    effect: deny
```

- **Last matching rule wins.**
- Put broad rules first and narrower exceptions after them.
- If no rule matches, OpenCode uses `ask`.
- Every agent starts with a base policy that allows everything and asks for `.env` reads.

---

## Actions

| Action | Covers |
|--------|--------|
| `*` | Any action |
| `shell` | Shell commands |
| `edit` | `edit`, `write`, and `patch` |
| `subagent` | Child agents |
| `read`, `glob`, `grep` | Local discovery |
| `webfetch`, `websearch` | Web access |
| `skill` | Skill loading |
| `external_directory` | Paths outside the project |
| `<server>_<tool>` | MCP tools |

V1 action names `bash`, `task`, and `write` are invalid in V2.

---

## Common Patterns

### Ask before shell, allow inspection

```yaml
permissions:
  - action: shell
    resource: "*"
    effect: ask
  - action: shell
    resource: "git status *"
    effect: allow
  - action: shell
    resource: "git diff *"
    effect: allow
  - action: shell
    resource: "git push *"
    effect: deny
```

### Read-only reviewer

```yaml
permissions:
  - action: edit
    resource: "*"
    effect: deny
  - action: shell
    resource: "*"
    effect: deny
```

### Allow one subagent

```yaml
permissions:
  - action: subagent
    resource: "*"
    effect: deny
  - action: subagent
    resource: ContextScout
    effect: allow
```

### Protect secrets

```yaml
permissions:
  - action: edit
    resource: "**/*.env*"
    effect: deny
  - action: edit
    resource: "**/*.key"
    effect: deny
  - action: edit
    resource: "**/*.secret"
    effect: deny
  - action: edit
    resource: ".git/**"
    effect: deny
```

### External directories

```yaml
permissions:
  - action: external_directory
    resource: "*"
    effect: ask
  - action: external_directory
    resource: "~/reference/*"
    effect: allow
```

---

## Matching

- `*` matches zero or more characters, including `/`.
- `?` matches exactly one character.
- Shell patterns ending in ` *` also match the command without arguments.
- Paths are normalized to forward slashes; Windows matching is case-insensitive.

---

## Anti-Patterns

```yaml
# ❌ V1 field
permission:

# ❌ V1 action names
- action: bash
- action: task
- action: write

# ❌ Exceptions before the broad rule (they get overridden)
permissions:
  - action: shell
    resource: "git status *"
    effect: allow
  - action: shell
    resource: "*"
    effect: ask
```

---

## Related Files

- **Agent frontmatter**: `standards/agent-frontmatter.md`
- **Permission errors**: `errors/tool-permission-errors.md`
