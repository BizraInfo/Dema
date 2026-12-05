#!/usr/bin/env bash
# Rollback for DEMA-ALWAYS-ON-1A (user part needs no sudo). Restores the boot exactly as before.
set -euo pipefail
U="$HOME/.config/systemd/user"
systemctl --user disable --now dema-always-on.service 2>/dev/null || true
rm -f "$U/dema-always-on.service"
for unit in bizra-urp-genesis-dema-bridge.service dema-homebase.service bizra-founder-bridge.service; do
  rm -f "$U/$unit.d/10-wait-data-mount.conf"; rmdir "$U/$unit.d" 2>/dev/null || true
done
systemctl --user daemon-reload
echo "user part rolled back. System part, if it was applied:"
echo "  sudo rm -f /etc/systemd/system/{ollama,bizra-urp-genesis-dema-bridge,dema-homebase,bizra-founder-bridge}.service.d/10-requires-data-mount.conf && sudo systemctl daemon-reload"
echo "linger, if it was enabled for this: loginctl disable-linger $USER"
echo "presence journal lines stay in ~/.dema/companion/journal.jsonl (append-only; not deleted)"
