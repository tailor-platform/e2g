import { describe, expect, it } from "vitest";
import { createTerminal, renderTerminal, snapshot } from "../src/terminal/render.js";
import { replaceRow, rowText, type Replacement } from "../src/terminal/replace.js";
import type { Cell } from "../src/terminal/svg.js";

const svgRows = (svg: string) => {
  const height = Number(/height="([\d.]+)"/.exec(svg)![1]);
  return Math.round((height - 20) / 24);
};

describe("renderTerminal", () => {
  it("keeps only the final state of carriage-return redraws", async () => {
    expect((await renderTerminal("10%\r55%\r100%\n")).text).toBe("100%");
  });

  it("strips colors from text", async () => {
    expect((await renderTerminal("\x1b[32mok\x1b[0m")).text).toBe("ok");
  });

  it("blanks concealed text but keeps its columns", async () => {
    expect((await renderTerminal("a\x1b[8msecret\x1b[0mb")).text).toBe("a      b");
    expect((await renderTerminal("a\x1b[8m日本\x1b[0mb")).text).toBe("a    b");
  });

  it("keeps a trailing row of painted blanks without trailing spaces in text", async () => {
    expect((await renderTerminal("\x1b[41m   \x1b[0m")).text).toBe("");
    expect((await renderTerminal("ok\n\x1b[7m  \x1b[0m\n\n")).text).toBe("ok\n");
    expect((await renderTerminal("ok\x1b[44m  \x1b[0m")).text).toBe("ok");
  });

  it("counts a painted row at the bottom of the viewport", async () => {
    const term = createTerminal({ cols: 10, rows: 4 });
    await new Promise<void>((resolve) => term.write("ok\n\x1b[41m  \x1b[0m", resolve));
    expect(snapshot(term, { viewport: true }).text).toBe("ok\n");
    term.dispose();
  });

  it("keeps a line longer than cols whole in text and wraps it in the svg", async () => {
    const { text, svg } = await renderTerminal("a".repeat(85), { cols: 80 });
    expect(text).toBe("a".repeat(85));
    expect(svgRows(svg)).toBe(2);
  });

  it("keeps a long URL on one line, so it can be copied", async () => {
    const url = `https://example.com/auth/device?code=${"x".repeat(80)}`;
    const { text, svg } = await renderTerminal(`Open ${url}\r\nWaiting...\r\n`, { cols: 40 });
    expect(text).toBe(`Open ${url}\nWaiting...`);
    expect(svg).not.toContain(url);
    expect(svg).toContain("Open https://example.com/auth/device?co");
    expect(svgRows(svg)).toBe(Math.ceil((5 + url.length) / 40) + 1);
  });

  it("throws past scrollback", async () => {
    const out = Array.from({ length: 10_030 }, (_, i) => `line ${i}`).join("\n") + "\n";
    await expect(renderTerminal(out)).rejects.toThrow(/scrollback of 10000 lines/);
  });

  it("passes exactly at the scrollback limit and throws one row over", async () => {
    const opts = { rows: 3, scrollback: 5 };
    const lines = (n: number) => "x\n".repeat(n);
    await expect(renderTerminal(lines(7), opts)).resolves.toBeDefined();
    await expect(renderTerminal(lines(8), opts)).rejects.toThrow(/scrollback of 5 lines/);
  });

  it("throws when wrapped long lines exceed the limit", async () => {
    const opts = { cols: 10, rows: 3, scrollback: 5 };
    await expect(renderTerminal("a".repeat(100), opts)).rejects.toThrow(/scrollback of 5 lines/);
  });

  it("applies replacements to text", async () => {
    const { text } = await renderTerminal("done in 345ms", { replace: [[/\d+ms/g, "12ms"]] });
    expect(text).toBe("done in 12ms");
  });

  it("expands capture groups as String.prototype.replace does", async () => {
    const cases: [string, RegExp, string][] = [
      ["id", /(prefix)?id/, "$1stable"],
      ["id", /(i)d/, "$2-$1"],
      ["id", /(i)d/, "$12"],
      ["id", /id/, "$1"],
      ["id", /(?<a>x)?id/, "[$<a>]"],
      ["id", /id/, "$<x>"],
      ["id", /(i)d/, "[$<x>]"],
      ["id", /(?<a>i)d/, "[$<b>]"],
      ["id", /(?<a>i)d/, "[$<a>]"],
    ];
    for (const [input, pattern, replacement] of cases) {
      const { text } = await renderTerminal(input, { replace: [[pattern, replacement]] });
      expect(text).toBe(input.replace(pattern, replacement));
    }
    expect((await renderTerminal("id", { replace: [[/(prefix)?id/, "$1stable"]] })).text).toBe(
      "stable",
    );
  });

  it("replaces many matches on a long logical line in linear time", () => {
    const cell = (chars: string): Cell => ({
      chars,
      width: 1,
      fg: { kind: "default" },
      bg: { kind: "default" },
      bold: false,
      underline: false,
      inverse: false,
    });
    const line = "abcdefghi:".repeat(10_000);
    const row = [...line].map(cell);
    const started = performance.now();
    const { row: out, end } = replaceRow(row, [[/:/g, "--"]], false);
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(end).toBe(110_000);
    expect(rowText(out.slice(0, 33))).toBe("abcdefghi--abcdefghi--abcdefghi--");
    expect(rowText(out)).toBe(line.replace(/:/g, "--"));
  });

  it("replaces a token that wrapped at cols", async () => {
    const { text, svg } = await renderTerminal("x".repeat(78) + "abc1234567\n", {
      replace: [[/abc\d{7}/g, "ID"]],
    });
    expect(text).toBe("x".repeat(78) + "ID");
    expect(svg).not.toContain("abc");
    expect(svg).not.toContain("4567");
  });

  it("wraps a replaced line again at its new length", async () => {
    const opts = { cols: 10 };
    const shorter = await renderTerminal("aaaaaaaa" + "token" + "bbbbbbbbb\n", {
      ...opts,
      replace: [["token", "T"]],
    });
    expect(shorter.text).toBe("aaaaaaaaTbbbbbbbbb");
    expect(svgRows(shorter.svg)).toBe(2);
    const longer = await renderTerminal("ab" + "token" + "cd\n", {
      ...opts,
      replace: [["token", "a-much-longer-value"]],
    });
    expect(longer.text).toBe("aba-much-longer-valuecd");
    expect(longer.svg).toContain('height="92.00"');
    expect(svgRows(longer.svg)).toBe(3);
  });

  it("moves a wide character that no longer fits to the next row", async () => {
    const { text, svg } = await renderTerminal("abcdefgh日本\n", {
      cols: 10,
      replace: [["a", "aa"]],
    });
    expect(text).toBe("aabcdefgh日本");
    expect(svgRows(svg)).toBe(2);
  });

  it("drops the cell a wrapped wide character left behind", async () => {
    const { text } = await renderTerminal("abcdefghi日本\n", { cols: 10, replace: [["i", ""]] });
    expect(text).toBe("abcdefgh日本");
  });

  it("returns an svg document", async () => {
    expect((await renderTerminal("hi")).svg).toMatch(/^<svg /);
  });
});

