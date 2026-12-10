import type { RunScope } from "./types.js";

/** The most restrictive of the scopes: blocked, then filtered, then full. */
export function narrowest(scopes: RunScope[]): RunScope {
  return (
    scopes.find((s) => s.kind === "blocked") ??
    scopes.find((s) => s.kind === "filtered") ?? { kind: "full" }
  );
}
