# Milestone 1 implementation record

## Requirements

- Create and edit Blank, Process Flow and Brainstorm boards.
- Native New, Open, Save, Save As and PNG export menus with focus-aware shortcuts.
- One active editable board, Finder file registration, cold opens, duplicate focusing and dirty-edit prompts.
- Semantic keyboard outline with selection, labels, connector endpoints, rename, nudge and connect actions.
- Canvas clipboard and composed text support, alignment, grouping and named sections.
- Versioned local boards, independent Save As identities and preserved Milestone 0 scenes.
- Atomic queued saves, external-edit protection and Retry or Save As after errors.
- Rotating recovery checkpoints after a two-second quiet period and within ten seconds of continuous editing.
- Recovery for named and unnamed boards while preserving malformed, newer and externally diverged sources.

## Work ownership

The lead owns document validation, queued disk writes, recovery, native lifecycle and IPC. A parallel implementation agent owns the editor adapter, starter boards and interface. The local qwen worker supplies bounded synthetic assistant cases. All integrations require type, unit and packaged-flow verification.

## Status

Milestone 1 implementation is complete on November 28, 2026. The arm64 package is ad hoc signed and its signature verifies. Automated acceptance runs use isolated profiles and preserve Kevin’s normal application data.

## Verification

- TypeScript checking passes.
- The project unit suite covers legacy optional-field migration, document validation, cyclic references, complete atomic writes interrupted before and after rename, simultaneous saves, newer edits during saves, external changes, independent Save As identities and receipt capacity.
- The packaged editor suite passes seven checks for accessible note creation, Unicode labels, keyboard nudging, native clipboard, selection PNG, grouping, alignment, connections, named sections, Save and focus-aware text undo.
- The combined packaged suite exercises dirty Cancel, duplicate/different Finder event handling, cold file launch, failed writes, quiet/continuous checkpoints and crash recovery.
- The Milestone 0 packaged regression still passes all 14 checks, including anchored flow round-tripping and offline fonts/PNG.

The native menu and renderer event paths use the same shortcut mapping. CDP keyboard input bypasses Electron’s before-input-event on this Mac, so the renderer handles trusted DOM shortcuts too. Physical native input is intercepted once in main to prevent duplicate execution. Focused text fields retain text undo.

## Document behavior

Only explicit Save writes named documents. Recovery checkpoints rotate across three slots per board in app data. The main process flushes current editor state before close and Finder switches. File fingerprints guard against overwriting external changes. Save As forks board identity. Diverged recovery is restored as an independent copy, leaving the external source intact. Malformed/newer documents remain unchanged.

Receipts survive recovery dismissal through a minimal receipt ledger. Recovery dismissal removes the scene checkpoints while keeping deduplication IDs. Empty untitled boards are clean, and title-only edits remain recoverable. Recovery rows can be restored, kept for later, or dismissed.

## Scope decisions and release checks

Process Flow reuses the tested fictional discount pilot. Brainstorm supplies four original colored question notes. PNG is the verified export format. SVG remains conditional on a later fidelity/font pass.

Automated tests exercise Unicode content, keyboard controls, the native Finder event handler and cold-launch file arguments. Physical Finder double-click, hardware IME composition, VoiceOver, increased contrast and the broader release/performance matrix still need the Milestone 4 manual pass. The machine’s Wi-Fi radio stayed available for this chat. App offline tests disable renderer networking and production request policy permits packaged assets, while the main assistant client uses loopback exclusively.

The dependency audit still records 12 runtime findings including nine high severity. Full third-party/font notices inventory, dependency remediation and distribution signing/notarization remain release work.

## Reproduce

```sh
npm run typecheck
npm test
npm run package
npm run smoke:editor
npm run smoke:workspace
npm run smoke
```

The application is out/Visual Workspace-darwin-arm64/Visual Workspace.app. Reports and screenshots are under agents/runs/.

## Final acceptance summary

The final run passed 173 unit tests, 18 combined packaged workflow checks, seven packaged editor checks and 14 M0 regression checks. No renderer page errors or HTTP requests were observed. The measured quiet checkpoint was 1.927 seconds, continuous-edit checkpoint 9.087 seconds and real local proposal request 10.114 seconds. These are single-run observations.

Evidence files are agents/runs/m12-smoke.json, agents/runs/editor-smoke.json, agents/runs/smoke.json, agents/runs/m12-package.log and agents/runs/runtime-audit.json. Screenshots are under agents/runs/.

An original application icon, dark-palette refinement and distribution accessibility/performance hardening remain in the release pass.
