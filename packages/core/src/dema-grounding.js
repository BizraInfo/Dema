// Dema Grounding Pack: pure logic (no I/O). The pack is plain markdown, versioned in the repo and
// hash-pinned by MANIFEST.json. Facts look like:  - [G:id] text — source: where it came from
// The `core` section is always in context; other sections are retrieved per question by a
// deterministic word-overlap score, so Gemma's context stays small and the choice is reproducible.

const FACT = /^\s*-\s*\[G:([a-z0-9._-]+)\]\s*(.+?)\s*(?:—|--)\s*source:\s*(.+)$/i;

export function parsePackSection(text, section) {
  const facts = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const m = line.match(FACT);
    if (m) facts.push({ id: m[1], text: m[2].trim(), source: m[3].trim(), section });
  }
  return facts;
}

const AR_DIACRITICS = /[\u064B-\u0652\u0670\u0640]/g;
const STOP = new Set("the a an is are am was of to in on for and or what who whom which how why my me i you your it this that do does can with be at by from as so".split(" "));
// A few bilingual bridges so an Arabic question can reach an English fact and vice versa.
const ALIAS = {
  "بذرة": "bizra", "بيزرا": "bizra", "ديما": "dema", "مومو": "mumo", "انا": "mumo", "مين": "who",
  "هدفي": "goal", "هدف": "goal", "وجعتني": "pain", "وجع": "pain", "مشكلتي": "pain", "واقف": "stand",
  "نود": "node", "node0": "node0", "جو": "go", "صلاحية": "authority", "سلطة": "authority", "اذن": "permission",
  "اجهزة": "devices", "موبايل": "phone", "تليفون": "phone", "مبادئ": "principles", "تمويل": "finance", "ربا": "riba",
  "حدود": "boundaries", "نموذج": "model", "موديل": "model", "سكور": "score", "درجة": "score", "احسان": "ihsan",
};

export function tokens(text) {
  const norm = String(text ?? "").toLowerCase().replace(AR_DIACRITICS, "").replace(/[أإآ]/g, "ا");
  const out = new Set();
  for (const raw of norm.split(/[^\p{L}\p{N}-]+/u)) {
    if (!raw || STOP.has(raw)) continue;
    let w = raw.replace(/^(ال|وال|بال|لل)/, "");
    if (ALIAS[raw]) out.add(ALIAS[raw]);
    if (ALIAS[w]) out.add(ALIAS[w]);
    if (w.length > 1) out.add(w);
    if (/^[a-z]+s$/.test(w) && w.length > 3) out.add(w.slice(0, -1));
  }
  return out;
}

export function scoreFact(fact, qTokens) {
  const ft = tokens(`${fact.id.replace(/[._-]/g, " ")} ${fact.text}`);
  let s = 0;
  for (const t of qTokens) if (ft.has(t)) s += t.length > 5 ? 2 : 1;
  return s;
}

// Always the core facts, plus up to k best-scoring retrieved facts (ties broken by pack order).
export function selectGrounding(pack, question, { k = 8 } = {}) {
  const all = pack?.facts ?? [];
  const core = all.filter(f => f.section === "core");
  const q = tokens(question);
  const scored = all.filter(f => f.section !== "core")
    .map((f, i) => ({ f, i, s: scoreFact(f, q) }))
    .filter(x => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, k)
    .map(x => x.f);
  return { core, retrieved: scored };
}

export function groundingBlock({ core = [], retrieved = [] }, { version = "unknown" } = {}) {
  const line = f => `[G:${f.id}] ${f.text}`;
  return [
    `GROUNDING PACK (version ${version}; cite as [G:id]; if the pack and the live FACTS do not cover a question, say UNKNOWN):`,
    ...core.map(line),
    ...(retrieved.length ? ["Retrieved for this question:", ...retrieved.map(line)] : []),
  ].join("\n");
}

// Manifest check: every file listed must hash to its recorded sha256; anything else is reported.
export function verifyManifest(manifest, actualHashes) {
  const mismatches = [];
  for (const f of manifest?.files ?? []) {
    const got = actualHashes?.[f.path];
    if (got == null) mismatches.push({ path: f.path, expected: f.sha256, got: "missing" });
    else if (got !== f.sha256) mismatches.push({ path: f.path, expected: f.sha256, got });
  }
  return { ok: mismatches.length === 0 && (manifest?.files?.length ?? 0) > 0, mismatches };
}

// Citations the model actually used, for /why.
const CITE_GROUP = /\[\s*G:[a-z0-9._-]+(?:\s*[,;]\s*(?:G:)?[a-z0-9._-]+)*\s*\]/gi;
export function citedIds(text) {
  const ids = [];
  for (const m of String(text ?? "").matchAll(CITE_GROUP)) for (const id of m[0].slice(1, -1).split(/[,;]/)) ids.push(id.trim().replace(/^G:/i, ""));
  return [...new Set(ids.filter(Boolean))];
}

// Remove [G:id] markers from the chat body (they live in /why), like the [D:xx] tags.
export function stripCitations(text) {
  return String(text ?? "").replace(new RegExp("\\s*" + CITE_GROUP.source, "gi"), "");
}
