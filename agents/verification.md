# Milestone verification baseline

Verified on November 28, 2026, using Kevin’s arm64 MacBook Pro and the pinned dependency tree.

| Check | Result |
| --- | --- |
| TypeScript | Passed |
| Unit tests | 173 passed |
| Packaged checks | 39 passed |
| Quiet recovery checkpoint | 1.927 seconds |
| Continuous-edit recovery checkpoint | 9.087 seconds |
| Real local proposal request | 10.114 seconds |
| Runtime audit findings | 12 total, nine high severity |

The packaged checks comprise 14 M0 regressions, seven editor checks, and 18 combined document/assistant workflow checks. They cover scoped preview and approval, undo/redo, failed-checkpoint retry, external edits, crash/restart recovery, receipt deduplication, delayed imports, local generation, cancellation, and an unavailable local service. The observed checkpoint and inference timings are individual runs with other applications and model caching uncontrolled.

The model was qwen3:14b using a 16k request context. App offline tests disable renderer networking and enforce packaged-asset requests. Main-process inference uses loopback exclusively. The Mac’s Wi-Fi radio stayed available during the chat.

Physical trackpad pan, pinch, and attached arrows were confirmed by Kevin for M0. Physical Finder double-click, hardware IME composition, VoiceOver, increased contrast, and broad large-board performance remain manual release checks.

Run the commands in the root README to regenerate reports under agents/runs/. Raw logs contain local paths and temporary profiles and remain local. The scripts, milestone records, and this summary provide the versioned acceptance evidence.
