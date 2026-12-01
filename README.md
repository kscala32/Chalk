# Chalk

A local macOS visual workspace built with TypeScript, React, Electron Forge, and Excalidraw. The packaged app is named **Visual Workspace**.

## Current build

Milestones 0, 1, and 2 are implemented with automated acceptance coverage.

- Blank, Process Flow, and Brainstorm boards.
- Native document commands, independent Save As identities, external-file conflict detection, and rotating crash recovery.
- Keyboard-accessible outline and inspector, grouping, alignment, sections, clipboard support, and board/selection PNG export.
- Explicit selection snapshots, JSON proposal exchange, marked read-only previews, approval/dismissal, and single-step undo.
- Local `qwen3:14b` generation through Ollama with runtime schema validation, bounded requests, and cancellation.

## Requirements

Use an Apple Silicon Mac with Apple Command Line Tools and Node.js 24 LTS. The verified Node version is pinned in `.nvmrc`. Ollama with `qwen3:14b` is required for local assistant generation.

## Develop and package

```sh
npm ci
npm start
```

```sh
npm run typecheck
npm test
npm run package
```

The arm64 application is written to `out/Visual Workspace-darwin-arm64/Visual Workspace.app`. Packaging prepares a verified local Electron ZIP cache and performs ad hoc signing verification. Initial dependency and Electron downloads require network access. Repeat packaging can use the local cache.

## Verify on the Mac

```sh
npm run smoke
npm run smoke:editor
npm run smoke:workspace
```

The workspace suite uses the real local model and isolated temporary app profiles. Its crash-recovery checks terminate only the isolated test process. Test reports and screenshots are generated under `agents/runs/`.

The verified milestone baseline has 173 unit tests and 39 packaged checks. See [verification](agents/verification.md), [Milestone 0](agents/milestone-0.md), [Milestone 1](agents/milestone-1.md), and [Milestone 2](agents/milestone-2.md).

## Assistant workflow

Select objects or a section, open Assistant, and publish the selection. Generate a local proposal or export snapshot JSON for a chat session. Import returned proposal JSON, review the preview, then apply or dismiss. The shared contract is [proposal.schema.json](schemas/proposal.schema.json).

Agent profiles and bounded task recipes are under `agents/`. Run a configured worker through `scripts/local-agent.mjs`. Local workers use Ollama. Suggested shell commands are recorded for lead review.

## Release follow-up

The milestone reports track manual Finder/IME/VoiceOver checks, icon and dark-theme work, large-board performance, notices inventory, and dependency remediation. The November 28 runtime audit recorded 12 findings, including nine high-severity findings. The packaged app uses a verified ad hoc signature for local use. Distribution signing and notarization belong to the release pass.

## Repository contents

Source, schemas, dependency lockfile, build scripts, tests, synthetic sample boards, and agent instructions are versioned. Build output, installed dependencies, model/Electron caches, and raw machine-specific run artifacts stay local.
