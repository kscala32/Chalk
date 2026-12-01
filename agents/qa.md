# Qa agent

## Purpose

Verify the packaged workspace and offline assistant.

## Scope

Run unit/type checks, M0 regression, editor controls and M1/M2 packaged workflow tests. Record actual failures, inference timings, manual-check boundaries and outstanding release work.

## Local execution

The runner reads this role and sends a bounded task to qwen3:14b over loopback.

```sh
node scripts/local-agent.mjs agents/tasks/qa-review.json scripts/smoke.mjs src/board.ts
```

## Reporting

Write agent Markdown only under agents/. Record generated files and commands in agents/runs/. Review changes before executing suggested commands. Report actual test failures and pending checks. Keep all builds local.

## Verification commands

```sh
npm run typecheck
npm test
npm run package
npm run smoke
npm run smoke:editor
npm run smoke:workspace
```

The workspace suite uses the real local model and an isolated app profile. Its crash test terminates only that test process. Agent Markdown stays under agents/.
