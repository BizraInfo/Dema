// One CLI observation seam shared by Home and Workshop. Never reads Season
// bytes to determine the identity of the code that is running.
import { execFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { readExecutingRepositoryBinding, REPO_ROOT } from "../../../packages/mission/src/executing-repository-binding.js";

const run = promisify(execFile);

export async function readCliRepositoryBinding() {
  let gitMarker;
  try {
    gitMarker = await lstat(join(REPO_ROOT, ".git"));
  } catch (error) {
    if (error?.code === "ENOENT") {
      const { verifyInstalledReleaseSource } = await import("../../../packages/installer/src/release-source-binding.js");
      return verifyInstalledReleaseSource(REPO_ROOT);
    }
  }
  if (!gitMarker?.isDirectory() && !gitMarker?.isFile()) {
    return readExecutingRepositoryBinding();
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  return readExecutingRepositoryBinding({
    runGit: async (args, { cwd }) => (await run("git", args, { cwd, env, timeout: 2000 })).stdout,
  });
}
