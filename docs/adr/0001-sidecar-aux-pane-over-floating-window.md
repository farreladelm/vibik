# Use an Antigravity 2.0 Sidecar (`aux_pane`) instead of a floating desktop window

We chose to build Vibik as a native Antigravity 2.0 Sidecar UI Plugin rendered in the `aux_pane` rather than a standalone always-on-top desktop overlay window (e.g., Tauri or Electron). Antigravity 2.0's `aux_pane` does not expose a programmatic API to open or close the side pane tab itself, so we accept keeping the tab open and instead control visual show/hide *inside* the panel's own UI to avoid shipping and managing a separate desktop application.

## Considered Options

- **Antigravity Plugin + Floating Mini Window**: Enables true OS-level auto-show and auto-hide over Antigravity, but requires building, packaging, and running a separate desktop window app outside Antigravity.
- **Native Sidecar UI Plugin (`aux_pane`)** *(chosen)*: Lives directly inside Antigravity 2.0 with zero extra desktop app installation and direct access to Antigravity's environment and theme; simulates auto-hide visually inside the panel when idle.

## Consequences

- The user opens the Vibik side pane tab once in Antigravity 2.0; Vibik cannot physically close the tab, so "hiding" means transitioning the panel content into a minimal, distraction-free standby state when both the **Agent Run State** and **Timer State** are idle.
- Global OS-level hotkeys and window position/always-on-top settings no longer apply because the panel is hosted inside Antigravity's layout.
