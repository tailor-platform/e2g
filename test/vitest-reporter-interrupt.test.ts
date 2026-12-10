import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  TestModule,
  TestProject,
  TestRunEndReason,
  TestSpecification,
  Vitest,
} from "vitest/node";
import type { SerializedError } from "vitest";
import { guidesReporter } from "../src/vitest/reporter/index.js";

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// a run of one passing guide test, faked down to what the reporter reads
async function run(
  end: TestRunEndReason,
  opts: { shard?: boolean; unhandled?: boolean; recorded?: boolean } = {},
) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "e2g-interrupt-")));
  dirs.push(root);
  const file = join(root, "a.test.ts");
  writeFileSync(file, "");
  if (opts.recorded) {
    mkdirSync(join(root, "docs"));
    const manifest = {
      schemaVersion: 2,
      pages: [],
      shots: [],
      tests: { "intro.md": ["a.test.ts > intro"] },
    };
    writeFileSync(join(root, "docs/manifest.json"), JSON.stringify(manifest));
  }
  const project = {
    getProvidedContext: () => ({ guideLocale: "en" }),
    globTestFiles: async () => ({ testFiles: [file], typecheckTestFiles: [] }),
  } as unknown as TestProject;
  const vitest = {
    config: {
      root,
      watch: false,
      project: [],
      ...(opts.shard ? { shard: { index: 1, count: 2 } } : {}),
    },
    viteConfig: {},
    projects: [project],
    getGlobalTestNamePattern: () => undefined,
  } as unknown as Vitest;
  const module: Record<string, unknown> = {
    type: "module",
    moduleId: file,
    project,
    errors: () => [],
    task: {},
  };
  const test = {
    id: "t1",
    name: "intro",
    parent: module,
    project,
    module,
    location: { line: 1, column: 1 },
    result: () => ({ state: "passed" }),
    meta: () => ({ e2g: { slug: "intro", meta: {}, record: { blocks: [], svgs: {} } } }),
  };
  module.children = { allTests: () => [test] };
  const logs: string[] = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    logs.push(String(chunk));
    return true;
  });
  const reporter = guidesReporter({
    output: { path: (p) => `docs/${p.slug}.md`, render: () => "# Intro\n" },
    shots: { dir: "shots" },
    manifest: "docs/manifest.json",
  });
  reporter.onInit!(vitest);
  reporter.onTestRunStart!([{ moduleId: file, project } as unknown as TestSpecification]);
  const unhandled = opts.unhandled ? [{ message: "boom" } as SerializedError] : [];
  await reporter.onTestRunEnd!([module as unknown as TestModule], unhandled, end);
  vi.restoreAllMocks();
  return { logs, page: existsSync(join(root, "docs/intro.md")) };
}

describe("guidesReporter", () => {
  it("an interrupted run writes the pages whose tests passed and prunes nothing", async () => {
    const { logs, page } = await run("interrupted", { recorded: true });
    expect(page).toBe(true);
    expect(logs).toContain(
      "e2g: wrote only pages whose tests all ran and pruned nothing, because the run was interrupted\n",
    );
  });

  it("a sharded run with an error outside the tests writes nothing", async () => {
    const { logs, page } = await run("failed", { shard: true, unhandled: true });
    expect(page).toBe(false);
    expect(logs).toContain("e2g: wrote no guide pages because the run is sharded\n");
  });

  it("writes a complete run", async () => {
    expect((await run("passed")).page).toBe(true);
  });
});