describe("zero-length matches", () => {
  it("insert in variable-width mode as String.prototype.replace does", async () => {
    const cases: [string, RegExp, string][] = [
      ["ready", /$/, "!"],
      ["ready", /^/, "> "],
      ["abcabc", /(?=b)/g, "|"],
      ["axxb", /x*/g, "-"],
      ["a b", /\b/g, "|"],
    ];
    for (const [input, pattern, replacement] of cases) {
      const { text } = await renderTerminal(input, { replace: [[pattern, replacement]] });
      expect(text).toBe(input.replace(pattern, replacement));
    }
  });

  it("are ignored at fixed width", async () => {
    const term = createTerminal({ cols: 10, rows: 2 });
    await new Promise<void>((resolve) => term.write("ready", resolve));
    const shot = snapshot(term, {
      viewport: true,
      replace: [
        [/$/, "!"],
        [/^/, ">"],
      ],
    });
    expect(shot.text).toBe("ready");
    term.dispose();
  });
});

describe("snapshot viewport", () => {
  it("replaces per row at fixed width", async () => {
    const term = createTerminal({ cols: 20, rows: 3 });
    await new Promise<void>((resolve) => term.write("id: abcdef end\r\nzz abcdef", resolve));
    const short = snapshot(term, { viewport: true, replace: [[/abcdef/, "ID"]] });
    expect(short.text).toBe("id: ID     end\nzz ID    ");
    const long = snapshot(term, { viewport: true, replace: [[/abcdef/, "0123456789"]] });
    expect(long.text).toBe("id: 012345 end\nzz 012345");
    term.dispose();
  });
});

