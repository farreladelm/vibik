# 02: Multi-Puzzle WCA Scrambles & Next/Copy Controls

**What to build:** Extend the offline WCA **Scramble** service and panel UI to support all 6 v1 **Puzzle Types** (`3x3`, `2x2`, `4x4`, `3x3 OH`, `Pyraminx`, and `Skewb`) behind a modular puzzle registry, and add *Next Scramble* and *Copy* actions in the panel's scramble area (without any 2D preview).

**Blocked by:** 01: End-to-End Tracer Bullet — Sidecar Panel with Basic 3x3 Timer & Scramble

**Status:** done

- [x] Scramble service generates valid, offline WCA-standard **Scrambles** for all 6 v1 **Puzzle Types** (`3x3`, `2x2`, `4x4`, `3x3 OH`, `Pyraminx`, `Skewb`) with no network calls
- [x] Switching the active **Puzzle Type** updates the displayed **Scramble** to match that **Puzzle Type**
- [x] Clicking *Next Scramble* fetches and displays a fresh **Scramble** for the active **Puzzle Type**
- [x] Clicking *Copy* copies the current **Scramble** text to the clipboard with brief visual confirmation
- [x] Scramble area displays text cleanly within a 350–450 px wide `aux_pane` with no 2D/3D preview
- [x] Sidecar HTTP Server seam tests verify scramble generation for all 6 **Puzzle Types**, and Panel UI seam tests verify *Next* and *Copy* interactions

## Comments

- Implemented on `ticket/02-multi-puzzle-scrambles` (`e96c75b`) and merged into integration branch `feat/vibik`.
