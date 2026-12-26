#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_ID="vitalctl.pod"
PLUGIN_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/omarchy/plugins"
SYSTEMD_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
NODE_BIN="$(command -v node)"

if [[ -z "${NODE_BIN}" ]]; then
  echo "Node.js 22 or newer is required."
  exit 1
fi

echo "Installing vitalctl from ${ROOT}"
cd "${ROOT}"
npm install
node scripts/generate-demo-csv.mjs
node scripts/generate-icons.mjs
npm run build

mkdir -p "${HOME}/Health/strap" "${SYSTEMD_DIR}" "${PLUGIN_DIR}"

SERVICE_PATH="${SYSTEMD_DIR}/vitalctl.service"
cat > "${SERVICE_PATH}" <<EOF
[Unit]
Description=vitalctl local sleep and health daemon
After=network.target

[Service]
Type=simple
WorkingDirectory=${ROOT}
ExecStart=${NODE_BIN} ${ROOT}/core/dist/index.js
Restart=on-failure
RestartSec=3
Environment=VITALCTL_HOST=127.0.0.1
Environment=VITALCTL_PORT=4789
Environment=VITALCTL_ADAPTER=eightctl
Environment=VITALCTL_WHOOP_DIR=${HOME}/Health/strap/whoop-export
Environment=VITALCTL_STATUS_FILE=${HOME}/Health/strap/status.json
Environment=VITALCTL_DB=${HOME}/Health/strap/health.db

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now vitalctl.service

ln -sfn "${ROOT}/omarchy-plugin" "${PLUGIN_DIR}/${PLUGIN_ID}"

echo
echo "vitalctl is installed."
echo "Dashboard: http://127.0.0.1:4789/vitalctl"
echo "Service: systemctl --user status vitalctl"
echo "Omarchy plugin linked at ${PLUGIN_DIR}/${PLUGIN_ID}"
echo "Enable the bar widget with: omarchy plugin enable ${PLUGIN_ID}"
echo "Keep eightctl credentials in ~/.config/eightctl/config.yaml, outside this repo."
