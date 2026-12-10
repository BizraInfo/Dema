// Read-only adapter for the existing local release manifest. This measures
// source correspondence, not publisher authenticity or runtime authority.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, readdir } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

const RELEASE_SCHEMA = "bizra.local_release_manifest.v0.1";
const HEX = /^[0-9a-f]{40}$/;
const MAX_FILE = 8 * 1024 * 1024;
const MAX_TOTAL = 160 * 1024 * 1024;
const MAX_ENTRIES = 12000;
// The local release's existing export-ignore policy excludes these notes.
// No missing executable/module may be filled from release metadata.
const EXPORTABLE_OMISSIONS = new Set(["sessionlast.md", "eval season plan e.md"]);

function readOmissions(items = []) {
  if (!Array.isArray(items) || items.length > EXPORTABLE_OMISSIONS.size) throw new Error("release_omission_invalid");
  const omissions = new Map();
  for (const entry of items) {
    if (!EXPORTABLE_OMISSIONS.has(entry?.path) || omissions.has(entry.path) ||
        entry.mode !== "100644" || typeof entry.oid !== "string" || !HEX.test(entry.oid)) {
      throw new Error("release_omission_invalid");
    }
    omissions.set(entry.path, entry.oid);
  }
  return omissions;
}

function gitHash(type, body) {
  return createHash("sha1").update(`${type} ${body.length}\0`).update(body).digest();
}

async function boundedFile(path, limit) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await fd.stat({ bigint: true });
    if (!before.isFile() || before.size > BigInt(limit)) throw new Error("release_file_unverifiable");
    const bytes = Buffer.alloc(Number(before.size) + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await fd.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    const after = await fd.stat({ bigint: true });
    if (length !== Number(before.size) || before.ctimeNs !== after.ctimeNs || before.mtimeNs !== after.mtimeNs) {
      throw new Error("release_file_changed");
    }
    return { mode: before.mode, bytes: bytes.subarray(0, length) };
  } finally {
    await fd.close();
  }
}

async function measureTree(root, omissions) {
  let count = 0;
  let size = 0;
  async function walk(path, depth) {
    if (depth > 32) throw new Error("release_tree_too_deep");
    const entries = await readdir(path, { withFileTypes: true, encoding: "buffer" });
    const parts = [];
    for (const ent of entries) {
      if (++count > MAX_ENTRIES || ent.name.equals(Buffer.from(".git"))) throw new Error("release_tree_invalid");
      const name = ent.name.toString("utf8");
      if (!Buffer.from(name).equals(ent.name)) throw new Error("release_name_invalid");
      if (!depth && omissions.has(name)) throw new Error("release_omission_present");
      const file = join(path, name);
      const directory = ent.isDirectory();
      let mode, oid;
      if (directory) {
        oid = await walk(file, depth + 1);
        if (oid === null) continue; // Empty directories are not Git entries.
        mode = "40000";
      } else if (ent.isFile()) {
        const observed = await boundedFile(file, Math.min(MAX_FILE, MAX_TOTAL - size));
        size += observed.bytes.length;
        mode = observed.mode & 0o100n ? "100755" : "100644";
        oid = gitHash("blob", observed.bytes);
      } else {
        throw new Error("release_tree_non_regular_entry");
      }
      parts.push({ key: Buffer.from(name + (directory ? "/" : "")), record: Buffer.concat([
        Buffer.from(`${mode} ${name}\0`), oid,
      ]) });
    }
    if (!depth) {
      for (const [name, oid] of omissions) {
        parts.push({ key: Buffer.from(name), record: Buffer.concat([
          Buffer.from(`100644 ${name}\0`), Buffer.from(oid, "hex"),
        ]) });
      }
    }
    if (!parts.length) return null;
    parts.sort((a, b) => Buffer.compare(a.key, b.key));
    return gitHash("tree", Buffer.concat(parts.map(({ record }) => record)));
  }
  return (await walk(root, 0))?.toString("hex") ?? null;
}

export async function verifyInstalledReleaseSource(demaRoot) {
  const source = "installed_release_tree";
  const refuse = (reason) => ({ ok: false, commit: null, tree: null, source, reason, authority_delta: 0 });
  const root = resolve(demaRoot);
  if (basename(root) !== "Dema") return refuse("installed_layout_unrecognized");
  try {
    const { bytes } = await boundedFile(join(dirname(root), "RELEASE_MANIFEST.json"), 64 * 1024);
    const manifest = JSON.parse(bytes);
    const identity = manifest?.dema_source;
    const commit = identity?.head_commit;
    const tree = identity?.head_tree;
    const encoded = identity?.head_commit_object_base64;
    if (manifest?.schema !== RELEASE_SCHEMA || manifest?.entrypoints?.dema !== "Dema/bin/dema" ||
        typeof commit !== "string" || !HEX.test(commit) || typeof tree !== "string" || !HEX.test(tree) ||
        typeof encoded !== "string") return refuse("installed_release_identity_missing");
    const body = Buffer.from(encoded, "base64");
    if (body.toString("base64") !== encoded || body.subarray(0, 46).toString("ascii") !== `tree ${tree}\n` ||
        gitHash("commit", body).toString("hex") !== commit) return refuse("installed_commit_object_mismatch");
    if (await measureTree(root, readOmissions(identity.export_omissions)) !== tree) return refuse("installed_source_tree_mismatch");
    return { ok: true, commit, tree, source, reason: null, authority_delta: 0 };
  } catch {
    return refuse("installed_source_unverifiable");
  }
}
