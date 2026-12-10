import { win32 } from "node:path";
import { describe, expect, it } from "vitest";
import {
  collectPages,
  type CollectedShot,
  type ExpectedTest,
  type TestOutcome,
} from "../src/core/collect.js";
import { isShot, type Block, type GuideRecord, type TakenShot } from "../src/types.js";

const ROOT = "/repo";
const png = (s: string) => Buffer.from(s);

function test_(id: string, over: Partial<ExpectedTest> = {}): ExpectedTest {
  return {
    id,
    slug: "intro",
    locale: "en",
    locales: ["en"],
    variants: [],
    file: "/repo/e2e/intro.spec.ts",
    titles: [id],
    line: 1,
    column: 1,
    ...over,
  };
}

function passed(
  blocks: Block<TakenShot, null>[],
  opts: { meta?: unknown; shots?: string[] } = {},
): TestOutcome {
  const record: GuideRecord<unknown> = {
    schemaVersion: 1,
    slug: "intro",
    locale: "en",
    meta: opts.meta ?? { title: "Intro" },
    blocks,
  };
  const names =
    opts.shots ??
    blocks.flatMap((b) =>
      b.kind === "step"
        ? b.items.flatMap((s) => (isShot(s) || s.kind === "screen" ? [s.name] : []))
        : [],
    );
  return { ok: true, record, shots: new Map(names.map((n) => [n, png(n)])) };
}

const say = (text: string): Block<TakenShot, null> => ({ kind: "say", text });
const screen = (name: string, text = "ready"): Block<TakenShot, null> => ({
  kind: "step",
  text: name,
  items: [
    { kind: "command", command: "tool run", output: "ok" },
    { kind: "screen", name, alt: name, text, image: null },
  ],
});
const step = (text: string, name?: string): Block<TakenShot, null> => ({
  kind: "step",
  text,
  items: name ? [{ kind: "shot", name, alt: name, regions: [] }] : [],
});