describe("direction marks", () => {
  const screen = async (output: string, ...replace: Replacement[]) => {
    const term = createTerminal({ cols: 30, rows: 1 });
    await new Promise<void>((resolve) => term.write(output, resolve));
    const shown = snapshot(term, { viewport: true, replace });
    term.dispose();
    return shown;
  };

  it("are apart from the letter in front of them when a rule runs", async () => {
    const cases: [string, Replacement][] = [
      ["Order: \u2068ord-9f2c\u2069 ok", [/ord-\w+/, "****"]],
      ["Order: \u2068ord-9f2c\u2069 ok", [/[\u2066-\u2069]/g, ""]],
      ["Order: \u2068ord-9f2c\u2069 ok", [/\u2068(.*?)\u2069/, "\u2066#$1\u2069"]],
      ["名前: \u2068田中\u2069 ok", [/田中/, "名無し"]],
      // In Hebrew a negative number starts with U+200E
      ["Order: \u2068\u200e-12\u2069 ok", [/[\u2066-\u2069]/g, ""]],
      // Intl.NumberFormat ends a percentage with U+061C in Arabic
      ["٤٢٪\u061c done", [/[٠-٩]+٪/, "100%"]],
      // At the start of a line a mark takes a column
      ["Order: \u2068ord-9f2c\u2069", [/^Order: /, ""]],
      ["\u200eok\u2069 done", [/ok/, ""]],
      ["ord-9f2c\u2069 ok", [/^/, "\u2068"]],
    ];
    for (const [output, [from, to]] of cases) {
      expect(await renderTerminal(output, { replace: [[from, to]] })).toEqual(
        await renderTerminal(output.replace(from, to)),
      );
    }
  });

  it("stay in the text at the start of a line and after a color change", async () => {
    const output =
      "\u2068ord-9f2c\u2069 \x1b[32m\u2068busy\x1b[0m\u2069 \x1b[0m\u2068ok\u2069 \x1b[32m٤٢٪\x1b[0m\u061c";
    const { text, svg } = await renderTerminal(output);
    expect(text).toBe("\u2068ord-9f2c\u2069 \u2068busy\u2069 \u2068ok\u2069 ٤٢٪\u061c");
    // The terminal gives these marks a column, which stays blank
    expect(svg).toMatch(/x="9\.60"[^>]*textLength="76\.80"[^>]*>\u2068ord-9f2c\u2069</);
    expect(svg).toMatch(/x="105\.60"[^>]*textLength="38\.40"[^>]*>\u2068busy</);
    expect(svg).toMatch(/x="172\.80"[^>]*textLength="19\.20"[^>]*>\u2068ok\u2069</);
    expect(svg).toMatch(/x="201\.60"[^>]*textLength="28\.80"[^>]*>٤٢٪</);
    expect(svg.match(/<text /g)).toHaveLength(4);
    // At any width, also where a mark is the first character that doesn't fit
    for (let cols = 2; cols < 25; cols++) {
      expect((await renderTerminal(output, { cols })).text).toBe(text);
      const amount = await renderTerminal("Net \x1b[1m\u2068\u200e-12\u2069", { cols });
      expect(amount.text).toBe("Net \u2068\u200e-12\u2069");
    }
    // Also behind another mark, or the end of the old amount would show
    for (const locale of ["ar-EG", "he-IL"]) {
      const { format } = new Intl.NumberFormat(locale);
      const line = `\u2068${format(-12)}\u2069 USD`;
      const redrawn = await renderTerminal(
        `\u2068\x1b[32m${format(100)}\x1b[0m\u2069 USD\r${line}`,
      );
      expect(redrawn.text).toBe(line);
      expect(redrawn.svg).toMatch(/x="19\.20"[^>]*textLength="67\.20"/);
    }
  });

  it("keep every column of a screen", async () => {
    const whole = /\u2068.*\u2069/;
    const cases: [string, Replacement, string][] = [
      ["id \u2068id-9f2c\u2069!", [/id-\w+/, "****"], "id \u2068****   \u2069!        ready"],
      [
        "id \u2068id-9f2c\u2069!",
        [whole, "\u2068****\u2069"],
        "id \u2068****\u2069   !        ready",
      ],
      // What is cut takes its mark along
      [
        "id \u2068id-9f2c\u2069!",
        [whole, "\u2068number🔒!\u2069"],
        "id \u2068number !        ready",
      ],
      // The new text can use the column of a mark that has one
      ["id \x1b[32m\u2068id-9f2c\u2069\x1b[0m!", [whole, "<number>"], "id <number>!       ready"],
      [
        "id \x1b[32m\u2068id-9f2c\u2069\x1b[0m!",
        [whole, "\u2068<number>\u2069"],
        "id \u2068<number>\u2069!       ready",
      ],
      ["\u2068id-9f2c\u2069!", [whole, "\u2068****\u2069"], "\u2068****\u2069   !          ready"],
      // A new mark takes a column that would be blank
      ["id 123.00!", [/\d+/, "\u061c-1"], "id \u061c-1.00!         ready"],
      [
        "id \x1b[32m\u2068id-9f2c\u2069\x1b[0m!",
        [whole, "\u2068\u2066number\u2069"],
        "id \u2068\u2066number\u2069!       ready",
      ],
      ["id abc!", [/abc/, "\u2068田\u2069"], `id \u2068田\u2069!${" ".repeat(12)}ready`],
      // U+200E only keeps a column that it had, if there is one left
      [
        "id \x1b[32m\u2068\u200e-12\u2069\x1b[0m!",
        [whole, "\u2068\u200e-12\u2069\u2066"],
        "id \u2068\u200e-12\u2069\u2066!          ready",
      ],
      [
        "id \x1b[32m\u2068\u200e-12\u2069\x1b[0m!",
        [whole, "\u2068\u200e-123\u2069"],
        "id \u2068-123\u2069!          ready",
      ],
      [
        "id \u2068\u200e-12\u2069!",
        [whole, "\u2068\u200e-1\u2069"],
        "id \u2068-1\u2069 !            ready",
      ],
      ["id abc!", [/id abc/, "\u200eid a\u200eb"], "id ab !            ready"],
      // The first character of a line has a column, also if a letter has to go
      ["\u200fid-9f2c!", [/id/, "\u2068id"], "\u2068i-9f2c!          ready"],
    ];
    for (const [line, rule, shown] of cases) {
      const output = `${line}\x1b[1m\x1b[20Gready`;
      const { text, svg } = await screen(output, rule);
      expect(text).toBe(shown);
      expect(svg).toContain('<text x="182.40"');
      const colors = (image: string) => new Set(image.match(/fill="[^"]*"/g));
      expect(colors(svg)).toEqual(colors((await screen(output)).svg));
    }
  });

  it("take their column along when a rule moves them", async () => {
    // In Hebrew the second mark is U+200E, which only has a column behind such a mark
    for (const locale of ["ar-EG", "he-IL"]) {
      const amount = `\u2068${new Intl.NumberFormat(locale).format(-12)}\u2069`;
      const line = `${amount} | ord-9f2c`;
      const rules: Replacement[] = [
        [/^(\S+) \| (.*)$/, "[$1] $2"],
        [/ord-\w+$/, "****"],
      ];
      expect((await screen(line, ...rules)).text).toBe(`[${amount}] ****    `);
      expect((await renderTerminal(line, { replace: rules })).text).toBe(`[${amount}] ****`);
    }
    // Also when an earlier rule took the mark in front of it
    const hebrew = await screen(
      "\u2068\u200e-12\u2069 | ord-9f2c",
      [/[\u2066-\u2069]/g, ""],
      [/^(.+) \| (.*)$/, "$1 - $2"],
      [/ord-\w+$/, "****"],
    );
    expect(hebrew.text).toBe(" \u200e-12 - ****    ");
    // In the first amount U+200E is in the cell of the space, so it has no column
    const amounts = "Net \u200e-12 | \x1b[1m\u2068\u200e-34\u2069";
    const swap: Replacement = [/^(.+) \| (.*)$/, "$2 | $1"];
    const swapped = "\u2068\u200e-34\u2069 | Net -12";
    expect((await screen(amounts, swap)).text).toBe(swapped);
    expect((await renderTerminal(amounts, { replace: [swap] })).text).toBe(swapped);
    const kept = await screen(amounts, [/^(.*)$/, "$1"]);
    expect(kept.text).toBe("Net -12 | \u2068\u200e-34\u2069");
    // The same when the rule writes the marks itself
    const written: Replacement[] = [
      [/^.*$/, "Net \u200e-12 | \u2068\u200e-34\u2069"],
      [/^(Net ).*$/, "$1\u200e-12 | \u2068\u200e-34\u2069"],
    ];
    for (const own of written) expect(await screen(amounts, own)).toEqual(kept);
    // One that comes to the start of the line gets a column there, and the other one keeps its own
    const line = "\u2068id \x1b[0m\u2068ord-9f2c\u2069";
    const removed: Replacement[][] = [
      [[/^No (.*)$/, "$1"]],
      [
        ["No ", ""],
        [/^(.*)$/, "$1"],
      ],
    ];
    for (const replace of removed)
      expect(await renderTerminal(`No ${line}`, { replace })).toEqual(await renderTerminal(line));
    // A new mark doesn't get the column of the one behind it, but that of the one it replaces
    const rule: Replacement = [/\u2068(.*?)\u2069/, "\u2066$1\u2069"];
    const joined = "Order: \u2068\x1b[32mord-9f2c\x1b[0m\u2069 ok";
    expect(await screen(joined, rule)).toEqual(await screen(joined.replace(...rule)));
    const apart = "\x1b[1mOrder: \x1b[0m\u2068\x1b[32mord-9f2c\x1b[0m\u2069 ok";
    expect(await renderTerminal(apart, { replace: [rule] })).toEqual(
      await renderTerminal(apart.replace(...rule)),
    );
  });

  it("join the letter in the last column", async () => {
    const line = "Order: \u2068ord-9f2c\x1b[0m\u2069";
    // A row more, and the redraw would leave the old line
    const redrawn = await renderTerminal(`${line}\r\x1b[2KDone`, { cols: 15 });
    expect(redrawn.text).toBe("Done");
    // With one column left, the mark takes it
    const { svg } = await renderTerminal(`${line}!`, { cols: 16 });
    expect(svg).toMatch(/<text x="0\.00" y="35\.00"[^>]*>!</);
    // One that a program puts at the start of the next row stays there
    for (const replace of [[], [[/./g, "$&"]]] satisfies Replacement[][]) {
      const moved = await renderTerminal("Progress: 27%\r\u206842%\u2069 ready!", {
        cols: 10,
        replace,
      });
      expect(moved.svg).toMatch(/<text x="9\.60" y="35\.00"[^>]*>\u206842%/);
      expect(moved.svg).toMatch(/<text x="0\.00" y="55\.00"[^>]*>!</);
    }
    // Without wrapping, a mark with a column would take the place of the last letter
    const { text } = await renderTerminal(`\x1b[?7l${line}`, {
      cols: 15,
      replace: [[/ord-\w{4}/, "****"]],
    });
    expect(text).toBe("Order: \u2068****\u2069");
    // There U+200E joins the mark in front of it, and a rule still sees the two apart
    const bracket = await renderTerminal("Net: \x1b[1m\u2068\u200e-12\u2069", {
      cols: 6,
      replace: [["\u2068", "["]],
    });
    expect(bracket.text).toBe("Net: [\u200e-12\u2069");
    // The same for a line that a rule makes longer
    const longer: [string, number][] = [
      [line, 17],
      ["ord: \x1b[32m\u2068\u200e-12\u2069", 8],
    ];
    for (const [short, cols] of longer) {
      expect(await renderTerminal(short, { cols, replace: [["ord", "order"]] })).toEqual(
        await renderTerminal(short.replace("ord", "order"), { cols }),
      );
    }
    // A wide letter that doesn't fit there leaves its width to the letter in front of it
    const cut = await renderTerminal("\x1b[?7lOrder: \u2068ord-9f2c🔒\u2069", {
      cols: 16,
      replace: [[/ord-\S+\u2069/, "****"]],
    });
    expect(cut.text).toBe("Order: \u2068****");
  });

  it("stay in place when a rule puts everything back", async () => {
    const cases = [
      ["id \u2068田\x1b[41m中\u2069 \x1b[44mok\u2069", "id \u2068田中\u2069 ok\u2069"],
      ["id\u2069\x1b[44m\u2068ok\x1b[0m\u2069 is set", "id\u2069\u2068ok\u2069 is set"],
      ["id\u2069\x1b[44m\u2069ok", "id\u2069\u2069ok"],
      ["\u2068\u200e-12\u2069 ok", "\u2068\u200e-12\u2069 ok"],
      // Without wrapping, a wide letter that doesn't fit leaves its width to the mark
      [`\x1b[?7l${"-".repeat(28)}\x1b[1m\u2068田\u2069`, `${"-".repeat(28)}\u2068\u2069 `],
    ];
    for (const [line, shown] of cases) {
      const before = await screen(line!);
      expect(before.text).toBe(shown);
      expect(await screen(line!, [/^(.*)$/, "$1"])).toEqual(before);
      expect(await screen(line!, [/./g, "$&"])).toEqual(before);
    }
    // Also when the rule writes some of the marks itself
    const [two] = cases[2]!;
    const own: Replacement[] = [
      [/\u2069\u2069/, "\u2069\u2069"],
      [/(\u2069)\u2069/, "$1\u2069"],
      [/\u2069(\u2069)/, "\u2069$1"],
    ];
    for (const rule of own) expect(await screen(two!, rule)).toEqual(await screen(two!));
  });

  it("can be many on one letter", async () => {
    const output = `ok${"\u2069".repeat(200_000)}`;
    expect((await renderTerminal(output)).text).toBe(output);
    const other = await renderTerminal(output, { replace: [["ok", "no"]] });
    expect(other.text).toBe(output.replace("ok", "no"));
    const { text } = await renderTerminal("id", { replace: [[/id/, output]] });
    expect(text).toBe(output);
  });
});
