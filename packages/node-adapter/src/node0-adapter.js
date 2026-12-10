import { defaultStatus } from "../../core/src/status.js";


const LEGACY_SHELLOUT_ADAPTER = {
  mode: "legacy-shellout",
  legacy: true,
  operator_owned: true,
  execution: "execFile",
  shell: false,
};

export function parseCommandLine(command) {
  const tokens = [];
  let current = "";
  let quote = null;
  let escaping = false;

  for (const char of command) {
    if (escaping) {
      current += char;
      escaping = false;
      continue;
    }

    if (char === "\\") {
      escaping = true;
      continue;
    }

    if (quote) {
      if (char === quote) {
        quote = null;
      } else {
        current += char;
      }
      continue;
    }

    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }

    if (/\s/.test(char)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }

    current += char;
  }

  if (escaping) current += "\\";
  if (quote) throw new Error("Unclosed quote in DEMA_NODE0_STATUS_COMMAND");
  if (current) tokens.push(current);
  return tokens;
}

export function normalizeNode0Status(raw) {
  // Adapter input is untrusted (CLAUDE.md invariant 6). `??` falls through
  // only for null/undefined, so a malformed gateway payload like
  // `loaded_model_ids: "phi-2"` would slip past and crash status.js's
  // `.join(", ")` on a string. Coerce to array explicitly here.
  const rawLoadedIds =
    raw?.lm_studio?.loaded_model_ids ?? raw?.model_backend?.loaded_model_ids;
  const loadedModelIds = Array.isArray(rawLoadedIds) ? rawLoadedIds : [];

  return {
    schema: "bizra.dema.status.v0.1",
    node: "Node0",
    human: raw?.profile?.preferred_name ?? raw?.human ?? null,
    ready: Boolean(raw?.ready),
    consoleReady: Boolean(
      raw?.console_ready ?? raw?.dema_console?.console_ready,
    ),
    activationGate:
      raw?.activation_gate ?? raw?.dema_console?.activation_gate ?? "BLOCKED",
    daemonStatus: raw?.daemon_status ?? raw?.daemon?.status ?? "unknown",
    // NODE0-UNKNOWN-EXECUTION-RESIDUAL-1A — silence is not "false". A payload
    // that does not report mission_executed has not asserted that no mission
    // ran; only an explicit boolean is an observation. `== null` covers both
    // absent and null, so a malformed `mission_executed: null` stays UNKNOWN
    // rather than being coerced into a negative claim.
    missionExecuted:
      raw?.mission_executed == null ? null : Boolean(raw.mission_executed),
    runtimePulse: {
      fired: Boolean(raw?.runtime_pulse?.fired ?? raw?.runtime_pulse_fired),
    },
    findings: raw?.findings ?? [],
    model: {
      connected: Boolean(
        raw?.lm_studio?.connected ?? raw?.model_backend?.connected,
      ),
      loadedModelIds,
      tokenPresent: Boolean(
        raw?.lm_studio?.token_present ?? raw?.model_backend?.token_present,
      ),
    },
    rustBus: {
      ready: Boolean(
        raw?.rust_bus?.ready ?? raw?.dependencies?.rust_bus?.ready,
      ),
    },
    proof: {
      latestChainHash: raw?.proof?.latest_chain_hash,
      nextArtifact: "ARTIFACT-011",
    },
    nextAdmissibleAction:
      raw?.next_admissible_action ?? "bounded_diagnostic_activation",
  };
}

function withLegacyShelloutMetadata(status, extra = {}) {
  return {
    ...status,
    source: extra.source ?? "legacy-shellout",
    adapter: {
      ...LEGACY_SHELLOUT_ADAPTER,
      available: extra.available ?? true,
      ...(extra.reason ? { reason: extra.reason } : {}),
    },
  };
}

function legacyShelloutUnavailable(reason, finding) {
  const status = defaultStatus();
  return withLegacyShelloutMetadata(
    {
      ...status,
      source: "legacy-shellout-unavailable",
      findings: [...(status.findings ?? []), finding],
    },
    { available: false, reason, source: "legacy-shellout-unavailable" },
  );
}

// NODE0-SPAWN-EVIDENCE-1A — "did it run?" is an observation, not an errno guess.
//
// A previous revision excluded only ENOENT, so a permission-denied start
// (EACCES: no PID, no `spawn` event, no side effect) was recorded as an
// execution. The category of an error does not tell you whether a process
// existed; the child's own lifecycle does. This helper reports the observation.
async function runShellout(bin, args, { timeoutMs = 30000, spawnImpl } = {}) {
  const execute = spawnImpl ?? (await import("node:child_process")).execFile;
  return new Promise((resolve) => {
    let started = false;
    let settled = false;
    let timedOut = false;
    let deadline;
    const finish = (error, stdout = "", stderr = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      if (timedOut && started) {
        error = Object.assign(new Error(`Node0 status command exceeded ${timeoutMs} ms`, { cause: error }), {
          code: "ETIMEDOUT",
          signal: error?.signal ?? null,
          killed: error?.killed ?? false,
          cmd: error?.cmd,
        });
      }
      resolve({ started, error: error ?? null, stdout: stdout ?? "", stderr: stderr ?? "" });
    };
    let child;
    try {
      // Prevent Node's timers from clamping an out-of-range limit to 1 ms.
      if (!Number.isInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 2_147_483_647) {
        throw Object.assign(new RangeError("Invalid Node0 status timeout"), { code: "ERR_OUT_OF_RANGE" });
      }
      child = execute(bin, args, {}, finish);
    } catch (error) {
      finish(error);
      return;
    }
    // The ONE piece of evidence that a process existed.
    child?.on?.("spawn", () => {
      started = true;
    });
    child?.on?.("error", (error) => {
      // Pre-spawn failures (ENOENT, EACCES) arrive here with started === false.
      // The execFile callback also fires, but never assume it will.
      finish(error);
    });
    if (!settled && timeoutMs > 0) {
      deadline = setTimeout(() => {
        timedOut = true;
        // Close our pipes so inherited descriptors cannot delay completion.
        // Kill only the direct child; wait for execFile completion, not kill().
        child.stdout?.destroy();
        child.stderr?.destroy();
        try {
          child.kill("SIGKILL");
        } catch (error) {
          finish(error);
        }
      }, timeoutMs);
    }
  });
}

