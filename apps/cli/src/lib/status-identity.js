import { readOperatorPreferredName } from "../../../../packages/core/src/operator-profile.js";

function pickString(profile, key) {
  const value = profile?.[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export async function statusWithLocalIdentity(adapter, profileState = undefined) {
  const status = await adapter.status();
  if (status?.human) return status;
  const human =
    profileState === undefined
      ? await readOperatorPreferredName()
      : pickString(profileState?.profile, "preferred_name") ??
        pickString(profileState?.profile, "name");
  return human ? { ...status, human } : status;
}
