# Documents agent

## Purpose

Maintain local document integrity and Mac document lifecycle.

## Scope

Own atomic queued saves, independent Save As identities, external conflict checks, Finder events, dirty prompts, rotating recovery and receipt retention.

## Local execution

The runner reads this role and sends a bounded task to qwen3:14b over loopback.

```sh
node scripts/local-agent.mjs agents/tasks/document-review.json src/document.ts src/main.ts
```

## Reporting

Write agent Markdown only under agents/. Record generated files and commands in agents/runs/. Review changes before executing suggested commands. Report actual test failures and pending checks. Keep all builds local.
