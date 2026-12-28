import { hasNoWidth, isDirectionMark, type Cell, type CellRow } from "./svg.js";

export type Replacement = [pattern: RegExp | string, replacement: string];

const WIDE_RANGES: [number, number][] = [
  [0x1100, 0x115f],
  [0x2e80, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x20000, 0x3fffd],
];

function charWidth(char: string): 0 | 1 | 2 {
  const code = char.codePointAt(0)!;
  if ((code >= 0x300 && code <= 0x36f) || (code >= 0x200b && code <= 0x200f)) return 0;
  // A flag is two regional indicators of one column each
  if (/(?!\p{Regional_Indicator})\p{Emoji_Presentation}/u.test(char)) return 2;
  return WIDE_RANGES.some(([lo, hi]) => code >= lo && code <= hi) ? 2 : 1;
}

export function rowText(row: CellRow): string {
  return row.map((cell) => (cell.width === 0 ? "" : cell.chars)).join("");
}

// Mirrors translateToString(true): trailing blank cells are not content.
export function contentWidth(row: CellRow): number {
  for (let i = row.length - 1; i >= 0; i--) {
    const cell = row[i]!;
    if (cell.width > 0 && cell.chars.trim() !== "") return i + cell.width;
  }
  return 0;
}

// A blank with a background or inverse colors still shows as a block, so it
// counts here even though translateToString(true) would trim it.
export function paintedWidth(row: CellRow): number {
  for (let i = row.length - 1; i >= 0; i--) {
    const cell = row[i]!;
    if (cell.width > 0 && (cell.chars.trim() !== "" || cell.inverse || cell.bg.kind !== "default"))
      return i + cell.width;
  }
  return 0;
}

// The text as String.prototype.replace writes it, and where in the line each of its characters
// comes from. What the rule writes itself has no place there.
function expand(
  template: string,
  line: string,
  groups: RegExpIndicesArray,
): { text: string; places: (number | undefined)[] } {
  let text = "";
  const places: (number | undefined)[] = [];
  const add = (part: string, place?: number) => {
    text += part;
    for (let i = 0; i < part.length; i++) places.push(place === undefined ? place : place + i);
  };
  // A group that exists but did not take part is empty.
  const bring = (group: [number, number] | undefined) => {
    if (group) add(line.slice(...group), group[0]);
  };
  let end = 0;
  template.replace(/\$(\$|&|\d{1,2}|<[^>]*>)/g, (token, key: string, at: number) => {
    add(template.slice(end, at));
    end = at + token.length;
    const n = Number(key);
    const first = Number(key[0]);
    if (key === "$") add("$");
    else if (key === "&") bring(groups[0]);
    // Without named groups $<name> stays as written.
    else if (key.startsWith("<") && groups.groups) bring(groups.groups[key.slice(1, -1)]);
    else if (n >= 1 && n < groups.length) bring(groups[n]);
    // $nm falls back to $n followed by m when group nm does not exist.
    else if (key.length === 2 && first >= 1 && first < groups.length) {
      bring(groups[first]);
      add(key[1]!);
    } else add(token);
    return token;
  });
  add(template.slice(end));
  return { text, places };
}

const BLANK_CELL: Cell = {
  chars: " ",
  width: 1,
  fg: { kind: "default" },
  bg: { kind: "default" },
  bold: false,
  underline: false,
  inverse: false,
};

// Behind a letter a direction mark takes no column, and xterm keeps it in the cell of the letter. A
// rule can match one without the other, so it gets a cell without a width while the rules run.
function splitMarks(row: CellRow): Cell[] {
  const cells: Cell[] = [];
  let marks = "";
  row.forEach((cell, i) => {
    if (cell.chars.length > 1) {
      const letter = hasNoWidth(cell.chars)
        ? cell.chars[0]!
        : cell.chars.split(/[\u061c\u2066-\u2069]/)[0]!;
      cells.push({ ...cell, chars: letter });
      marks = cell.chars.slice(letter.length);
    } else cells.push(cell);
    // The second half of a wide letter comes first
    if (cell.width === 2 && row[i + 1]?.width === 0) return;
    for (const chars of marks) cells.push({ ...cell, chars, width: 0 });
    marks = "";
  });
  return cells;
}

const hasColumn = (cell: Cell): boolean => cell.width > 0 || cell.chars === "";

// Puts a mark into the cell of the letter before it
export function joinMark(row: CellRow, { chars }: Cell): void {
  const letter = row.findLastIndex(({ width }) => width > 0);
  if (letter >= 0) row[letter] = { ...row[letter]!, chars: row[letter]!.chars + chars };
}

function joinMarks(cells: Cell[]): CellRow {
  const row: CellRow = [];
  for (const cell of cells) {
    if (hasColumn(cell)) row.push(cell);
    else joinMark(row, cell);
  }
  return row;
}

interface Span {
  from: number;
  to: number;
  text: string;
  // The cell that each character of the text comes from. A mark that the rule writes itself stands
  // for the next such mark in the match that no group brings back
  cells: (Cell | undefined)[];
}

