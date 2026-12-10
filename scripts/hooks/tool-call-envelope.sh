#!/usr/bin/env bash
# tool-call-envelope.sh — PreToolUse hook · μ-H2 v0.1
#
# Per tool-call provenance envelope. Emits a μ-receipt for every tool call
# (Bash · Read · Edit · Write · MultiEdit · Glob · Grep · …) with:
#   - session_id (per ADR-007 §6 CC2 3-tier resolution)
#   - args_hash (sha256 over canonical-JSON tool_input)
#   - args_summary (file_path / cmd[:80] / keys-list by tool type)
#   - env_allowlist_present (Matrix #8 Forbidden env-var forensic visibility)
#   - active mission marker (if ~/.dema/lint/active-mission exists)
#
# Discipline (per Mumu's typed-GO 2026-05-20 GST · `GO impl μ-H2 tool-call envelope`):
#   - warning-only · exit 0 always · never blocks
#   - never modifies tool_input
#   - append-only ndjson · writes only ~/.dema/lint/
#   - ≤200ms latency per call · jq + sha256sum + coreutils only
#   - no LLM call · no network
#   - co-exists with bash-blacklist.sh + pre-edit-context.sh (independent hooks)
#
# Hook contract (PreToolUse):
#   stdin: JSON { session_id, transcript_path, hook_event_name: "PreToolUse",
#                 tool_name, tool_input, ... }

set -u

LINT_DIR="${HOME}/.dema/lint"
LOG_FILE="${TOOL_ENVELOPE_LOG:-${LINT_DIR}/tool_call_envelope_log.ndjson}"
ACTIVE_MISSION_FILE="${LINT_DIR}/active-mission"
mkdir -p "$LINT_DIR" 2>/dev/null || true

# ─── 1. Read stdin JSON ───────────────────────────────────────────────────
input=$(cat 2>/dev/null || echo "{}")

# ─── 2. Session ID · 3-tier resolution (stdin → env → unknown) ────────────
session_id=$(echo "$input" | jq -r '.session_id // ""' 2>/dev/null || echo "")
if [ -z "$session_id" ]; then
    session_id="${CLAUDE_SESSION_ID:-${CLAUDE_CODE_SESSION_ID:-unknown}}"
fi

# ─── 3. Tool name ──────────────────────────────────────────────────────────
# v0.1.1 (2026-05-20): jq `// ` only fallbacks on null, NOT empty string. Add an
# explicit empty-check so anomalous Claude Code PreToolUse inputs (caught by
# μ-A1 audit AC-6) produce "unknown" instead of empty string.
tool_name=$(echo "$input" | jq -r '.tool_name // "unknown"' 2>/dev/null || echo "unknown")
[ -z "$tool_name" ] && tool_name="unknown"

# ─── 4. Canonical-JSON of tool_input → sha256 args_hash ───────────────────
canonical=$(echo "$input" | jq -cS '.tool_input // {}' 2>/dev/null || echo "{}")
args_hash=$(printf '%s' "$canonical" | sha256sum 2>/dev/null | awk '{print $1}')
[ -z "$args_hash" ] && args_hash="hash-failed"

# ─── 5. args_summary by tool type (≤80 chars) ─────────────────────────────
case "$tool_name" in
    Bash)
        args_summary=$(echo "$input" | jq -r '.tool_input.command // ""' 2>/dev/null)
        ;;
    Read|Edit|Write|MultiEdit|NotebookEdit|NotebookRead)
        args_summary=$(echo "$input" | jq -r \
            '.tool_input.file_path // .tool_input.path // .tool_input.notebook_path // ""' \
            2>/dev/null)
        ;;
    Glob)
        args_summary=$(echo "$input" | jq -r '.tool_input.pattern // ""' 2>/dev/null)
        ;;
    Grep)
        args_summary=$(echo "$input" | jq -r '.tool_input.pattern // ""' 2>/dev/null)
        ;;
    *)
        args_summary=$(echo "$input" | jq -rc \
            '.tool_input | if type=="object" then (keys // [] | join(",")) else (.|tostring) end' \
            2>/dev/null)
        ;;
