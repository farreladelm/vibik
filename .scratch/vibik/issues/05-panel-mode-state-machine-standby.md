# 05: Panel Mode Auto-Show / Auto-Hide State Machine & Standby Screen

**What to build:** Implement the full **Panel Mode** (`Active Timer` ↔ `Standby`) automation inside the `aux_pane` UI: a distraction-free `Standby` screen with a manual *"Open Timer"* button, automatic show after the auto-show delay when **Agent Run State** becomes `Busy`, immediate auto-hide when the agent finishes while **Timer State** is `Idle`, staying visible mid-solve when the agent finishes early, a `Post-Solve` grace period (default 2.5 s) that pauses on pointer hover or penalty/delete interaction before returning to `Standby`, immediate next **Scramble** when a **Solve** finishes while the agent is still `Busy`, no keyboard focus stealing on automatic transitions, and a header **Snooze** toggle.

**Blocked by:** 04: Hybrid Agent Run State Tracking (Hooks + ConversationService Fallback)

**Status:** ready-for-agent

- [ ] When **Agent Run State** becomes `Busy` in `Standby`, **Panel Mode** transitions to `Active Timer` after the auto-show delay (default 2 s) without stealing keyboard focus from Antigravity
- [ ] If **Agent Run State** returns to `Idle` before the auto-show delay elapses, the pending transition is cancelled and the panel remains in `Standby`
- [ ] If **Agent Run State** becomes `Idle` while **Timer State** is `Idle` (and auto-hide-when-idle is enabled and the user did not manually open the timer for this idle cycle), **Panel Mode** immediately transitions to `Standby`
- [ ] If **Agent Run State** becomes `Idle` while **Timer State** is `Running` or `Inspecting`, **Panel Mode** stays in `Active Timer` until the user stops the **Solve**, then enters `Post-Solve` and transitions to `Standby` after the post-solve delay (default 2.5 s)
- [ ] Hovering over the panel or interacting with `+2` / `DNF` / delete / settings controls pauses the `Post-Solve` auto-hide countdown and resumes it when interaction ends
- [ ] Stopping a **Solve** while **Agent Run State** is still `Busy` keeps **Panel Mode** in `Active Timer` and immediately loads a new **Scramble**
- [ ] `Standby` screen shows a calm "Agent done" message and a manual *"Open Timer"* button; header **Snooze** toggle suppresses automatic `Standby` → `Active Timer` transitions until un-snoozed
- [ ] Panel UI seam tests with fake timers cover every state transition and edge case listed above
