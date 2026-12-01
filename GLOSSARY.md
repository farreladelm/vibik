# Vibik

Domain language for Vibik, an Antigravity companion Rubik's cube timer that appears while waiting for an AI agent and hides once the solve and agent work are both done.

## Language

**Puzzle Type**:
A category of twisty puzzle (such as 3x3, 2x2, 4x4, 3x3 OH, Pyraminx, or Skewb) that determines which **Scramble** rules and notation apply.
_Avoid_: Cube type, event, rubik type

**Scramble**:
A randomized sequence of moves generated according to the rules of a **Puzzle Type** to prepare the puzzle before a **Solve**.
_Avoid_: Acakan, shuffle, algorithm

**Solve**:
A single timed attempt at completing a **Scramble**, recording its elapsed duration and an optional **Penalty**.
_Avoid_: Attempt, run, record

**Penalty**:
An official speedcubing adjustment applied to a **Solve**, either `+2` (two seconds added) or `DNF` (Did Not Finish).
_Avoid_: Error, mistake

**Session**:
A named collection of **Solves** bound to a single **Puzzle Type** (multiple **Sessions** may exist per **Puzzle Type**, with one default **Session** each), used to track history and compute summary statistics (Best, Ao5, Ao12).
_Avoid_: History, log, bucket

**Agent Run State**:
Whether the tracked Antigravity conversation is currently **Busy** (processing a prompt or running subagents) or **Idle** (finished and awaiting user input).
_Avoid_: AI status, loading state

**Timer State**:
The lifecycle state of the active **Solve** attempt: `Idle`, `Inspecting` (optional 15s WCA countdown), `Running`, or `Post-Solve` (brief review window after stopping).
_Avoid_: Clock state, stopwatch mode

**Panel Mode**:
The visual state of the Vibik side pane: either **Active Timer** (showing **Scramble**, timer, and **Session** stats) or **Standby** (a minimal, distraction-free screen shown when both **Agent Run State** and **Timer State** are idle).
_Avoid_: Window state, visibility mode
