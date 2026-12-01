# 04: Hybrid Agent Run State Tracking (Hooks + ConversationService Fallback)

**What to build:** Wire Antigravity lifecycle hooks (`PreInvocation` and `Stop` with `fullyIdle`) via `hooks.json` with a fast, fail-open command script posting events to the sidecar; track **Agent Run State** (`Busy` | `Idle`) per triggering `conversationId`; reconcile state via Antigravity's local `ConversationService` (`RUN_STATE_RUNNING` / `RUN_STATE_IDLE`) as a fallback; stream real-time updates over SSE to the panel UI; and display the live **Agent Run State** badge in the panel header.

**Blocked by:** 01: End-to-End Tracer Bullet — Sidecar Panel with Basic 3x3 Timer & Scramble

**Status:** ready-for-agent

- [ ] Plugin `hooks.json` configures `PreInvocation` and `Stop` command hooks that forward `conversationId`, hook event name, and `fullyIdle` to the local sidecar with a short HTTP timeout (< 500 ms)
- [ ] Hook command always exits `0` and outputs `{}` on stdout even when the sidecar is unreachable, so it never blocks or breaks the agent loop
- [ ] Sidecar tracks the triggering `conversationId` and transitions **Agent Run State** to `Busy` on `PreInvocation` and to `Idle` only when `Stop` reports `fullyIdle: true` for that conversation
- [ ] Sidecar periodically reconciles **Agent Run State** against `ConversationService` (using `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN`) so missed hooks, mid-run panel opens, or user cancellations converge to the true state
- [ ] Sidecar broadcasts **Agent Run State** transitions over SSE to connected panel clients, and the panel header displays a live `Busy` / `Idle` status badge
- [ ] Sidecar HTTP Server seam tests verify hook ingestion, per-`conversationId` filtering, `fullyIdle: false` handling, `ConversationService` fallback reconciliation, and SSE delivery; Panel UI seam tests verify live badge updates
