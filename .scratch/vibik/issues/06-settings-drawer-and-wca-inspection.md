# 06: User Settings Drawer & Optional WCA 15s Inspection

**What to build:** Add persistent user settings stored in `${PLUGIN_DATA}` and a Settings drawer/view in the panel header for configuring show/hide behavior (`auto` vs `manual` show mode, auto-show delay, post-solve auto-hide delay down to `0s`, auto-hide-when-idle toggle) and optional **WCA 15s Inspection** (`Inspecting` **Timer State** with `+2` at 15–17 s and `DNF` beyond 17 s), plus light/dark theme polish tailored to Antigravity 2.0's narrow `aux_pane`.

**Blocked by:** 05: Panel Mode Auto-Show / Auto-Hide State Machine & Standby Screen

**Status:** done

- [x] Settings persist in `${PLUGIN_DATA}` via the sidecar HTTP API and reload automatically when the panel opens or restarts
- [x] Settings UI lets the user configure: auto-show mode (`auto` vs `manual`), auto-show delay (default `2s`), post-solve auto-hide delay (default `2.5s`, supports `0s` for instant hide), auto-hide-when-idle (`on`/`off`, default `on`), and WCA 15s inspection (`on`/`off`, default `off`)
- [x] Changing settings immediately affects **Panel Mode** transitions (e.g., `manual` mode prevents auto-show; `0s` post-solve delay hides immediately after stopping when agent is `Idle`)
- [x] When WCA 15s inspection is enabled, releasing `Spacebar` from `Idle` starts a 15-second `Inspecting` countdown; holding and releasing `Spacebar` during inspection starts `Running`, with automatic `+2` penalty between 15 s and 17 s and `DNF` past 17 s
- [x] Panel layout adapts cleanly to Antigravity 2.0 light and dark themes and remains readable without horizontal overflow at 350–450 px width
- [x] Sidecar HTTP Server seam tests verify settings persistence and validation, and Panel UI seam tests verify settings controls and WCA inspection timing/overrun rules

## Comments

- Implemented on `ticket/06-settings-and-inspection` (`e305123`) and merged into integration branch `feat/vibik` (with review fixes in `a83836a`).
