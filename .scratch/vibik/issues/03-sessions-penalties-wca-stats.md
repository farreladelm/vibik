# 03: Multi-Session Management, Penalties & WCA Statistics

**What to build:** Support one seeded default **Session** per **Puzzle Type** plus creating, renaming, and deleting additional **Sessions** per **Puzzle Type** from the panel header; add one-click **Penalty** (`+2` / `DNF`) and delete controls for the latest **Solve**; compute and display WCA **Best**, **Ao5**, and **Ao12** statistics; and render a collapsible solve history list in the footer with per-solve deletion persisted in `${PLUGIN_DATA}`.

**Blocked by:** 01: End-to-End Tracer Bullet — Sidecar Panel with Basic 3x3 Timer & Scramble

**Status:** done

- [x] First boot seeds one default **Session** for each of the 6 **Puzzle Types**, and users can switch **Sessions** from a header selector labeled by **Puzzle Type**
- [x] Users can create a new named **Session** for any **Puzzle Type**, rename a **Session**, and delete a **Session** (preserving or re-seeding a default **Session** so a **Puzzle Type** is never left without one)
- [x] Users can toggle `+2` (+2000 ms effective duration), toggle `DNF`, or delete the most recent **Solve** from quick actions in the timer area
- [x] Footer displays accurate WCA **Best**, **Ao5** (trimmed mean dropping best and worst; `DNF` on 2+ DNFs), and **Ao12** (trimmed mean dropping best and worst; `DNF` on 2+ DNFs) for the active **Session**
- [x] Footer includes a collapsible solve history list showing recorded **Solves** with effective times/penalties and allowing deletion of individual entries
- [x] All **Session** and **Solve** mutations persist atomically in `${PLUGIN_DATA}` across restarts
- [x] Sidecar HTTP Server seam and Panel UI seam tests verify session CRUD, penalty toggling, WCA stats edge cases, and history deletion

## Comments

- Implemented on `ticket/03-sessions-penalties-stats` (`d791faa` / `c175057`) and merged into integration branch `feat/vibik`.
