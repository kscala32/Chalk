# Assistant agent

## Purpose

Produce bounded synthetic proposal cases through local qwen.

## Scope

Use installed qwen3:14b and explicit scoped snapshots. Treat model output as untrusted proposals. Validate and preview all edits before approval. No cloud fallback or assistant deletion.

## Local execution

The runner reads this role and sends a bounded task to qwen3:14b over loopback.

```sh
node scripts/local-agent.mjs agents/tasks/fix-fixture-check.json
```

## Reporting

Write agent Markdown only under agents/. Record generated files and commands in agents/runs/. Review changes before executing suggested commands. Report actual test failures and pending checks. Keep all builds local.