describe("collectPages", () => {
  it("joins blocks in source order", () => {
    const expected = [
      test_("c", { line: 9, column: 1 }),
      test_("b", { line: 3, column: 7 }),
      test_("a", { line: 3, column: 2 }),
    ];
    const results = new Map([
      ["a", passed([say("A")])],
      ["b", passed([say("B")])],
      ["c", passed([say("C")])],
    ]);
    const { pages, errors, incomplete } = collectPages(expected, results, ROOT);
    expect(errors).toEqual([]);
    expect(incomplete).toEqual([]);
    expect(pages).toHaveLength(1);
    expect(pages[0]!.blocks).toEqual([say("A"), say("B"), say("C")]);
  });

  it("block locations are relative to the rootDir", () => {
    const at = (file: string) => ({ file, line: 4, column: 3 });
    const results = new Map([
      [
        "a",
        passed([
          { ...say("A"), location: at("/repo/e2e/intro.spec.ts") },
          { ...step("B"), location: at("/repo/e2e/pages/members.ts") },
          step("C"),
        ]),
      ],
    ]);
    const { pages } = collectPages([test_("a")], results, ROOT);
    expect(pages[0]!.blocks).toEqual([
      { ...say("A"), location: at("e2e/intro.spec.ts") },
      { ...step("B"), location: at("e2e/pages/members.ts") },
      step("C"),
    ]);
  });

  it("meta comes from the first test", () => {
    const expected = [test_("b", { line: 5 }), test_("a", { line: 1 })];
    const results = new Map([
      ["a", passed([say("A")], { meta: { title: "T" } })],
      ["b", passed([say("B")], { meta: { title: "T" } })],
    ]);
    const { pages } = collectPages(expected, results, ROOT);
    expect(pages[0]!.meta).toEqual({ title: "T" });
    expect(pages[0]!.slug).toBe("intro");
    expect(pages[0]!.locale).toBe("en");
  });

  it("differing meta is an error", () => {
    const expected = [test_("a", { line: 1 }), test_("b", { line: 5 })];
    const results = new Map([
      ["a", passed([say("A")], { meta: { title: "One" } })],
      ["b", passed([say("B")], { meta: { title: "Two" } })],
    ]);
    const { pages, errors } = collectPages(expected, results, ROOT);
    expect(pages).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("intro/en");
    expect(errors[0]).toContain("meta");
  });

  it("duplicate shot name in a page is an error", () => {
    const expected = [test_("a", { line: 1 }), test_("b", { line: 5 })];
    const results = new Map([
      ["a", passed([step("Open", "menu")])],
      ["b", passed([step("Again", "menu")])],
    ]);
    const { pages, errors } = collectPages(expected, results, ROOT);
    expect(pages).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("intro/en");
    expect(errors[0]).toContain("menu");
  });

  it("screen and shot names share one namespace", () => {
    const expected = [test_("a", { line: 1 }), test_("b", { line: 5 })];
    const results = new Map([
      ["a", passed([step("Open", "x")])],
      ["b", passed([screen("x")])],
    ]);
    const { errors } = collectPages(expected, results, ROOT);
    expect(errors).toEqual(["page intro/en uses the shot name x more than once"]);
  });

  it("carries a screen's svg and a command through", () => {
    const results = new Map([["a", passed([screen("choose")])]]);
    const { pages, errors } = collectPages([test_("a")], results, ROOT);
    expect(errors).toEqual([]);
    expect(pages[0]!.blocks[0]).toEqual({
      kind: "step",
      text: "choose",
      items: [
        { kind: "command", command: "tool run", output: "ok" },
        {
          kind: "screen",
          name: "choose",
          alt: "choose",
          text: "ready",
          image: { svg: png("choose") },
        },
      ],
    });
  });

  it("a screen without its svg leaves the page incomplete", () => {
    const outcome = passed([screen("choose")], { shots: [] });
    const { pages, incomplete } = collectPages([test_("a")], new Map([["a", outcome]]), ROOT);
    expect(pages).toEqual([]);
    expect(incomplete).toHaveLength(1);
    expect(incomplete).toEqual(["intro/en (a screen has no SVG attachment)"]);
  });

  it("variants must agree on command and screen text", () => {
    const variants = ["a", "b"];
    const expected = [
      test_("a", { variant: "a", variants }),
      test_("b", { variant: "b", variants }),
    ];
    const withOutput = (output: string): Block<TakenShot, null> => ({
      kind: "step",
      text: "Run",
      items: [{ kind: "command", command: "tool run", output }],
    });
    const message = "page intro/en has different steps, paragraphs or shots in variants a and b";
    const output = collectPages(
      expected,
      new Map([
        ["a", passed([withOutput("one")])],
        ["b", passed([withOutput("two")])],
      ]),
      ROOT,
    );
    expect(output.errors).toEqual([message]);
    const text = collectPages(
      expected,
      new Map([
        ["a", passed([screen("choose", "one")])],
        ["b", passed([screen("choose", "two")])],
      ]),
      ROOT,
    );
    expect(text.errors).toEqual([message]);
    const svg = passed([screen("choose")]);
    svg.shots.set("choose", png("other"));
    const bytes = collectPages(
      expected,
      new Map([
        ["a", passed([screen("choose")])],
        ["b", svg],
      ]),
      ROOT,
    );
    expect(bytes.errors).toEqual([message]);
    const same = collectPages(
      expected,
      new Map([
        ["a", passed([screen("choose")])],
        ["b", passed([screen("choose")])],
      ]),
      ROOT,
    );
    expect(same.errors).toEqual([]);
    expect(same.pages).toHaveLength(1);
  });

  it("several spec files is an error", () => {
    const expected = [
      test_("a", { file: "/repo/e2e/one.spec.ts" }),
      test_("b", { file: "/repo/e2e/two.spec.ts" }),
    ];
    const results = new Map([
      ["a", passed([say("A")])],
      ["b", passed([say("B")])],
    ]);
    const { pages, errors } = collectPages(expected, results, ROOT);
    expect(pages).toEqual([]);
    expect(errors).toEqual([
      "page intro/en is built from several spec files (e2e/one.spec.ts, e2e/two.spec.ts)",
    ]);
  });

  it("a failed or skipped test makes the page incomplete", () => {
    const expected = [
      test_("a", { line: 1 }),
      test_("b", { line: 5 }),
      test_("c", { slug: "other", line: 1, file: "/repo/e2e/other.spec.ts" }),
    ];
    const results = new Map<string, TestOutcome>([
      ["a", passed([say("A")])],
      ["b", { ...passed([say("B")]), ok: false }],
    ]);
    const { pages, incomplete, errors } = collectPages(expected, results, ROOT);
    expect(errors).toEqual([]);
    expect(pages).toEqual([]);
    expect(incomplete).toHaveLength(2);
    expect(incomplete[0]).toMatch(/^intro\/en /);
    expect(incomplete[1]).toMatch(/^other\/en /);
  });

  it("flaky uses the last result", () => {
    // the caller keeps only the last result per test, so a flaky test arrives as one passing outcome
    const results = new Map([["a", passed([step("Open", "menu")])]]);
    results.get("a")!.shots.set("menu", png("retry"));
    const { pages } = collectPages([test_("a")], results, ROOT);
    const [shot] = (pages[0]!.blocks[0] as { items: CollectedShot[] }).items;
    expect(shot!.images[0]!.png).toEqual(png("retry"));
  });

  it("a page missing a locale is incomplete", () => {
    const expected = [test_("a", { locale: "en", locales: ["en", "ja"] })];
    const results = new Map([["a", passed([say("A")])]]);
    const { pages, incomplete } = collectPages(expected, results, ROOT);
    expect(pages.map((p) => `${p.slug}/${p.locale}`)).toEqual(["intro/en"]);
    expect(incomplete).toEqual(["intro/ja (no test of it ran for locale ja)"]);
  });

  it("a page without shot attachments is skipped", () => {
    const results = new Map([["a", passed([step("Open", "menu")], { shots: [] })]]);
    const { pages, incomplete, errors } = collectPages([test_("a")], results, ROOT);
    expect(errors).toEqual([]);
    expect(pages).toEqual([]);
    expect(incomplete).toHaveLength(1);
    expect(incomplete[0]).toMatch(/^intro\/en /);
    expect(incomplete[0]).toContain("guideShots");
  });

  it("an unreadable guide attachment makes the page incomplete", () => {
    const results = new Map([
      ["a", { ...passed([say("A")]), problem: "a shot attachment could not be read" }],
    ]);
    const { pages, incomplete, errors } = collectPages([test_("a")], results, ROOT);
    expect(errors).toEqual([]);
    expect(pages).toEqual([]);
    expect(incomplete).toEqual(["intro/en (a shot attachment could not be read)"]);
  });

  it("a step without a shot needs no attachment", () => {
    const results = new Map([["a", passed([step("Just read")], { shots: [] })]]);
    const { pages, incomplete } = collectPages([test_("a")], results, ROOT);
    expect(incomplete).toEqual([]);
    expect(pages[0]!.blocks).toEqual([step("Just read")]);
  });

  it("source is relative to rootDir with /", () => {
    const results = new Map([["a", passed([say("A")])]]);
    const posix = collectPages(
      [test_("a", { file: "/repo/e2e/deep/intro.spec.ts" })],
      results,
      ROOT,
    );
    expect(posix.pages[0]!.source).toBe("e2e/deep/intro.spec.ts");
    const windows = collectPages(
      [test_("a", { file: win32.join("C:\\repo", "e2e", "deep", "intro.spec.ts") })],
      results,
      "C:\\repo",
    );
    expect(windows.pages[0]!.source).toBe("e2e/deep/intro.spec.ts");
  });

  describe("variants", () => {
    const variants = ["desktop", "mobile"];
    const in_ = (variant: string, id = variant, over: Partial<ExpectedTest> = {}) =>
      test_(id, { variant, variants, ...over });
    const region = (x: number) => ({ x, y: 0, width: 0.1, height: 0.1 });
    function taken(variant: string, blocks: Block<TakenShot, null>[], x = 0): TestOutcome {
      const outcome = passed(blocks);
      for (const name of outcome.shots.keys()) outcome.shots.set(name, png(`${variant}-${name}`));
      outcome.record.blocks = blocks.map((b) =>
        b.kind === "step"
          ? {
              ...b,
              items: b.items.map((s) => (isShot(s) ? { ...s, regions: [region(x)] } : s)),
            }
          : b,
      );
      return outcome;
    }

    it("joins the variants of a page into one, with an image per variant in the variants' order", () => {
      const expected = [in_("mobile"), in_("desktop")];
      const results = new Map([
        ["mobile", taken("mobile", [say("Hi"), step("Open", "menu")], 0.5)],
        ["desktop", taken("desktop", [say("Hi"), step("Open", "menu")], 0.2)],
      ]);
      const { pages, errors, incomplete } = collectPages(expected, results, ROOT);
      expect(errors).toEqual([]);
      expect(incomplete).toEqual([]);
      expect(pages).toHaveLength(1);
      expect(pages[0]!.blocks).toEqual([
        say("Hi"),
        {
          kind: "step",
          text: "Open",
          items: [
            {
              kind: "shot",
              name: "menu",
              alt: "menu",
              images: [
                { variant: "desktop", regions: [region(0.2)], png: png("desktop-menu") },
                { variant: "mobile", regions: [region(0.5)], png: png("mobile-menu") },
              ],
            },
          ],
        },
      ]);
    });

    it("a page lists the keys of the tests that built it, once across variants", () => {
      const one = { titles: ["group", "one"], line: 1 };
      const two = { titles: ["two"], line: 9 };
      const expected = [
        in_("desktop", "d1", one),
        in_("desktop", "d2", two),
        in_("mobile", "m1", one),
        in_("mobile", "m2", two),
      ];
      const results = new Map(
        ["d1", "d2", "m1", "m2"].map((id) => [
          id,
          taken(id[0] === "d" ? "desktop" : "mobile", [say(id.slice(1))]),
        ]),
      );
      const { pages, errors, incomplete } = collectPages(expected, results, ROOT);
      expect(errors).toEqual([]);
      expect(incomplete).toEqual([]);
      expect(pages[0]!.tests).toEqual([
        "e2e/intro.spec.ts > group > one",
        "e2e/intro.spec.ts > two",
      ]);
    });

    it("a page without variants has one image without a variant", () => {
      const results = new Map([["a", passed([step("Open", "menu")])]]);
      const { pages } = collectPages([test_("a")], results, ROOT);
      const [shot] = (pages[0]!.blocks[0] as { items: CollectedShot[] }).items;
      expect(shot!.images).toEqual([{ regions: [], png: png("menu") }]);
    });

    it("a variant that did not run leaves the page incomplete", () => {
      const results = new Map([["desktop", taken("desktop", [say("Hi")])]]);
      const { pages, incomplete } = collectPages([in_("desktop")], results, ROOT);
      expect(pages).toEqual([]);
      expect(incomplete).toEqual(["intro/en (no test of it ran for variant mobile)"]);
    });

    it("a test that failed in one variant leaves the page incomplete", () => {
      const results = new Map<string, TestOutcome>([
        ["desktop", taken("desktop", [say("Hi")])],
        ["mobile", { ...taken("mobile", [say("Hi")]), ok: false }],
      ]);
      const { pages, incomplete, errors } = collectPages(
        [in_("desktop"), in_("mobile")],
        results,
        ROOT,
      );
      expect(errors).toEqual([]);
      expect(pages).toEqual([]);
      expect(incomplete).toEqual([
        "intro/en (a test failed, was skipped or did not run in variant mobile)",
      ]);
    });

    it("steps that differ between variants are an error", () => {
      const results = new Map([
        ["desktop", taken("desktop", [step("Open", "menu")])],
        ["mobile", taken("mobile", [step("Tap the menu", "menu")])],
      ]);
      const { pages, errors } = collectPages([in_("desktop"), in_("mobile")], results, ROOT);
      expect(pages).toEqual([]);
      expect(errors).toEqual([
        "page intro/en has different steps, paragraphs or shots in variants desktop and mobile",
      ]);
    });

    it("a shot taken in only one variant is an error", () => {
      const results = new Map([
        ["desktop", taken("desktop", [step("Open")])],
        ["mobile", taken("mobile", [step("Open", "menu")])],
      ]);
      const { errors } = collectPages([in_("desktop"), in_("mobile")], results, ROOT);
      expect(errors).toEqual([
        "page intro/en has different steps, paragraphs or shots in variants desktop and mobile",
      ]);
    });

    it("meta that differs between variants is an error", () => {
      const desktop = taken("desktop", [say("Hi")]);
      const mobile = taken("mobile", [say("Hi")]);
      mobile.record.meta = { title: "Other" };
      const results = new Map([
        ["desktop", desktop],
        ["mobile", mobile],
      ]);
      const { errors } = collectPages([in_("desktop"), in_("mobile")], results, ROOT);
      expect(errors).toEqual(["page intro/en has differing meta in variants desktop and mobile"]);
    });

    it("block locations come from the first variant", () => {
      const at = (line: number) => ({ file: "/repo/e2e/intro.spec.ts", line, column: 3 });
      const results = new Map([
        ["desktop", taken("desktop", [{ ...say("Hi"), location: at(4) }])],
        ["mobile", taken("mobile", [{ ...say("Hi"), location: at(9) }])],
      ]);
      const { pages } = collectPages([in_("desktop"), in_("mobile")], results, ROOT);
      expect(pages[0]!.blocks).toEqual([
        { ...say("Hi"), location: { file: "e2e/intro.spec.ts", line: 4, column: 3 } },
      ]);
    });
  });
});
