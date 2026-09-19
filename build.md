# How to run the Atelier multi-agent build

## Prerequisites

- Claude Code installed (`npm install -g @anthropic-ai/claude-code`)
- Logged in (`claude auth login`)
- Docker running (for local Postgres + Valkey)
- Node.js 20+ installed (for gltf-transform in asset-service)

---

## Start the build

From the Atelier repo root, run:

```bash
claude --dangerously-skip-permissions \
  "Read __specs__/ORCHESTRATOR.md and execute it fully. Start with Wave 1."
```

That's it. The orchestrator reads the build graph, spawns subagents wave by wave, verifies each wave before proceeding, and reports status after every step.

---

## Monitor progress

Claude Code will print a status table after each wave. You will see output like:

```
Wave 1 complete
─────────────────────────────────────
Task   | Status   | Notes
T001   | PASS     | All 4 health checks green, npm build clean
─────────────────────────────────────
Proceeding to Wave 2: YES
```

You do not need to intervene unless a wave fails.

---

## If a wave fails

The orchestrator will tell you exactly which task failed and why. You can either:

1. Let the orchestrator attempt a fix (it will spawn a repair subagent)
2. Fix it yourself and tell Claude: "T00X is fixed, continue from Wave N"

---

## Run only specific tasks (optional)

To run a single task without the full orchestrator:

```bash
claude --dangerously-skip-permissions \
  "Read __specs__/tasks/T003-space-api-core.md and .claude/CLAUDE.md, then implement it."
```

---

## What --dangerously-skip-permissions does

Allows Claude Code to create files, run shell commands, and spawn subagents without asking for confirmation on each action. Required for the orchestrator to work unattended. Only use in this repo — not globally.
