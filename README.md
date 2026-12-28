# vitalctl

Local-first sleep and health hub for Linux, with first-class Omarchy support. One daemon owns Eight Sleep Pod control, WHOOP CSV history, a daily habit checklist, a responsive PWA, an Omarchy bar plugin, and a local MCP server.

Part of the Vitalist Mafia open-source personal-software initiative: own your hardware, own your health data, and skip mandatory hardware subscriptions.

## What it does

- Controls an Eight Sleep Pod through `eightctl` today, with a Free Sleep LAN adapter ready for Phase 2.
- Runs a local 15-minute overnight temperature curve with weekday and weekend profiles.
- Imports official WHOOP CSV exports into a local SQLite database.
- Tracks a customizable daily checklist and compares completions with sleep and recovery.
- Serves a dark, installable web app on desktop and on a phone over Tailscale.
- Exposes the same actions to local AI agents over MCP.

No hosted backend is required. Personal exports, databases, and credentials stay on your machine.

## Quickstart

Requirements: Node.js 22 or newer, npm, and Linux. `eightctl` is optional if you only want demo mode.

```sh
git clone <this-repo-url> vitalctl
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

## Eight Sleep with eightctl

Phase 1 talks to the Pod by calling [steipete/eightctl](https://github.com/steipete/eightctl).

1. Install `eightctl` and confirm `eightctl status` works in your shell.
2. Keep credentials in `~/.config/eightctl/config.yaml` or in `EIGHTCTL_EMAIL` and `EIGHTCTL_PASSWORD`. Do not put them in this repository.
3. Start vitalctl with the default adapter:

```sh
export VITALCTL_ADAPTER=eightctl
npm start
```

The adapter runs `status`, `on`, `off`, and `temp <val> --side <left|right|solo>` without a shell, and backs off when the cloud API rate-limits.

Default bind is `127.0.0.1:4789`. The daemon writes `~/Health/strap/status.json` for the Omarchy bar widget.

## Tailscale mobile PWA

The web UI is an installable PWA. To use it from a phone:

1. Install Tailscale on the Linux host and on the phone.
2. Bind the daemon to your specific Tailscale IP (avoid `0.0.0.0` on untrusted Wi-Fi networks):

```sh
export VITALCTL_HOST="$(tailscale ip -4)"
export VITALCTL_PORT=4789
npm start
```

3. On the phone, open `http://<tailscale-ip>:4789/vitalctl`.
4. Use the browser menu to Add to Home Screen.

Keep this bind on a private Tailscale address. The API has no login because it is a local-first tool, and cross-origin requests from untrusted websites are blocked by default.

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

Place the official export files in `~/Health/strap/whoop-export/`:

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

`install.sh` links `omarchy-plugin/` into `~/.config/omarchy/plugins/vitalctl.pod`. The bar pill reads `status.json`, shows the vitalctl brand icon, and stays cheap. The click card can nudge temperature, toggle power, pause the overnight curve, and open the dashboard at `/vitalctl`.

## Phase 2: Free Sleep

Phase 2 swaps the cloud CLI for local Pod control:

```sh
export VITALCTL_ADAPTER=freesleep
export VITALCTL_FREESLEEP_URL=http://<pod-ip>:3000
```

The Free Sleep adapter already implements the same Pod interface over the LAN HTTP API. Later work will ingest local bed-sensor presence, heart rate, HRV, and breathing rate into `health.db` without UI changes.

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
