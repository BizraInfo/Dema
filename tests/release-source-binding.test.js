import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyInstalledReleaseSource } from "../packages/installer/src/release-source-binding.js";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "dema-installed-binding-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dema = join(root, "Dema");
  const source = join(root, "source");
  const body = "#!/bin/sh\nexit 0\n";
  const populate = async (path) => {
    await mkdir(join(path, "bin"), { recursive: true });
    await writeFile(join(path, "bin.note"), "ordering control\n");
    await writeFile(join(path, "bin", "dema"), body, { mode: 0o755 });
    await chmod(join(path, "bin", "dema"), 0o755);
  };
  await populate(source);
  await populate(dema);
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
    GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid",
    GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid" };
  const git = (...args) => execFileSync("git", args, { cwd: source, env });
  git("init", "--quiet", "--object-format=sha1");
  git("add", ".");
  const tree = git("write-tree").toString().trim();
  const commit = git("-c", "commit.gpgSign=false", "commit-tree", tree, "-m", "synthetic release fixture").toString().trim();
  const manifest = {
    schema: "bizra.local_release_manifest.v0.1",
    entrypoints: { dema: "Dema/bin/dema" },
    dema_source: { head_commit: commit, head_tree: tree, head_commit_object_base64: git("cat-file", "commit", commit).toString("base64") },
  };
  const publish = () => writeFile(join(root, "RELEASE_MANIFEST.json"), JSON.stringify(manifest));
  await publish();
  return { dema, commit, tree, manifest, publish };
}

test("Git-less release source identity is measured independently from the saved Season", async (t) => {
  const { dema, commit, tree } = await fixture(t);
  assert.deepEqual(await verifyInstalledReleaseSource(dema), {
    ok: true, commit, tree, source: "installed_release_tree", reason: null, authority_delta: 0,
  });
});

test("changed executable mode or bytes cannot inherit the manifest identity", async (t) => {
  const { dema } = await fixture(t);
  await chmod(join(dema, "bin", "dema"), 0o644);
  assert.equal((await verifyInstalledReleaseSource(dema)).reason, "installed_source_tree_mismatch");
  await chmod(join(dema, "bin", "dema"), 0o755);
  await writeFile(join(dema, "bin", "dema"), "changed\n");
  assert.equal((await verifyInstalledReleaseSource(dema)).reason, "installed_source_tree_mismatch");
});

test("a manifest without a commit proof, or one claiming a different commit, is not identity", async (t) => {
  const { dema, manifest, publish } = await fixture(t);
  manifest.dema_source.head_commit = "a".repeat(40);
  await publish();
  assert.equal((await verifyInstalledReleaseSource(dema)).reason, "installed_commit_object_mismatch");
  delete manifest.dema_source.head_commit_object_base64;
  await publish();
  assert.equal((await verifyInstalledReleaseSource(dema)).reason, "installed_release_identity_missing");
});
