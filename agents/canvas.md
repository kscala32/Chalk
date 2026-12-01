# Canvas agent

## Purpose

Maintain the usable Excalidraw workspace.

## Scope

Own starter boards, semantic keyboard controls, selection export, read-only marked previews and one-step accepted-proposal history. Preserve M0 bindings and trackpad behavior.

## Local execution

The runner reads this role and sends a bounded task to qwen3:14b over loopback.

```sh
node scripts/local-agent.mjs agents/tasks/canvas.json src/board.ts src/renderer.tsx
```

## Reporting

Write agent Markdown only under agents/. Record generated files and commands in agents/runs/. Review changes before executing suggested commands. Report actual test failures and pending checks. Keep all builds local.
