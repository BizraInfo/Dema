# DEMA Always-On Presence 1A: design (built on the branch, NOT installed)

Mumo, 01:39 GST Sun 6 Dec: "most importantly it connects to the local space kernel and wakes up when the device powers on, it doesn't wait for me to activate her."
Tags: V verified, D from a record, A inference, U unknown.

## 1. The local space kernel on Node0
| Part | What it is | Endpoint | Autostart today | Reads /data |
|---|---|---|---|---|
| Genesis / URP-0 bridge | Authoritative human and realm state (journal replay on every GET) | 127.0.0.1:4301 `/readyz`, `/api/realm` | systemd **user** unit `bizra-urp-genesis-dema-bridge.service`, `After=default.target`, no /data ordering (V, reconcile) | yes |
| dema-homebase | Local home UI | :3000 | user unit, enabled (V); started 23:13:09 before /data (V, reconcile) | yes |
| bizra-founder-bridge | Founder bridge | — | user unit, enabled (V); started 23:13:09 before /data (V, reconcile) | yes |
| Brain | llama.cpp `llama serve`, Gemma4-12B + mmproj + MTP draft | 127.0.0.1:8080 `/health` | user unit `llama-gemma4-12b.service` (V) | no |
| Ollama | Secondary model runtime | :11434 | system `ollama.service`, 24 restarts before /data mounted (V, reconcile) | yes (/data/ollama) |
| Linger | Whether user units start at boot without a login | — | **`Linger=yes` already** (V, `loginctl show-user`, 02:50 GST Dec 6): user units start at power-on before login | — |

## 2. The presence daemon
- `scripts/companion/dema-always-on.mjs` (I/O) over `packages/core/src/dema-always-on.js` (pure; separate from the existing DEMA-PRESENCE-1A avatar module).
- Wait: it polls the mount table for /data, the bridge `/readyz` and llama `/health` (up to 15 min, every 5 s). It never reads boot banners. A user manager cannot order on the system `data.mount`, so the daemon waits in-process.
- Wake: it appends one `presence_woke` entry to `~/.dema/companion/journal.jsonl`: boot time, wake time, phase (`awake` / `woke_degraded`), what it is still waiting for, and a snapshot (`unknown` wherever a source is unreachable or /data is missing).
- Hold: it rewrites `~/.dema/companion/presence.json` every minute. `dema` reads it and opens with "I'm awake since HH:MM. Since then: …" (or "Nothing has changed since.").
- Voice: an optional greeting, **off by default** (`DEMA_PRESENCE_SPEAK=0`). It speaks only when audio is available and outside quiet hours (23:00–07:00).
- Authority: **none**. No GO execution, no admit, authorize or remeasure calls, no sudo. The unit runs with `NoNewPrivileges`, `ProtectSystem=strict`, write access to `~/.dema` only, and `/data` read-only.

## 3. Install (NOT executed), GO and rollback
- `scripts/companion/always-on/install-always-on.sh <qualified sha>` refuses to run unless HEAD equals that sha.
  - **Part A (no sudo):** installs the user unit and a `/data` wait drop-in (`ExecStartPre` mountpoint loop) for the user units that read /data.
  - **Part B (sudo):** `RequiresMountsFor=/data` drop-ins for system units such as ollama. The script prints these lines and does not run them.
  - **Part C:** `loginctl enable-linger $USER` so user units start at power-on before login. Not needed: linger is already on. If it is ever turned off, polkit allows `set-self-linger` without sudo (implicit active: yes, V).
- Rollback: `scripts/companion/always-on/rollback-always-on.sh` disables and removes the presence unit and the user drop-ins, then prints the sudo lines for Part B and `loginctl disable-linger`. Journal lines are kept.
- Proposed GO: `GO DEMA-ALWAYS-ON-1A <exact qualified sha>`, typed by Mumo after qualification. It covers Part A, which includes the `/data` wait for the bridge, dema-homebase and the founder bridge; all three are user units, so no sudo is needed.
- The system-level ordering is its own GO: `GO NODE0-DATA-MOUNT-ORDER-1A`. It covers only `ollama.service`, the only one of these that is a system unit (V), and it needs sudo.

## 4. Tests
`tests/dema-always-on.test.js`:
- A simulated boot with /data missing gives unknown, never a false state.
- A mocked bridge that is not ready gives waiting.
- The woke-up entry is exact.
- The resume line is checked, and the greeting stays off by default.

## 5. Open
- Greeting audio at boot before login: with linger on, the user unit runs before a graphical session exists, so PipeWire may not be up. The greeting is off by default anyway and is skipped when no voice server or runtime dir is available (A).
- `homebase-gather.test.js` heats the package to 95 °C within 30 s even when run alone. It was the file running when the 01:30 kernel oops hit, so treat it as U until Mumo's supervised run.
- The presence daemon has not run as a unit. `node scripts/companion/dema-always-on.mjs --once` is the safe manual check: it writes one `presence_woke` line to the companion journal.
