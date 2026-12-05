#!/usr/bin/env bash
# DEMA-ALWAYS-ON-1A installer. NOT EXECUTED by Dema. It runs only after the exact candidate is
# qualified AND Mumo types:  GO DEMA-ALWAYS-ON-1A <qualified sha>
# Part A (user-level, no sudo): presence unit + /data wait drop-ins for user units.
# Part B (system-level, sudo): RequiresMountsFor=/data for system units (ollama). Separate prompt.
# Part C (optional): linger, so user units start at boot before login.
set -euo pipefail
SHA="${1:?usage: install-always-on.sh <qualified sha>}"
ROOT="${DEMA_ROOT:-$HOME/bizra-worktrees/dema-companion-voice-ux-1a}"
[ "$(git -C "$ROOT" rev-parse HEAD)" = "$SHA" ] || { echo "HEAD is not $SHA; refusing" >&2; exit 2; }
NODE="$(command -v node)"; HERE="$(cd "$(dirname "$0")" && pwd)"
U="$HOME/.config/systemd/user"; BK="$HOME/.dema/always-on-backup-$(date +%Y%m%dT%H%M%S)"; mkdir -p "$U" "$BK"
echo "backup dir: $BK"
# A1 presence unit
[ -f "$U/dema-always-on.service" ] && cp -a "$U/dema-always-on.service" "$BK/"
sed -e "s#@NODE@#$NODE#" -e "s#@DEMA_ROOT@#$ROOT#" "$HERE/user/dema-always-on.service" > "$U/dema-always-on.service"
# A2 /data wait for user units that exist in the user manager
for unit in bizra-urp-genesis-dema-bridge.service dema-homebase.service bizra-founder-bridge.service; do
  if systemctl --user cat "$unit" >/dev/null 2>&1; then
    mkdir -p "$U/$unit.d"; [ -f "$U/$unit.d/10-wait-data-mount.conf" ] && cp -a "$U/$unit.d/10-wait-data-mount.conf" "$BK/$unit.10-wait-data-mount.conf"
    cp "$HERE/user-dropins/10-wait-data-mount.conf" "$U/$unit.d/"; echo "user drop-in: $unit"
  else echo "skip (not a user unit): $unit"; fi
done
systemctl --user daemon-reload
systemctl --user enable dema-always-on.service
systemctl --user start dema-always-on.service
echo "Part A done. Part B (system, sudo) and Part C (linger) are printed below and NOT run:"
for unit in ollama.service bizra-urp-genesis-dema-bridge.service dema-homebase.service bizra-founder-bridge.service; do
  if systemctl cat "$unit" >/dev/null 2>&1; then
    echo "  sudo mkdir -p /etc/systemd/system/$unit.d && sudo cp $HERE/system-dropins/10-requires-data-mount.conf /etc/systemd/system/$unit.d/"
  fi
done
echo "  sudo systemctl daemon-reload"
echo "  loginctl enable-linger $USER   # check first: loginctl show-user $USER -p Linger"
