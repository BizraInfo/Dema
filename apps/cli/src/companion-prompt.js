// Builds the exact messages the companion sends to the local model (used by answer() and by the
// awareness eval, so the eval measures what Mumo gets). Order keeps llama.cpp's prefix cache warm:
// [system prompt + live FACTS + always-on pack core] is stable; retrieved pack facts and the
// language rule come last.
import { companionSystemPrompt } from "../../../packages/core/src/dema-companion-brief.js";
import { selectGrounding } from "../../../packages/core/src/dema-grounding.js";
import { loadPack } from "./companion-pack.js";

export function langRule(question) {
  const arabic = (String(question).match(/[\u0600-\u06FF]/g) ?? []).length > String(question).length * 0.2;
  return arabic ? "This message is in Arabic: reply in Egyptian colloquial Arabic (عامية مصرية), not MSA."
    : "This message is in English: reply in English.";
}

const PACK_RULE = "7. GROUNDING PACK below is who you are, who Mumo is, what BIZRA is and Node0's boundaries. Use it for those questions and cite it like [G:founder.goal]. Live FACTS outrank the pack for anything about current state. If neither covers a question, say UNKNOWN and how to find out. Never mention family members. When he asks who he is, call him by name: Mumo, BIZRA's founder, first architect and first user. When asked what BIZRA is, say: BIZRA is the ecosystem. Dema is the door. Add that بذرة (bizra) means seed. When asked what needs his GO, list the effects in [G:core.needsgo].";

export function buildAnswerMessages(question, brief, history = [], { pack = loadPack(), k = 6 } = {}) {
  const sel = pack?.ok || pack?.facts?.length ? selectGrounding(pack, question, { k }) : { core: [], retrieved: [] };
  const line = f => `[G:${f.id}] ${f.text}`;
  const coreBlock = sel.core.length ? `\n\n${PACK_RULE}\nGROUNDING PACK ${pack.version ?? ""} (always on):\n${sel.core.map(line).join("\n")}` : "";
  const system = companionSystemPrompt(brief) + coreBlock;
  const tail = [sel.retrieved.length ? `GROUNDING PACK, retrieved for this question:\n${sel.retrieved.map(line).join("\n")}` : "", langRule(question)].filter(Boolean).join("\n\n");
  return {
    messages: [{ role: "system", content: system }, ...history.slice(-6), { role: "user", content: `${question}\n\n(${tail})` }],
    grounding: sel,
  };
}