function findSpans(
  cells: Cell[],
  pattern: RegExp | string,
  replacement: string,
  fixedWidth: boolean,
): Span[] {
  const cellOf: number[] = [];
  let text = "";
  cells.forEach(({ chars }, index) => {
    for (let i = 0; i < chars.length; i++) cellOf.push(index);
    text += chars;
  });
  cellOf.push(cells.length);

  const literal = typeof pattern === "string";
  const regex = literal ? new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g") : pattern;
  // Finds a match again to say where its groups are. The callback below isn't told
  const located = new RegExp(regex.source, `${regex.flags.replace(/[dgy]/g, "")}dy`);
  const spans: Span[] = [];
  text.replace(regex, (...args: unknown[]) => {
    const match = args[0] as string;
    const offset = args.find((arg) => typeof arg === "number") as number;
    const end = offset + match.length;
    const from = cellOf[offset]!;
    const to = cellOf[end]!;
    // An insertion cannot keep columns, so only a variable-width row takes one.
    if (to > from || !fixedWidth) {
      located.lastIndex = offset;
      const expanded = literal
        ? { text: replacement, places: [] }
        : expand(replacement, text, located.exec(text)!.indices!);
      const brought = new Set(expanded.places);
      const marks = Map.groupBy(
        Array.from(match.split(""), (_, i) => end - 1 - i).filter(
          (place) => hasNoWidth(text[place]!) && !brought.has(place),
        ),
        (place) => text[place]!,
      );
      spans.push({
        from,
        to,
        text: expanded.text,
        cells: Array.from(expanded.text.split(""), (char, i) => {
          const place = expanded.places[i] ?? marks.get(char)?.pop();
          return place === undefined ? place : cells[cellOf[place]!];
        }),
      });
    }
    return match;
  });
  return spans;
}

function cellsFor(
  { text, cells }: Span,
  source: (index: number) => Cell,
  limit: number | null,
  atStart: boolean,
  markColumns: number,
): Cell[] {
  const out: Cell[] = [];
  // Whether each mark had a column in the match, and how many of them did. A new one is undefined
  const before: (boolean | undefined)[] = [];
  cells.forEach((cell, i) => {
    if (hasNoWidth(text[i]!)) before.push(cell && cell.width > 0 && cell.chars[0] === text[i]);
  });
  let mark = 0;
  let kept = before.filter(Boolean).length;
  // The columns for marks: in a command those they had in the match, on a screen all that would be
  // blank behind the new text
  let room = markColumns;
  if (limit !== null) {
    room = limit;
    for (const char of text) if (!isDirectionMark(char)) room -= charWidth(char);
  }
  let used = 0;
  for (const char of text) {
    let width = charWidth(char);
    if (hasNoWidth(char)) {
      // What had a column in the match keeps it, if the letters leave one. A new direction mark
      // takes a column that is left. On a screen the one at the start of a line is one of them too.
      const isMark = isDirectionMark(char);
      const had = before[mark++];
      width = room > 0 && (had ?? (isMark && room > kept)) ? 1 : 0;
      if (limit !== null && isMark && atStart && out.length === 0) width = 1;
      if (!isMark && width === 0) continue;
      if (had) kept--;
      room -= width;
    }
    if (limit !== null && used + width > limit) break;
    const base = source(used);
    out.push({ ...base, chars: char, width });
    if (width === 2) out.push({ ...source(used + 1), chars: "", width: 0 });
    used += width;
  }
  if (limit !== null) {
    for (; used < limit; used++) out.push({ ...source(used), chars: " ", width: 1 });
  }
  return out;
}

// Replacement text takes the attributes of the cell at the same column, so a
// masked value keeps its color. Fixed width keeps every later cell in place;
// otherwise the row simply gets shorter or longer.
export function replaceRow(
  row: CellRow,
  replace: Replacement[],
  fixedWidth: boolean,
): { row: CellRow; end: number } {
  const end = contentWidth(row);
  let head = splitMarks(row.slice(0, end));
  const tail = row.slice(end);
  for (const [pattern, replacement] of replace) {
    const current = head;
    const spans = findSpans(current, pattern, replacement, fixedWidth);
    if (spans.length === 0) continue;
    // One pass over the spans in order keeps many matches on a long line linear.
    head = [];
    let atStart = true;
    const push = (cell: Cell) => {
      // At the start of a line the terminal gives a mark a column
      head.push(atStart && hasNoWidth(cell.chars) ? { ...cell, width: 1 } : cell);
      if (cell.chars !== "") atStart = false;
    };
    let at = 0;
    for (const span of spans) {
      for (; at < span.from; at++) push(current[at]!);
      const insertion = span.to === span.from;
      const columns = current.slice(span.from, span.to).filter(hasColumn);
      const source = (i: number): Cell =>
        insertion
          ? (current[Math.min(span.from, current.length - 1)] ?? BLANK_CELL)
          : (columns[Math.min(i, columns.length - 1)] ?? current[span.from]!);
      const limit = fixedWidth ? columns.length : null;
      const markColumns = columns.filter(({ chars }) => hasNoWidth(chars)).length;
      for (const cell of cellsFor(span, source, limit, atStart, markColumns)) push(cell);
      at = span.to;
    }
    for (; at < current.length; at++) push(current[at]!);
  }
  const joined = joinMarks(head);
  return { row: [...joined, ...tail], end: joined.length };
}