// A child that reported `spawn` and then failed was executed. Pre-spawn refusals
// never reach this path: they become `legacy_status_command_not_runnable`.
function shelloutStartFailure(error, messageOverride = null) {
  const wrapped = new Error(messageOverride ?? error?.message ?? "shellout failed");
  wrapped.name = error?.name ?? "Error";
  for (const key of ["code", "signal", "killed", "stdout", "stderr", "cmd"]) {
    if (error?.[key] !== undefined) wrapped[key] = error[key];
  }
  wrapped.cause = error;
  wrapped.shellout_started = true;
  return wrapped;
}

export function createNode0Adapter(options = {}) {
  // Adapter dispatch (ADR-003): explicit `adapterMode` option wins, else
  // DEMA_NODE0_ADAPTER env var, else a configured gateway URL wins over
  // the legacy shellout backend.
  const adapterMode = options.adapterMode ?? process.env.DEMA_NODE0_ADAPTER;
  const gatewayUrl = options.gatewayUrl ?? process.env.DEMA_GATEWAY_URL;
  if (adapterMode === "gateway-http") {
    return createLazyGatewayHttpAdapter({
      baseUrl: gatewayUrl,
      timeoutMs: options.timeoutMs,
    });
  }

  if (!adapterMode && gatewayUrl) {
    return createLazyGatewayHttpAdapter({
      baseUrl: gatewayUrl,
      timeoutMs: options.timeoutMs,
    });
  }

  const command = options.command ?? process.env.DEMA_NODE0_STATUS_COMMAND;
  // Injected so the timeout branch can be exercised without a 30 s wall clock.
  const timeoutMs = options.timeoutMs ?? 30000;

  return {
    async status() {
      const spawnImpl = options.spawnImpl ?? undefined;
      if (!command) {
        return legacyShelloutUnavailable(
          "legacy_status_command_not_configured",
          "DEMA_NODE0_STATUS_COMMAND unavailable: not configured",
        );
      }

      const [bin, ...args] = parseCommandLine(command);
      if (!bin) throw new Error("DEMA_NODE0_STATUS_COMMAND is empty");
      const run = await runShellout(bin, args, { timeoutMs, ...(spawnImpl ? { spawnImpl } : {}) });

      // Nothing started: the command is unusable, and no execution is recorded.
      if (run.error && run.started === false) {
        // Two pre-spawn refusals, two honest reasons. The ENOENT wording is the
        // historical contract; a permission-denied start is a different fact.
        const enoent = run.error?.code === "ENOENT";
        return legacyShelloutUnavailable(
          enoent ? "legacy_status_command_unavailable" : "legacy_status_command_not_runnable",
          enoent
            ? `DEMA_NODE0_STATUS_COMMAND unavailable: ${run.error?.message ?? "unknown error"}`
            : `DEMA_NODE0_STATUS_COMMAND cannot start (${run.error?.code ?? "unknown"}): ${run.error?.message ?? "unknown error"}`,
        );
      }
      // It started and then failed (nonzero, signal, timeout): an execution.
      // CodeRabbit (node0-adapter.js:225) — the captured output belongs on the
      // error too, not only on the local variable, because a wrapper or a buffer
      // overflow can hand back an error with no stdout/stderr of its own. Attach
      // it explicitly; `shellout_started` is unchanged.
      if (run.error) {
        if (run.error.stdout === undefined) run.error.stdout = run.stdout;
        if (run.error.stderr === undefined) run.error.stderr = run.stderr;
        throw shelloutStartFailure(run.error);
      }

      try {
        return withLegacyShelloutMetadata(
          normalizeNode0Status(JSON.parse(run.stdout)),
        );
      } catch (error) {
        throw shelloutStartFailure(
          error,
          `DEMA_NODE0_STATUS_COMMAND returned non-JSON output: ${error.message}`,
        );
      }
    },

    async listReceipts() {
      return [];
    },

    async proposeBoundedDiagnostic() {
      const status = await this.status();
      return {
        status,
        requiredConsentPhrase: "GO: Node0 bounded diagnostic activation only",
      };
    },
  };
}

function createLazyGatewayHttpAdapter(options) {
  let adapterPromise;
  const getAdapter = () => {
    adapterPromise ??= import("./gateway-http-adapter.js").then(
      ({ createGatewayHttpAdapter }) => createGatewayHttpAdapter(options),
    );
    return adapterPromise;
  };

  return {
    async status() {
      return (await getAdapter()).status();
    },
    async listReceipts() {
      return [];
    },
    async proposeBoundedDiagnostic() {
      return (await getAdapter()).proposeBoundedDiagnostic();
    },
  };
}
