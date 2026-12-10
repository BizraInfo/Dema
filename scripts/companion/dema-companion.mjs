#!/usr/bin/env node
// Non-interactive entry for the companion (evidence capture, acceptance runs):
//   node scripts/companion/dema-companion.mjs [--json | --why | --lease | --once "question" [--voice]]
// Interactive use is simply `dema` in a terminal.
import { runCompanion } from "../../apps/cli/src/terminal-companion.js";
await runCompanion(process.argv.slice(2));
