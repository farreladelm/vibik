# 01: End-to-End Tracer Bullet — Sidecar Panel with Basic 3x3 Timer & Scramble

**What to build:** Establish the TypeScript/Node.js + Vite + Vitest project, Antigravity 2.0 plugin & sidecar manifest (`aux_pane` entrypoint per ADR-0001), local sidecar HTTP server, atomic JSON persistence under `${PLUGIN_DATA}`, offline WCA 3x3 **Scramble** generation, and a compact `aux_pane` web UI where a user can view a 3x3 **Scramble**, hold `Spacebar` (~300 ms) until ready then release to start timing, press any key (or click) to stop, and have each **Solve** persisted across server restarts.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Project builds cleanly (TypeScript typecheck + Vite bundle) and runs Vitest suites for both the Sidecar HTTP Server seam and the Panel UI seam
- [x] Antigravity 2.0 plugin and sidecar configuration declare an `aux_pane` web UI served by the local Node.js sidecar process
- [x] Sidecar HTTP server serves the bundled UI and exposes endpoints to fetch initial state, request a 3x3 WCA-standard offline **Scramble**, and record a **Solve**
- [x] Holding `Spacebar` for ~300 ms shows ready feedback, releasing transitions **Timer State** to `Running`, and pressing any key (or clicking the fallback control) stops the timer, records the **Solve**, and loads a new 3x3 **Scramble**
- [x] Recorded **Solves** persist atomically in `${PLUGIN_DATA}` and survive sidecar server restarts
- [x] Integration tests cover both testing seams (HTTP server + Panel UI) for the end-to-end 3x3 solve flow

## Comments

- Implemented on `ticket/01-tracer-bullet` (`21e7bee`) and merged into integration branch `feat/vibik`.
