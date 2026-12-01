# Vibik — Antigravity Rubik's Cube Timer Sidecar Plugin

Status: ready-for-agent

## Problem Statement

While developing with Antigravity 2.0, developers frequently wait seconds to minutes while an AI agent thinks, runs tools, or orchestrates subagents. Checking a phone or switching to an external browser tab breaks flow, and using an ordinary speedcubing timer creates friction when the agent finishes: either the developer misses that the agent is done, or the timer stays visually competing for attention once the solve is finished. Developers who cube during AI wait times want a compact, puzzle-aware timer right inside Antigravity that appears while the agent works, stays out of their way during an active solve even if the agent finishes early, and steps back into a calm distraction-free state as soon as both the solve and the agent are done.

## Solution

Vibik is a native Antigravity 2.0 Sidecar UI Plugin rendered in the `aux_pane`. It combines a lightweight local Node.js/TypeScript sidecar server, Antigravity lifecycle hooks (`PreInvocation` and `Stop`) with `ConversationService` fallback verification, and a compact web UI tailored for the narrow side pane.

When the tracked conversation's **Agent Run State** becomes `Busy`, Vibik transitions its **Panel Mode** from `Standby` to `Active Timer` after a configurable delay, showing an offline WCA-standard **Scramble** for the active **Session** and **Puzzle Type**. If the **Agent Run State** becomes `Idle` while the **Timer State** is `Running` or `Inspecting`, the timer remains visible until the user stops the **Solve**, holds briefly during the `Post-Solve` review window (default 2.5 seconds, paused while hovering or applying a **Penalty**), and then automatically returns **Panel Mode** to `Standby` so focus shifts cleanly back to the Antigravity chat. All **Sessions**, **Solves**, **Penalties**, and user settings persist locally in `${PLUGIN_DATA}`.

## User Stories

1. As a developer using Antigravity 2.0, I want to open Vibik as a native sidecar panel in the `aux_pane`, so that I can use a Rubik's cube timer without installing or managing a separate desktop application.
2. As a developer waiting on an AI agent, I want **Panel Mode** to automatically transition from `Standby` to `Active Timer` after a configurable auto-show delay (default 2 seconds) when **Agent Run State** becomes `Busy`, so that the timer appears for real waits without flickering on fast responses.
3. As a developer who is not in the mood to cube, I want to snooze auto-show from the panel header or switch to manual-only mode in settings, so that Vibik does not distract me when I want to watch the agent's output.
4. As a developer, I want Vibik not to steal keyboard focus from the Antigravity chat when transitioning to `Active Timer`, so that I am never interrupted while typing or scrolling.
5. As a developer, I want **Panel Mode** to immediately return to `Standby` when **Agent Run State** becomes `Idle` while **Timer State** is still `Idle` (when auto-hide-when-idle is enabled), so that my focus returns straight to the agent if I never started a **Solve**.
6. As a cuber mid-solve, I want **Panel Mode** to stay in `Active Timer` when **Agent Run State** becomes `Idle` while **Timer State** is `Inspecting` or `Running`, so that I can finish my **Solve** without interruption.
7. As a cuber who just stopped a **Solve** after the agent already finished, I want **Panel Mode** to hold in `Post-Solve` for a configurable grace period (default 2.5 seconds, configurable down to 0 seconds) before returning to `Standby`, so that I can see my recorded time before the timer clears.
8. As a cuber reviewing a just-finished **Solve**, I want the `Post-Solve` auto-hide countdown to pause while my mouse hovers over the panel or while I am toggling a **Penalty** (`+2` / `DNF`) or deleting the **Solve**, so that the panel does not disappear while I am interacting with it.
9. As a cuber who finishes a **Solve** while **Agent Run State** is still `Busy`, I want **Panel Mode** to remain in `Active Timer` and immediately display a fresh **Scramble**, so that I can start another **Solve** while continuing to wait.
10. As a developer looking at the `Standby` screen, I want to see a calm, distraction-free message indicating the agent is done along with a manual "Open Timer" button, so that my eyes naturally return to the chat while still letting me practice manually whenever I want.
11. As a developer running multiple conversations or subagents, I want Vibik to track the **Agent Run State** of the conversation that triggered it and wait until `fullyIdle` is true on `Stop`, so that background subagents completing mid-turn do not prematurely hide the timer.
12. As a developer who opens the Vibik side pane mid-turn or cancels an agent turn unexpectedly, I want Vibik to reconcile **Agent Run State** via `ConversationService` as a fallback, so that the panel never gets stuck in the wrong state if a hook event was missed.
13. As a cuber, I want to switch between 6 supported **Puzzle Types** in v1 (`3x3`, `2x2`, `4x4`, `3x3 OH`, `Pyraminx`, and `Skewb`), so that I can practice my preferred events during coding breaks.
14. As a cuber, I want every **Scramble** to be generated offline using WCA-standard random-state / WCA-compliant rules matching the active **Puzzle Type** (without a 2D preview), so that scrambles are fair, readable in a narrow side pane, and work without internet access.
15. As a cuber, I want buttons to request the next **Scramble** or copy the current **Scramble** text, so that I can skip an unwanted scramble or share a good one.
16. As a cuber, I want each **Puzzle Type** to have one default **Session** out of the box and also support creating, renaming, and deleting additional **Sessions** for the same **Puzzle Type**, so that daily switching is one click while still allowing separate practice sessions.
17. As a cuber, I want to start the timer by holding `Spacebar` for ~300 ms until the visual ready indicator turns green and releasing, and stop the timer by pressing any key (with click/tap fallback), so that timing feels authentic to speedcubing timers like csTimer.
18. As a cuber, I want an optional WCA 15-second inspection countdown (`Inspecting` state, off by default in settings), so that I can practice competition-style inspection when desired.
19. As a cuber, I want quick actions on my most recent **Solve** to toggle `+2`, toggle `DNF`, or delete the **Solve**, so that I can correct penalties or accidental stops in one click.
20. As a cuber, I want to see compact summary statistics (**Best**, **Ao5**, **Ao12**) for the active **Session** and expand a collapsible list of past **Solves** (with the ability to delete individual entries), so that I can track progress without crowding the narrow `aux_pane`.
21. As a cuber, I want all **Sessions**, **Solves**, **Penalties**, and user settings to persist locally across Antigravity restarts and iframe reloads, so that I never lose my times or preferences.
22. As a developer customizing my workflow, I want a Settings drawer/view inside the panel to configure auto-show mode (`auto` vs `manual`), auto-show delay, post-solve auto-hide delay, auto-hide-when-idle toggle, and WCA 15s inspection toggle, so that Vibik matches my exact focus preferences.
23. As a developer using Antigravity 2.0 in light or dark mode, I want the panel styling to respect Antigravity's visual theme and fit comfortably inside a ~350–450 px wide `aux_pane`, so that Vibik feels like a native part of the app.