esac
# ─── 5b. Redact secrets BEFORE truncation and BEFORE persistence ───────────
# v0.1.2 (2026-12-08): a Bearer header inside the first 80 chars was persisted
# verbatim, so a live local API key landed in this log. Truncation is not
# redaction: it hid a 64-char key's tail while still leaking 24 bytes of it.
# Order matters — the header form is redacted before the generic forms, and all
# of it happens before the 80-char cut.
#
# v0.1.3 (2026-12-10): four holes closed, each proven red-first against a real
# token before the fix:
#   - quoted values were never matched (`[^"[:space:]]+` stops at the quote), so
#     `--api-key "SECRET"` and `API_KEY="SECRET"` shipped in full;
#   - the scheme match was case-sensitive on `earer`, so `BEARER` passed through;
#   - `--api key VALUE` (space inside the flag name) matched no rule at all;
#   - the bare `api[-_]?key WORD WORD` rule redacted ordinary prose
#     (`api-key rotation matters`), and redaction failure restored the raw
#     summary — it failed open.
# The value class excludes `/` so that a sed substitution
# (`s/--flag old/--flag NEW/`) yields two independent matches instead of one
# greedy match that swallows the replacement and then leaks it.
redact_secrets() {
    sed -E \
        -e 's/([Aa]uthorization:[[:space:]]*[Bb]earer[[:space:]]+)[^[:space:]]+/\1<REDACTED>/Ig' \
        -e 's/([Bb]earer[[:space:]]+)[^[:space:]]{6,}/\1<REDACTED>/Ig' \
        -e 's/(-{1,2}[A-Za-z0-9_-]*(api[ _-]?key|apikey|access[ _-]?key|token|secret|password|passwd)([=:][[:space:]]*|[[:space:]]+))("[^"]*"|'"'"'[^'"'"']*'"'"'|[^"[:space:]\/]+)/\1<REDACTED>/Ig' \
        -e 's#([A-Za-z][A-Za-z0-9+.-]*://)[^/[:space:]@]+@#\1<REDACTED>@#g' \
        -e 's/((^|[^A-Za-z0-9_])([A-Za-z0-9_]*(_key|_token|_secret|_password|_passwd))[[:space:]]*[=:][[:space:]]*)("[^"]*"|'"'"'[^'"'"']*'"'"'|[^"[:space:]\/]+)/\1<REDACTED>/Ig' \
        -e 's/((^|[^A-Za-z0-9_])(APIKEY|TOKEN|SECRET|PASSWORD|PASSWD)[[:space:]]*[=:][[:space:]]*)("[^"]*"|'"'"'[^'"'"']*'"'"'|[^"[:space:]\/]+)/\1<REDACTED>/Ig'
}

# Fail CLOSED. A redactor that returns the original on error is a redactor that
# leaks exactly when it is most needed (missing sed, bad locale, OOM).
if ! redacted_summary=$(printf '%s' "$args_summary" | redact_secrets 2>/dev/null); then
    redacted_summary="<REDACTION_FAILED>"
elif [ -n "$args_summary" ] && [ -z "$redacted_summary" ]; then
    redacted_summary="<REDACTION_FAILED>"
fi
args_summary="$redacted_summary"

# Bounded at 80 chars · jq did most of it but extra safety here
args_summary="${args_summary:0:80}"

# ─── 6. Env allowlist · Matrix #8 forensic visibility ──────────────────────
dema_home="${DEMA_HOME:-}"
dema_node0_adapter="${DEMA_NODE0_ADAPTER:-}"

# ─── 7. Active mission marker (optional · null when absent) ───────────────
mission_id_json="null"
if [ -f "$ACTIVE_MISSION_FILE" ]; then
    mid=$(head -1 "$ACTIVE_MISSION_FILE" 2>/dev/null | tr -d '\n\r')
    if [ -n "$mid" ]; then
        # Use jq to safely JSON-encode the string
        mission_id_json=$(printf '%s' "$mid" | jq -Rsc '.' 2>/dev/null || echo "null")
    fi
fi

# ─── 8. Build envelope ─────────────────────────────────────────────────────
envelope_id=$(cat /proc/sys/kernel/random/uuid 2>/dev/null || echo "env-$(date +%s%N)")
timestamp=$(date -u +"%Y-%m-%dT%H:%M:%SZ")

envelope=$(jq -nc \
    --arg eid "$envelope_id" \
    --arg sid "$session_id" \
    --arg tn "$tool_name" \
    --arg ah "$args_hash" \
    --arg as "$args_summary" \
    --arg dh "$dema_home" \
    --arg dn "$dema_node0_adapter" \
    --arg ts "$timestamp" \
    --argjson mi "$mission_id_json" \
    '{
      schema: "bizra.dema.tool_call_envelope.v0.1",
      envelope_id: $eid,
      session_id: $sid,
      tool_name: $tn,
      args_hash: $ah,
      args_summary: $as,
      env_allowlist_present: {
        DEMA_HOME: (if $dh == "" then null else $dh end),
        DEMA_NODE0_ADAPTER: (if $dn == "" then null else $dn end)
      },
      timestamp: $ts,
      mission_id_if_active: $mi,
      boundary_compliance: {
        no_external_network: true,
        no_blocking: true,
        writes_under: "~/.dema/lint/"
      }
    }' 2>/dev/null) || envelope='{"schema":"bizra.dema.tool_call_envelope.v0.1","error":"envelope_build_failed"}'

# ─── 9. Append to log ──────────────────────────────────────────────────────
echo "$envelope" >> "$LOG_FILE" 2>/dev/null || true

exit 0
