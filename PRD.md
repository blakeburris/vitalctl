# vitalctl — Local-First Sleep & Health Hub PRD

> Part of the **Vitalist Mafia** open-source personal-software initiative: own your hardware, own your health data, and skip mandatory hardware subscriptions.

## 1. Overview

`vitalctl` is a unified, local-first sleep and health hub for Linux (built with first-class support for [Omarchy](https://omarchy.org)), combining:

1. **Eight Sleep Pod control without an Autopilot subscription** (Phase 1 via `steipete/eightctl` + local overnight curve scheduler; Phase 2 via `throwaway31265/free-sleep` local LAN API).
2. **WHOOP historical & OpenStrap/NOOP export analytics** (ingesting official WHOOP CSV exports and optional daytime OpenStrap/NOOP exports into a local SQLite database).
3. **Customizable daily habit checklist** (90RIZE-style user-editable checklist correlated against sleep and recovery trends).
4. **Three clean client surfaces over one local daemon:**
   - **Combined Web UI + installable responsive PWA** (desktop browser, Omarchy web app, and Android/iOS mobile over Tailscale with no sideloading).
   - **Omarchy Shell top-bar plugin** (lightweight QML bar pill + click dropdown for instant bed temp control).
   - **Local MCP server** (stdio and HTTP so local AI agents can query sleep/WHOOP stats, log checklist items, and control Pod temperature).

## 2. Architecture

One local daemon (`core/`) owns the SQLite database (`health.db`), the pluggable Pod adapter, the 15-minute overnight temperature curve scheduler, the localhost HTTP API (`127.0.0.1:4789`, configurable bind for Tailscale), `status.json`, and the MCP server. Both the Web UI/PWA and the Omarchy bar plugin are thin clients talking to `core/`.

```text
vitalctl/
├── PRD.md                     # Product Requirements Document
├── README.md                  # Public docs, quickstart, Vitalist Mafia tie-in
├── demo/                      # Synthetic sample WHOOP CSVs for instant 30-second preview
├── core/                      # Local daemon (TypeScript/Bun or Node+TS) + SQLite
│   ├── db/                    # health.db schema (WHOOP, checklist, schedules, Pod logs)
│   ├── adapters/
│   │   ├── eightctl.ts        # Phase 1: shells out to steipete/eightctl
│   │   ├── freesleep.ts       # Phase 2: LAN HTTP client for Free Sleep (Pod port 3000)
│   │   └── mock.ts            # Public demo mode (no hardware required)
│   ├── scheduler.ts           # 15-min overnight curve runner (replaces Autopilot)
│   ├── mcp.ts                 # Local MCP server (stdio + HTTP) for AI agents
│   └── server.ts              # HTTP API + static PWA host + ~/Health/strap/status.json
├── web/                       # Responsive Web UI + installable PWA (React + Vite)
│   ├── public/manifest.webmanifest
│   ├── src/mattress/          # Side temp slider, Winter Warm-Up, overnight curve editor
│   ├── src/checklist/         # 90RIZE-style customizable daily habit checklist
│   └── src/biometrics/        # WHOOP archive charts + Phase 2 bed-sensor views
├── omarchy-plugin/            # Omarchy Shell QML top-bar plugin
│   └── manifest.json + BarWidget.qml + PopupCard.qml
└── install.sh                 # Installs systemd --user daemon + links Omarchy plugin
```

## 3. Phased Rollout

### Phase 1 (In Scope Now — $0 Hardware Spend)
- **`eightctl` adapter + local overnight scheduler:** Uses `steipete/eightctl` (`status`, `on`, `off`, `temp <val> --side <left|right|solo>`) with rate-limit-safe backoff. A local 15-minute scheduler executes multi-stage overnight temperature curves (for example: 9:30 PM winter pre-heat, 11:00 PM deep-sleep cool dip, 6:00 AM warm wake-up) with weekday/weekend profiles.
- **WHOOP CSV importer (`core/db/`):** Idempotently imports `physiological_cycles.csv`, `sleeps.csv`, `workouts.csv`, and `journal_entries.csv` from a configurable directory (default `~/Health/strap/whoop-export/`).
- **Combined Web UI + installable PWA (`web/`):**
  - **Mattress Control:** Power On/Off, side selector (`left` / `right` / `solo`), target temperature slider (`-100..+100` or `°F`), Winter Warm-Up preset, and visual overnight curve editor.
  - **Daily Checklist (90RIZE style):** Clean checklist (not tag chips) with customizable items that users can add, edit, reorder, or archive. Default starter items: `Magnesium`, `Honey and salt`, `Milk with sugar`, `Late caffeine`, `Traveling/hotel`, `Sex`. Logs per-day completions to SQLite and correlates them with sleep/recovery metrics.
  - **WHOOP & Sleep History:** Multi-month HRV, RHR, sleep duration/stages, workouts/strain, and checklist impact views.
  - **Responsive PWA:** Includes `manifest.webmanifest`, service worker, and mobile-first touch controls so it installs on Android/iOS over Tailscale without sideloading.
- **Omarchy Shell bar plugin (`omarchy-plugin/`):**
  - Top-bar QML pill displaying current Pod temp and state by watching `~/Health/strap/status.json` (minimal CPU).
  - Click popup with active side, `-2` / `+2` step buttons, On/Off toggle, Schedule pause/resume toggle, and an `Open Dashboard` launcher.
  - All mutations POST to `http://127.0.0.1:4789/api/pod/*`.
- **Local MCP server (`core/mcp.ts`):**
  - Exposes tools: `get_pod_status`, `set_pod_temp`, `toggle_pod_power`, `toggle_schedule`, `get_sleep_summary`, `get_whoop_trends`, `get_daily_checklist`, `set_checklist_item`.
- **Public Demo Mode (`demo/` + `mock.ts`):**
  - Ships with realistic synthetic WHOOP CSVs and a working mock Pod adapter (`VITALCTL_ADAPTER=mock`) so anyone cloning the repo can preview the full UI, checklist, scheduler, MCP server, and Omarchy plugin in 30 seconds without hardware.

### Phase 2 (Planned — Free Sleep Local Flash)
- Flip `VITALCTL_ADAPTER=freesleep` and `VITALCTL_FREESLEEP_URL=http://<pod-ip>:3000`.
- Implement full local LAN control and local piezoelectric bed-sensor ingestion (presence detection, validated heart rate, directional HRV and breathing rate) from Free Sleep's API/SQLite into `health.db`, unlocking presence auto-off and DIY Autopilot nudges with zero UI changes.

## 4. Non-Goals & Privacy Rules
- Never commit personal health exports, credentials, tokens, or `.env` files.
- Keep `eightctl` credentials strictly in `~/.config/eightctl/config.yaml` or environment variables outside the repo.
- Default bind to `127.0.0.1:4789`; allow opting into Tailscale/LAN bind via `VITALCTL_HOST` for mobile PWA access.
