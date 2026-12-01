# Milestone 2 implementation record

## Requirements

- One runtime-validated, versioned snapshot and proposal schema for file exchange and local Ollama.
- Explicit fixed selection grants persisted across restart, with refresh/revoke invalidating previous shares.
- Add note/shape/section, connect, label, rename and move within scope, including authorized affected connectors.
- Reject malformed, oversized, stale, duplicate and out-of-scope proposals. Assistant deletion is deferred.
- Read-only marked preview before approval. Dismiss leaves scene and revision unchanged.
- One undo step for accepted proposals, with fresh revisions after content edits and undo.
- Commit the new scene and deduplication receipt in one recovery checkpoint before success acknowledgment.
- Scoped, bounded and cancellable qwen3:14b requests over loopback, with short history and board text treated as data.
- The editor remains usable while generation is active, cancelled, invalid or unavailable.
- Export selected snapshots and import proposals here through local JSON files.

## Work ownership

A parallel contract specialist implemented the schema and validator with adversarial tests. The lead owns persisted grants, main-process revalidation, durable commits and the Ollama client. A parallel editor specialist integrates the read-only preview and apply/dismiss controls. Local qwen produced synthetic request cases in agents/fixtures/assistant-prompts.json.

## Status

Milestone 2 implementation is complete on November 28, 2026. Real qwen3:14b generation, schema validation, read-only preview, approval, undo/redo, file exchange and restart behavior pass packaged acceptance.

## Proposal protocol

The portable schema is schemas/proposal.schema.json. Each proposal has schemaVersion, id, boardId, snapshotId, baseRevision and typed operations. Supported operations add notes, rectangles, decisions, ellipses, text or sections, connect and label objects, rename, and move within the grant. Batch refs can point forward to other additions. The app assigns element IDs.

Selection publication captures a fixed snapshot and persists a private grant. Replacing or revoking the grant invalidates previous IDs and resets model conversation history. Selection sharing expands a frame’s contents and owned labels, with attached outside connectors requiring explicit broader selection for moves. Snapshot exports exclude global image data.

Proposals and their candidate scenes are checked independently in the renderer and main process. The candidate validator rejects deletion, unproposed objects/changes, reordered existing objects, altered assets, wrong metadata, illegal endpoint changes and mismatched operation refs. Stale bases, revoked grants, duplicate receipts, bad geometry and unknown fields fail before commit. No-op proposals are rejected. Field allowlists and the font adapter must be rechecked when the pinned SDK changes.

## Transaction and inference

The renderer waits for active composition/dragging to finish, flushes the authorized baseline, freezes interaction and asks main to commit the candidate and receipt in one recovery checkpoint. The live scene changes once after durable acknowledgment, with immediate history capture. A checkpoint failure leaves the pending proposal, revision, live scene and undo history intact. Crashing after durable commit permits recovery with deduplication.

Ollama requests use http://127.0.0.1:11434/api/chat, installed qwen3:14b, one active job, a 16k context budget, at most 2,500 output tokens and a three-minute deadline. Redirects are rejected. The shared schema is specialized with exact request identities and an app-assigned unique proposal ID. Requests include a scoped snapshot and at most four short history messages. Cancellation aborts the request. Invalid or unavailable responses leave the editor usable. The existing Ollama server environment was reused. The app only requests the installed local model.

## Verified evidence

- 75 contract tests and 64 candidate-scene tests cover scope, references, malformed payloads, geometry, mutation deltas and permitted SDK measurements/routing.
- Packaged testing verifies every supported object kind, rename, frame references, same-frame connectors, marked/expandable previews, Dismiss, apply, single-step undo/redo, failure retry, grant revocation, receipts and delayed imports after restart.
- The real local model generated a valid note proposal while the renderer network was offline. Canvas view changes remained responsive during that request. Cancellation and an unavailable-service error were also exercised.
- Timing observations are recorded below from the final packaged run. These are individual runs, with model caching and other applications uncontrolled.

## Use in the app

1. Select objects or a section in the canvas or Outline.
2. Open Assistant and choose Publish selection.
3. Enter a request and choose Generate proposal.
4. Inspect the marked read-only preview. Expand preview provides a larger affected-area view.
5. Apply proposal or Dismiss. One undo reverses the accepted edit.

To work in this chat, export snapshot JSON and optionally a selection PNG. Attach them here with a board-edit request. Import the returned proposal JSON and approve it through the same preview. The original snapshot must remain authorized and its revision current.

## Limits and follow-up

Requests are limited to a 60,000-character scoped snapshot, 100 operations, 4,000 characters per text field and a 256 KiB proposal. Boards permit 10,000 scene elements and 5,000 durable receipts. Capacity checks happen before acknowledgment. Save As creates an independent board when a receipt limit is reached.

Model-generated placement is literal and user-reviewed. Large-board performance, manual VoiceOver/IME and physical Wi-Fi-off checks belong to the release pass. The runtime dependency audit still has nine high-severity findings. Direct stdio MCP exchange remains Milestone 3.

## Primary implementation references

The native lifecycle and shortcut routing follow the Electron APIs. [Electron app](https://www.electronjs.org/docs/latest/api/app), [Electron webContents](https://www.electronjs.org/docs/latest/api/web-contents/).

Local generation uses Ollama’s schema-formatted chat API and streamed responses. [Ollama API](https://github.com/ollama/ollama/blob/main/docs/api.md).

## Final acceptance summary

The final run passed 173 unit tests, 18 combined packaged workflow checks, seven packaged editor checks and 14 M0 regression checks. No renderer page errors or HTTP requests were observed. The measured quiet checkpoint was 1.927 seconds, continuous-edit checkpoint 9.087 seconds and real local proposal request 10.114 seconds. These are single-run observations.

Evidence files are agents/runs/m12-smoke.json, agents/runs/editor-smoke.json, agents/runs/smoke.json, agents/runs/m12-package.log and agents/runs/runtime-audit.json. Screenshots are under agents/runs/.
