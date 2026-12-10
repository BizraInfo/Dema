import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyInstalledReleaseSource } from "../packages/installer/src/release-source-binding.js";
import { readExecutingRepositoryBinding } from "../packages/mission/src/executing-repository-binding.js";

async function fixture(t, withOmission = false) {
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
  if (withOmission) await writeFile(join(source, "sessionlast.md"), "export-ignored fixture note\n");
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
  if (withOmission) manifest.dema_source.export_omissions = [{
    path: "sessionlast.md", mode: "100644", oid: git("rev-parse", `${tree}:sessionlast.md`).toString().trim(),
  }];
  const publish = () => writeFile(join(root, "RELEASE_MANIFEST.json"), JSON.stringify(manifest));
  await publish();
  return { dema, commit, tree, manifest, publish };
}

test("the Git source observer fails closed at each unresolved or malformed identity seam", async () => {
  const head = "a".repeat(40);
  const fail = () => { throw new Error("fixture failure"); };
  for (const [reason, runGit] of [
    ["git_runner_missing", null],
    ["executing_commit_unresolved", fail],
    ["executing_commit_malformed", () => "not a commit"],
    ["executing_tree_unresolved", (args) => args[1] === "HEAD" ? head : fail()],
    ["executing_tree_malformed", (args) => args[1] === "HEAD" ? head : "not a tree"],
  ]) {
    const result = await readExecutingRepositoryBinding({ runGit });
    assert.equal(result.reason, reason);
    assert.equal(result.commit, null);
    assert.equal(result.tree, null);
    assert.equal(result.authority_delta, 0);
  }
});

test("Git-less release source identity is measured independently from the saved Season", async (t) => {
  const { dema, commit, tree } = await fixture(t);
  assert.deepEqual(await verifyInstalledReleaseSource(dema), {
    ok: true, commit, tree, source: "installed_release_tree", reason: null, authority_delta: 0,
  });
});

test("the release owner can account for the export-ignored notes, not missing code", async (t) => {
  const { dema, manifest, publish } = await fixture(t, true);
  assert.equal((await verifyInstalledReleaseSource(dema)).ok, true);
  const omission = manifest.dema_source.export_omissions[0];
  for (const malformed of [{}, [omission, omission], [{ ...omission, mode: "100755" }], [{ ...omission, oid: null }], [{ ...omission, oid: "x" }]]) {
    manifest.dema_source.export_omissions = malformed;
    await publish();
    assert.equal((await verifyInstalledReleaseSource(dema)).reason, "installed_source_unverifiable");
  }
  manifest.dema_source.export_omissions = [{ ...omission, path: "bin/dema" }];
  await publish();
  assert.equal((await verifyInstalledReleaseSource(dema)).reason, "installed_source_unverifiable");
});

test("changed executable mode or bytes cannot inherit the manifest identity", async (t) => {
  const { dema } = await fixture(t);
  await chmod(join(dema, "bin", "dema"), 0o644);
  assert.equal((await verifyInstalledReleaseSource(dema)).reason, "installed_source_tree_mismatch");
  await chmod(join(dema, "bin", "dema"), 0o755);
  await writeFile(join(dema, "bin", "dema"), "changed\n");
  assert.equal((await verifyInstalledReleaseSource(dema)).reason, "installed_source_tree_mismatch");
});

test("untracked code and symlinks cannot be hidden by a valid release manifest", async (t) => {
  const { dema } = await fixture(t);
  await writeFile(join(dema, "untracked.mjs"), "export {};\n");
  assert.equal((await verifyInstalledReleaseSource(dema)).reason, "installed_source_tree_mismatch");
  await symlink("untracked.mjs", join(dema, "link.mjs"));
  assert.equal((await verifyInstalledReleaseSource(dema)).reason, "installed_source_unverifiable");
  assert.equal((await verifyInstalledReleaseSource(join(dema, "bin"))).reason, "installed_layout_unrecognized");
});

test("a manifest cannot mask an unexpected copy of an export-ignored note", async (t) => {
  const { dema } = await fixture(t, true);
  await writeFile(join(dema, "sessionlast.md"), "export-ignored fixture note\n");
  assert.equal((await verifyInstalledReleaseSource(dema)).reason, "installed_source_unverifiable");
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
