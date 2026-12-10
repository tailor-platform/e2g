import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { isInside, relativePath } from "./paths.js";
import type { Manifest, Op } from "./types.js";

const swapCase = (name: string) =>
  name.replace(/[a-z]/gi, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));

export interface ProbeFs {
  statSync(path: string): { ino: number | bigint; dev: number | bigint; isDirectory(): boolean };
  writeFileSync(path: string, data: string, options: { flag: "wx" }): void;
  rmSync(path: string, options: { force: true }): void;
}

const nodeFs: ProbeFs = { statSync, writeFileSync, rmSync };

function nearestDir(dir: string, fs: ProbeFs): string | null {
  for (let at = dir; ; at = dirname(at)) {
    try {
      if (fs.statSync(at).isDirectory()) return at;
    } catch {}
    if (dirname(at) === at) return null;
  }
}

function sameFile(a: string, b: string, fs: ProbeFs): boolean {
  try {
    const x = fs.statSync(a);
    const y = fs.statSync(b);
    return x.ino === y.ino && x.dev === y.dev;
  } catch {
    return false;
  }
}

/**
 * Whether the file system holding `dir`, or its nearest existing ancestor, treats paths that differ only in
 * case as one file. Only names inside that directory are probed, so a volume mounted under a root with other
 * rules is judged by its own.
 */
export function caseInsensitive(dir: string, fs: ProbeFs = nodeFs): boolean {
  const fallback = process.platform === "darwin" || process.platform === "win32";
  const at = nearestDir(dir, fs);
  if (at === null) return fallback;
  const probe = join(at, `.e2g-case-${process.pid}-${Math.random().toString(36).slice(2)}-Probe`);
  try {
    fs.writeFileSync(probe, "", { flag: "wx" });
  } catch {
    // a read-only directory: compare its own name under another spelling, keeping its parent as it is
    const name = basename(at);
    const other = join(dirname(at), swapCase(name));
    return other === at ? fallback : sameFile(at, other, fs);
  }
  try {
    return sameFile(probe, join(at, swapCase(basename(probe))), fs);
  } finally {
    fs.rmSync(probe, { force: true });
  }
}

export const EMPTY_MANIFEST: Manifest = { schemaVersion: 2, pages: [], shots: [], tests: {} };

export function readFile(path: string): Buffer | null {
  try {
    return readFileSync(path);
  } catch {
    return null;
  }
}

const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === "string");

const testsRecord = (value: unknown): value is Record<string, string[]> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every(strings);

export function parseManifest(data: Buffer): Manifest | null {
  try {
    const m = JSON.parse(data.toString("utf8")) as Partial<Manifest> | null;
    if (m?.schemaVersion === 2 && strings(m.pages) && strings(m.shots) && testsRecord(m.tests))
      return { schemaVersion: 2, pages: m.pages, shots: m.shots, tests: m.tests };
  } catch {}
  return null;
}

const sortedKeys = <T>(record: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** `null` when the file exists but is not a version 2 manifest, so it must be left as it is. */
export function readManifest(path: string): Manifest | null {
  const data = readFile(path);
  return data ? parseManifest(data) : EMPTY_MANIFEST;
}

// a crash mid-write leaves the old file or the new one, never half of either
function writeAtomic(path: string, data: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, data);
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

export function writeManifest(path: string, manifest: Manifest): void {
  const data = { ...manifest, tests: sortedKeys(manifest.tests) };
  writeAtomic(path, `${JSON.stringify(data, null, 2)}\n`);
}

// null when the directory is already gone, as after an earlier delete in the same directory
function isEmpty(dir: string): boolean | null {
  try {
    return readdirSync(dir).length === 0;
  } catch {
    return null;
  }
}

// removes the directories a delete left empty, up to but never including a root
function removeEmptyParents(file: string, roots: string[]): void {
  for (let dir = dirname(file); roots.some((root) => isInside(root, dir)); dir = dirname(dir)) {
    const empty = isEmpty(dir);
    if (empty === false) return;
    if (empty) rmdirSync(dir);
  }
}

type Write = Extract<Op, { op: "write" }>;

// plan renders pages as text and passes shots as PNG bytes
const isPage = (op: Write) => typeof op.data === "string";

/** Deletes, then shots, then pages, so a page never points at a shot that was not written. */
export function apply(ops: Op[], roots: string[]): void {
  const writes = ops.filter((op): op is Write => op.op === "write");
  for (const op of ops) if (op.op === "delete") rmSync(op.path, { force: true });
  for (const op of ops) if (op.op === "delete") removeEmptyParents(op.path, roots);
  for (const op of writes.filter((w) => !isPage(w))) writeAtomic(op.path, op.data);
  for (const op of writes.filter(isPage)) writeAtomic(op.path, op.data);
}

// A page may be written before the run ends, so until the plan's manifest lands, its record must hold every
// test that built either version of it: a filtered run then rewrites it only after all of them ran.
function unionTests(a: Manifest["tests"], b: Manifest["tests"]): Manifest["tests"] {
  const tests: Manifest["tests"] = { ...a };
  for (const [entry, keys] of Object.entries(b))
    tests[entry] = [
      ...new Set([...(Object.hasOwn(tests, entry) ? tests[entry]! : []), ...keys]),
    ].sort();
  return tests;
}

function withWrites(
  manifest: Manifest,
  ops: Op[],
  manifestDir: string,
  planned: Manifest | null,
): Manifest {
  const writes = ops.filter((op): op is Write => op.op === "write");
  const merge = (old: string[], added: Write[]) =>
    [...new Set([...old, ...added.map((w) => relativePath(manifestDir, w.path))])].sort();
  return {
    schemaVersion: 2,
    pages: merge(manifest.pages, writes.filter(isPage)),
    shots: merge(
      manifest.shots,
      writes.filter((w) => !isPage(w)),
    ),
    tests: unionTests(manifest.tests, planned?.tests ?? {}),
  };
}

const sameEntries = (a: Manifest, b: Manifest) =>
  JSON.stringify([a.pages, a.shots, sortedKeys(a.tests)]) ===
  JSON.stringify([b.pages, b.shots, sortedKeys(b.tests)]);

export interface Commit {
  ops: Op[];
  roots: string[];
  /** `null` leaves the manifest file as it is. */
  manifestPath: string | null;
  previous: Manifest;
  manifest: Manifest | null;
}

/**
 * Lists every file about to be written in the manifest first, so a crash part way through leaves no
 * written file that a later prune cannot find; the plan's manifest replaces it once all ops are done.
 */
export function commit({ ops, roots, manifestPath, previous, manifest }: Commit): void {
  if (manifestPath) {
    const pending = withWrites(previous, ops, dirname(manifestPath), manifest);
    if (!sameEntries(pending, previous)) writeManifest(manifestPath, pending);
  }
  apply(ops, roots);
  if (manifestPath && manifest) writeManifest(manifestPath, manifest);
}
