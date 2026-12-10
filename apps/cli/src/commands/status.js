import { writeSync } from "node:fs";

export async function cmd_status(ctx) {
  const { argv } = ctx;
  if (argv.includes("--full")) {
    const [{ buildSystemSnapshot, formatSystemSnapshot }, { wantsJson }] =
      await Promise.all([
        import("../../../../packages/core/src/system-snapshot.js"),
        import("../../../../packages/core/src/output-mode.js"),
      ]);
    const snapshot = buildSystemSnapshot();
    if (wantsJson(argv)) {
      console.log(JSON.stringify(snapshot, null, 2));
    } else {
      console.log(formatSystemSnapshot(snapshot));
    }
    process.exit(process.exitCode ?? 0);
  }
  const [
    { createNode0Adapter },
    { formatStatus, shouldUseColor },
    { statusWithLocalIdentity },
    { loadBirthLoopFace, readProfileState },
    { defaultDemaHome },
  ] = await Promise.all([
    import("../../../../packages/node-adapter/src/node0-adapter.js"),
    import("../../../../packages/core/src/status.js"),
    import("../lib/status-identity.js"),
    import("../lib/birth-loop-profile.js"),
    import("../../../../packages/core/src/operator-profile.js"),
  ]);
  const adapter = createNode0Adapter();
  const home = defaultDemaHome();
  const profileState = await readProfileState(home);
  const [status, { node_state }] = await Promise.all([
    statusWithLocalIdentity(adapter, profileState),
    loadBirthLoopFace(home, profileState),
  ]);
  const color = argv.includes("--no-color") ? false : shouldUseColor();
  // Avoid constructing process.stdout's stream on the cold status path.
  writeSync(1, `${formatStatus(status, { color, node_state })}\n`);
  process.exit(process.exitCode ?? 0);
}

export async function cmd_status_json(ctx) {
  const [
    { createNode0Adapter },
    { statusWithLocalIdentity },
    { loadBirthLoopFace, readProfileState },
    { defaultDemaHome },
    { assessFaceCorrespondence },
  ] = await Promise.all([
    import("../../../../packages/node-adapter/src/node0-adapter.js"),
    import("../lib/status-identity.js"),
    import("../lib/birth-loop-profile.js"),
    import("../../../../packages/core/src/operator-profile.js"),
    import("../../../../packages/core/src/face-correspondence.js"),
  ]);
  const adapter = createNode0Adapter();
  const home = defaultDemaHome();
  const profileState = await readProfileState(home);
  const [status, { node_state }] = await Promise.all([
    statusWithLocalIdentity(adapter, profileState),
    loadBirthLoopFace(home, profileState),
  ]);
  const face_correspondence = assessFaceCorrespondence({
    runtime_ready: status.ready === true,
    node_state,
  });
  console.log(
    JSON.stringify({ ...status, node_state, face_correspondence }, null, 2),
  );
  process.exit(process.exitCode ?? 0);
}
