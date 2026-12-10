import { describe, expect, it } from "vitest";
import { narrowest } from "../src/core/scope.js";

const filtered = (reason: string) => ({ kind: "filtered" as const, reason });
const blocked = (reason: string) => ({ kind: "blocked" as const, reason });

describe("narrowest", () => {
  it("a blocked scope wins over filtered ones", () => {
    expect(narrowest([filtered("a"), blocked("b"), filtered("c")])).toEqual(blocked("b"));
  });

  it("a filtered scope wins over a full one", () => {
    expect(narrowest([{ kind: "full" }, filtered("a"), filtered("b")])).toEqual(filtered("a"));
  });

  it("no scopes is a full run", () => {
    expect(narrowest([])).toEqual({ kind: "full" });
  });
});