## Implementation Decisions

- **Architectural Shape (ADR-0001)**: Vibik is packaged as an Antigravity 2.0 Plugin containing a Sidecar UI (`aux_pane` entrypoint) and lifecycle hooks. Because `aux_pane` has no programmatic close/open API, "hiding" is implemented visually inside the sidecar web app via **Panel Mode** (`Active Timer` vs `Standby`).
- **Module Boundaries**:
  - **Plugin & Hooks Adapter**: Declares the plugin manifest, sidecar configuration (`has_web_ui: true`, `SIDECAR_UI_ENTRYPOINT_AUX_PANE`), and lightweight command hooks for `PreInvocation` and `Stop`. Each hook posts a minimal JSON event (`conversationId`, `event`, `fullyIdle`) to the local sidecar HTTP server with a short timeout and fails open (always returning `{}` so hooks never block or break the agent loop).
  - **Agent State Tracker**: Maintains the tracked `conversationId` and **Agent Run State** (`Busy` | `Idle`). Processes incoming hook events immediately and periodically reconciles against Antigravity's local `ConversationService` (`GetConversation` / `ListConversations` `runState`) using `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN` as a fallback when a hook is missed or the panel opens mid-run. Broadcasts state changes to connected UI clients via Server-Sent Events (SSE).
  - **Scramble Service**: Wraps an offline WCA-standard JavaScript/TypeScript scramble library (such as `cubing` or `scrambow`, bundled locally with no network calls) behind a modular **Puzzle Type** registry supporting `3x3`, `2x2`, `4x4`, `3x3 OH`, `Pyraminx`, and `Skewb`. Adding future WCA events only requires registering a new puzzle entry.
  - **Session & Persistence Store**: Manages **Sessions**, **Solves**, **Penalties**, and **Settings** in a local JSON data store under `${PLUGIN_DATA}` using atomic writes (write-to-temp + rename) so reloads or crashes cannot corrupt data. Seeds one default **Session** per **Puzzle Type** on first boot; prevents deleting the last remaining **Session** for a **Puzzle Type** (or re-seeds a default). Computes WCA-accurate **Best**, **Ao5** (trimmed mean dropping best & worst, `DNF` if 2+ DNFs), and **Ao12** (trimmed mean dropping best & worst, `DNF` if 2+ DNFs) with `+2` adding 2000 ms to effective duration.
  - **Sidecar HTTP Server**: Serves the bundled Vite frontend static assets and exposes a clean REST + SSE API for agent state, session CRUD, solve recording/penalty/deletion, scramble generation, and settings updates.
  - **Panel UI & State Machine**: A compact, single-column TypeScript + Vite web application designed for ~350–450 px width with four sections:
    1. **Header**: **Session** selector grouped/labeled by **Puzzle Type** (with inline create/rename/delete controls), **Agent Run State** badge, **Snooze** toggle, and **Settings** toggle.
    2. **Scramble Area**: Readable scramble text with *Next* and *Copy* buttons (no 2D preview).
    3. **Timer Area**: Large monospace readout with hold-to-ready color feedback (~300 ms `Spacebar` hold → green ready → release to start; any key to stop; click/tap fallback), optional 15 s WCA inspection countdown (`Inspecting` state with `+2` / `DNF` inspection overrun rules), and quick **+2 / DNF / Delete** controls for the last **Solve**.
    4. **Footer**: Compact **Best / Ao5 / Ao12** strip and collapsible solve history list.
  - **Panel Mode Transition Rules**:
    - `Standby` → `Active Timer`: Triggered automatically after `autoShowDelayMs` (default 2000 ms) when **Agent Run State** becomes `Busy` (unless snoozed or `showMode === "manual"`), or immediately when the user clicks "Open Timer" on the `Standby` screen.
    - `Active Timer` → `Standby`:
      - If **Agent Run State** becomes `Idle` while **Timer State** is `Idle` and `autoHideWhenIdle` is enabled (and not manually opened/pinned for this idle cycle), transition immediately to `Standby`.
      - If **Agent Run State** becomes `Idle` while **Timer State** is `Inspecting` or `Running`, remain in `Active Timer` until the user stops the **Solve**, then enter `Post-Solve` and schedule transition to `Standby` after `postSolveDelayMs` (default 2500 ms; 0 ms = immediate). Pause the countdown while the pointer hovers over the panel or while the user is interacting with penalty/delete/settings controls; resume once unhovered/done.
      - If a **Solve** stops while **Agent Run State** is still `Busy`, remain in `Active Timer`, record the **Solve**, and immediately load a new **Scramble**.

