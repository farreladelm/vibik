# Vibik

Companion Rubik's cube timer sidecar plugin for **Antigravity**. Vibik appears in the side pane while an Antigravity agent is working and returns to a calm Standby screen once both the agent run and your active solve finish.

## Requirements

- **Antigravity App** (supports sidecar auxiliary panes)
- **Node.js 20+**

## Installation

Install directly from GitHub with the Antigravity CLI (pre-built runtime assets are included, so no `npm install` or build step is required):

```bash
agy plugin install https://github.com/farreladelm/vibik
```

### Manual Installation

Clone this repository into your global Antigravity plugins folder (or `<workspace>/.agents/plugins/vibik` for a single workspace):

```bash
git clone https://github.com/farreladelm/vibik.git ~/.gemini/config/plugins/vibik
```

On Windows (PowerShell):

```powershell
git clone https://github.com/farreladelm/vibik.git "$env:USERPROFILE\.gemini\config\plugins\vibik"
```

### Enabling the Sidecar

Make sure the `vibik` plugin and its `vibik/vibik` sidecar are enabled in Antigravity (via the Customizations/Sidecars UI or under `"sidecars"` in `~/.gemini/config/config.json`):

```json
{
  "sidecars": {
    "vibik/vibik": {
      "enabled": true
    }
  }
}
```

## Features

- **Automatic Agent Wait Integration**: Uses Antigravity `PreInvocation` and `Stop` lifecycle hooks (with `ConversationService` fallback) to switch between **Active Timer** when the agent is busy and **Standby** when idle.
- **Offline WCA Scrambles**: Powered locally for `3x3`, `2x2`, `4x4`, `3x3 OH`, `Pyraminx`, and `Skewb`.
- **Speedcubing Timer**: Hold-to-ready `Space` bar (or touch/pointer hold), optional 15-second WCA inspection countdown, and `+2` / `DNF` penalties.
- **Sessions & Statistics**: Multiple named sessions per puzzle type with persistent solve history, Best, Ao5, and Ao12 calculations.
- **Configurable Panel Behavior**: Customize Auto/Manual mode, auto-show delay, post-solve review delay, auto-hide when idle, and WCA inspection from the Settings drawer.

## Development

```bash
npm install
npm run typecheck
npm run build
npm test
```

Running `npm run build` bundles the server (including `scrambow`) into `dist/server/index.js` and builds the client into `dist/client/`. Always run `npm run build` before committing changes so the distributed plugin remains zero-install for users.
