# Milestone 0 build record

## Scope and state

Milestone 0 is complete. The macOS arm64 canvas spike passes automated acceptance. On November 27, 2026, Kevin confirmed that physical trackpad pan, pinch, and attached arrows work on his MacBook Pro.

The source file.txt contained a saved ChatGPT sign-in page. The project requirements came from Kevin’s subsequently pasted plan in this chat.

## Device and pinned stack

- Apple Silicon arm64, 24 GiB unified memory, macOS 26.7.3, Apple Command Line Tools installed, 763 GiB free at setup.
- Project Node 24.22.3 LTS binary is installed in node_modules/.bin, with .nvmrc pinned. The existing global Node 26.13.1 remains available.
- Electron 45.5.0, Forge 8.0.1, React 19.3.1, Excalidraw 0.18.1. Exact dependency tree is in package-lock.json.
- Local Ollama qwen3:14b, 16k bounded implementation prompts and 8k classification prompts. One inference job at a time.

## Acceptance evidence

- [x] Package a local arm64 app with verified ad hoc signature.
- [x] Launch the packaged app outside the repository with Node absent from PATH.
- [x] Create the six-node synthetic bulk-discount pilot with anchored labeled arrows, a frame and bound editable note text.
- [x] Space-drag pan, two-finger-style wheel pan and pinch-style control-wheel zoom.
- [x] Repeat packaging with cached dependencies and network access restricted.
- [x] Drag the connected decision at 70% zoom and verify both arrows reroute.
- [x] Apply fixture that adds a duplicate branch and Open Questions notes and moves an existing connected node.
- [x] Verify unselected nodes remain unchanged.
- [x] Undo the full fixture once and redo once.
- [x] Save and reopen IDs, frames, text, geometry and binding references.
- [x] Export PNG with the browser network offline and inspect the exported image.
- [x] Load a packaged canvas font offline with no HTTP requests.
- [x] Reject a newer-format file while preserving its bytes and the live scene.
- [x] Seven document boundary unit tests and TypeScript checking.
- [x] Physical two-finger pan/pinch and attached-arrow check on Kevin’s trackpad, confirmed by Kevin on November 27, 2026.

See agents/runs/smoke.json, agents/runs/spike.png, agents/runs/pilot.png and sample board samples/pilot.visualboard. Build logs are under agents/runs/.

## Engine decision

Continue the spike with Excalidraw. The fixture adapter uses public conversion/newElementWith/updateScene APIs and explicit fixed-point elbow bindings. Straight generated diamond bindings normalized differently on undo. Elbow anchors preserve the tested move/apply/undo/redo flow. Geometry assertions compare at 0.1 scene-pixel precision because the SDK normalizes elbow endpoints by hundredths of a pixel. Bound-reference array order is semantically normalized for comparisons.

## Local agent results and lead corrections

Qwen generated role drafts, scaffold drafts and a fixture checker, then reviewed the final QA coverage. All 20 bounded action-classification prompts passed. The large generation timed out once. A second canvas output became repetitive and hit its token limit. Smaller generated drafts also contained semantic/API errors. The lead corrected agent roles, Forge setup, IPC, bindings and the checker, implemented and integrated the final editor, and ran the actual tests. These results support bounded supervised fixture work. They do not establish autonomous implementation reliability.

Run a configured agent with node scripts/local-agent.mjs agents/tasks/qa-review.json scripts/smoke.mjs src/board.ts. Markdown profiles are read by the runner. Suggested shell commands are logged for lead review. Markdown files are task instructions and are never executed as JavaScript.

## Limits and follow-up

Wi-Fi-radio-off observation, VoiceOver, performance profiling, Finder lifecycle, dirty-document prompts, recovery, proposal schema validation/preview, in-app Ollama and MCP exchange remain later or manual checks. The app’s automated offline test disables networking for its browser context and production main-process request policy blocks external traffic. The Mac’s Wi-Fi radio was left available for this chat.

The dependency audit reports 12 runtime findings including 9 high-severity findings in the pinned SDK’s dependency tree. The full report is agents/runs/runtime-audit.json. Remediation and a complete third-party/font notices inventory are required before distribution. This is a local synthetic-data spike.

## Reproduce

```sh
npm ci
npm run typecheck
npm test
npm run package
npm run smoke
```

npm run package creates out/Visual Workspace-darwin-arm64/Visual Workspace.app and runs the ad hoc signing verification. npm start launches the development app. The SDK fonts are packaged locally. The sample board can be opened with the app’s Open button.

## Final verification

The final packaged smoke run passed all 14 checks with zero HTTP requests. The TypeScript check and seven Vitest tests passed. The PNG was visually inspected for the pilot, moved decision, labeled branch and question notes. SDK/font cold-loading stays within packaged assets. scripts/local-font-loader.cjs replaces the pinned SDK’s unconditional CDN fallback with the same local asset base and fails the build if that fallback expression changes. Review this adapter when updating Excalidraw.

Repeat packaging succeeded in the network-restricted shell after scripts/cache-electron.mjs populated and verified a local ZIP receipt. npm run package runs cache validation and signature verification. The local cache is excluded from Git. Initial dependency setup still requires downloads.

The final local qwen QA review was lead-reviewed. Kevin subsequently confirmed the physical gesture and attached-arrow checks. The exported PNG was visually checked, local font loading was tested, and newer-format imports were already covered by the smoke test. Performance and wider security review belong to the release pass.

## November 28 continuation

Milestones 1 and 2 are implemented in the current build. Their implementation and acceptance records are agents/milestone-1.md and agents/milestone-2.md. The limitations above describe the original November 27 spike. The current packaged M0 regression suite still passes all 14 checks.
