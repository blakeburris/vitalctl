<p align="center">
  <img src="docs/social-card.png" alt="vitalctl — Sleep control, local-first" width="840" />
</p>

# vitalctl

Local-first sleep and health hub for Linux, with first-class [Omarchy](https://omarchy.org) support. One daemon owns Eight Sleep Pod control, WHOOP CSV/ZIP history, a daily habit checklist, a responsive mobile PWA, an Omarchy top-bar control center, and a local MCP server.

Part of the Vitalist Mafia open-source personal-software initiative: own your hardware, own your health data, and step off mandatory hardware subscriptions.

## What this replaces

| Paid / Cloud Feature | Local `vitalctl` Replacement | Current Status |
| --- | --- | --- |
| Eight Sleep Autopilot schedules | Local 15-minute overnight temperature curves (weekday/weekend, draggable curve editor, 1-click presets, activity logs) | Works today via `eightctl`; Free Sleep LAN adapter untested on real hardware |
| Eight Sleep mobile remote | Dark installable PWA over Tailscale + native Omarchy top-bar scroll/popup control | Works today |
| WHOOP cloud history & journal insights | Local SQLite store (`health.db`) with CSV/ZIP drag-and-drop import, 30-day baselines, physiology stability, and habit correlations | Works today via official WHOOP exports |
| Proprietary AI coaching | Local MCP server (`stdio` + HTTP JSON-RPC) for Claude, Codex, or any local agent | Works today |

## What it does

- **Mattress control:** Tactile thermal rail (`-100` to `+100` with `°F` mapping), dual-zone status chips, draggable overnight curve editor with `"Now"` marker and live preset previews (`Winter Warm-Up`, `Summer Deep Cool`, `Athlete Recovery`), and a Pod activity drawer that flags missed/failed stages.
- **Biometrics intelligence:** Imports official WHOOP CSV or ZIP exports into local SQLite, with synced cross-chart hover (`HRV/RHR`, `Sleep Stages`, `Recovery/Strain`), 30-day personal baseline bands, Physiology Stability card, and ranked diverging Habit Impact bars.
- **Daily ritual:** Customizable daily checklist with 30-day interactive consistency heatmap, WHOOP `journal_entries` auto-correlation, and an after-8 PM Bedtime Bridge strip on the Mattress view.
- **Omarchy Control Center:** Top-bar pill tinted by thermal state (`-35 · 73°`), mouse-wheel `±2` nudge with debounce, stale/offline warning indicator, and a native `PopupCard` with thermal slider, side switcher, next-stage preview, WHOOP glance, and 1-click checklist toggles.
- **Local MCP server:** Exposes Pod controls, sleep summaries, trends, and checklist state to local AI agents over `stdio` or HTTP.

No hosted backend is required. Personal exports, databases, and credentials stay on your machine.

## Quickstart

Requirements: Node.js 22 or newer, npm, and Linux. `eightctl` is optional if you only want demo mode.

```sh
git clone https://github.com/blakeburris/vitalctl.git
cd vitalctl
npm install
npm run build
npm start
```

Open [http://127.0.0.1:4789/vitalctl](http://127.0.0.1:4789/vitalctl). `/` redirects there, and the older `/mattress`, `/checklist`, and `/biometrics` paths redirect to the matching `/vitalctl` routes.

For a full install with a user systemd service and the Omarchy plugin:

```sh
./install.sh
```

## 30-second demo mode

Demo mode needs no Pod, no WHOOP account, and no personal files. It loads synthetic CSV history and a simulated mattress.

```sh
npm install
npm run demo
```

Then open [http://127.0.0.1:4789/vitalctl](http://127.0.0.1:4789/vitalctl). The mock adapter accepts power, temperature, side, schedule, checklist, and MCP actions.

Demo data lives in `demo/` and contains no real user records.

## Eight Sleep adapters & honest hardware caveats

### Phase 1: `eightctl` (default)

Phase 1 talks to your Pod through [steipete/eightctl](https://github.com/steipete/eightctl).

> **Important caveat:** `eightctl` relies on **Eight Sleep's undocumented cloud API**. It can rate-limit, expire sessions, or break if Eight Sleep changes their private endpoints. It is a pragmatic bridge while you keep using stock Pod firmware, not a guaranteed vendor-supported contract.

1. Install `eightctl` and confirm `eightctl status` works in your shell.
2. Keep credentials in `~/.config/eightctl/config.yaml` or in `EIGHTCTL_EMAIL` and `EIGHTCTL_PASSWORD`. Do not put them in this repository.
3. Start `vitalctl` with the default adapter:

```sh
export VITALCTL_ADAPTER=eightctl
npm start
```

The adapter runs `status`, `on`, `off`, and `temp <val> --side <left|right|solo>` without a shell, and backs off when the cloud API rate-limits.

Default bind is `127.0.0.1:4789`. The daemon writes `~/Health/strap/status.json` for the Omarchy bar widget.

### Phase 2: Free Sleep (local LAN)

[Free Sleep](https://github.com/throwaway31265/free-sleep) is the truly local, cloud-free route for jailbroken Eight Sleep Pods:

```sh
export VITALCTL_ADAPTER=freesleep
export VITALCTL_FREESLEEP_URL=http://<pod-ip>:3000
```

> **Status note:** The Free Sleep LAN adapter implements the same Pod interface in `core/src/adapters/freesleep.ts`, but **has not yet been tested against a real Pod in this repository**. Treat it as experimental until verified on your hardware.

## Tailscale mobile PWA

The web UI is an installable PWA with a mobile bottom tab bar (`Mattress | Checklist | Biometrics`). To use it from a phone:

1. Install Tailscale on the Linux host and on the phone.
2. Bind the daemon to your specific Tailscale IP (avoid `0.0.0.0` on untrusted Wi-Fi networks):

```sh
export VITALCTL_HOST="$(tailscale ip -4)"
export VITALCTL_PORT=4789
npm start
```

3. On the phone, open `http://<tailscale-ip>:4789/vitalctl`.
4. Use the browser menu to **Add to Home Screen**.

Keep this bind on a private Tailscale address. The API currently has no login because it is designed as a localhost/Tailscale personal daemon; cross-origin requests from untrusted browser origins are blocked by default.

## Local MCP server

Stdio transport, for clients that launch a command:

```sh
node core/dist/mcp-stdio.js
```

HTTP JSON-RPC is also available on the daemon at `http://127.0.0.1:4789/mcp`. SSE keepalive is at `/mcp/sse`.

Tools:

- `get_pod_status`
- `set_pod_temp`
- `toggle_pod_power`
- `toggle_schedule`
- `get_sleep_summary`
- `get_whoop_trends`
- `get_daily_checklist`
- `set_checklist_item`

Example Claude Desktop or Cursor config:

```json
{
  "mcpServers": {
    "vitalctl": {
      "command": "node",
      "args": ["/absolute/path/to/vitalctl/core/dist/mcp-stdio.js"]
    }
  }
}
```

## WHOOP import

Drag and drop your official WHOOP export `.zip` or `.csv` files directly into the **Biometrics** tab, or place them in `~/Health/strap/whoop-export/`:

- `physiological_cycles.csv`
- `sleeps.csv`
- `workouts.csv`
- `journal_entries.csv`

The importer is idempotent. Override the directory with `VITALCTL_WHOOP_DIR`. In demo mode, missing exports fall back to `demo/`.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITALCTL_HOST` | `127.0.0.1` | HTTP bind address |
| `VITALCTL_PORT` | `4789` | HTTP port |
| `VITALCTL_ADAPTER` | `eightctl` | `eightctl`, `mock`, or `freesleep` |
| `VITALCTL_WHOOP_DIR` | `~/Health/strap/whoop-export/` | WHOOP CSV directory |
| `VITALCTL_STATUS_FILE` | `~/Health/strap/status.json` | Bar widget status file |
| `VITALCTL_DB` | `~/Health/strap/health.db` | SQLite database |
| `VITALCTL_FREESLEEP_URL` | `http://pod-ip:3000` | Free Sleep LAN URL |
| `VITALCTL_CORS_ORIGINS` | unset | Optional comma-separated extra allowed CORS origins |
| `VITALCTL_DEMO` | unset | Demo mode with mock Pod and sample CSVs |

## Omarchy plugin

`install.sh` links `omarchy-plugin/` into `~/.config/omarchy/plugins/vitalctl.pod`. The bar pill reads `status.json`, tints by thermal state, supports scroll-wheel `±2` nudging, and warns if `status.json` goes stale or the Pod reports an error. Clicking opens a native Omarchy `PopupCard` with thermal slider, side switcher, next-stage preview, WHOOP recovery/HRV glance, and tonight's remaining checklist items.

## Development

```sh
npm install
npm test
npm run build
```

Core tests cover the WHOOP importer, overnight scheduler, checklist CRUD and correlations, mock adapter, HTTP API, and MCP handlers.

## Privacy

Do not commit WHOOP exports, `health.db`, `.env` files, or Eight Sleep credentials. `.gitignore` already excludes those paths.

## Vitalist Mafia

vitalctl is a small piece of the Vitalist Mafia open-source personal-software initiative. The idea is simple: personal tools should be forkable, local, and understandable. If this hub does not match your hardware or habits, fork it and build the version that does. Share the useful parts. Keep your own data.

## License

MIT