## Testing Decisions

- **Testing Philosophy**: Tests must exercise external behavior through the highest practical seams rather than asserting on private helpers or internal implementation details. A good test simulates real HTTP/SSE interactions or real user keyboard/pointer interactions and asserts on observable state, persistence, and UI output.
- **Approved Testing Seams**:
  1. **Sidecar HTTP Server Seam**: Spin up the real sidecar HTTP server backed by a temporary `${PLUGIN_DATA}` directory, an injected `ConversationService` stub, and a controllable clock/SSE stream. Verify hook ingestion (`PreInvocation`, `Stop` + `fullyIdle`), per-`conversationId` tracking, `ConversationService` fallback reconciliation, **Session** CRUD, **Solve** recording, **Penalty** (`+2`/`DNF`) updates, WCA stats (`Best`, `Ao5`, `Ao12`), JSON persistence across restarts, and offline WCA **Scramble** generation for all 6 **Puzzle Types**.
  2. **Panel UI Seam**: Render the real `aux_pane` web app in a DOM test harness (Vitest + Testing Library + fake timers) connected to a stubbed sidecar client / SSE stream. Verify keyboard hold-to-start / any-key-to-stop, optional WCA inspection, **Panel Mode** transitions (`Active Timer` ↔ `Standby`) across all delay/hover/snooze/manual edge cases, **Session** switching, **Scramble** next/copy, **Penalty** quick actions, and collapsible history.
- **Prior Art**: Greenfield repository; Vitest will be established as the single test runner for both seams.

## Out of Scope

- Floating OS-level desktop overlay windows (Tauri/Electron) and global OS-level hotkeys (explicitly rejected in ADR-0001).
- Antigravity IDE (VS Code extension) and Antigravity CLI (`agy`) UI surfaces in v1.
- 2D/3D scramble visualization previews.
- Additional WCA puzzles beyond the 6 v1 **Puzzle Types** (`5x5`–`7x7`, Megaminx, Square-1, Clock, Blindfolded, etc.).
- Trend charts, session import/export (CSV/JSON/csTimer format), multi-phase/split timers, Bluetooth smart cube integration, and cloud sync.

## Further Notes

- Hook commands in `hooks.json` run synchronously in Antigravity's agent loop; the hook script must use a very short HTTP timeout (e.g., < 500 ms) and always exit `0` with `{}` on stdout even if the sidecar is not running, so Vibik can never slow down or block the agent.
- Domain terms throughout implementation, tests, and UI copy must stay aligned with `GLOSSARY.md` and `docs/adr/0001-sidecar-aux-pane-over-floating-window.md`.
