import {
  isShot,
  type Block,
  type Item,
  type ShotImage,
  type ShotItem,
  type Shot,
} from "../types.js";
import type { CollectedPage, CollectedShot, CollectedSvg } from "./collect.js";
import { directoryOf, isInside, relativePath, resolvePath } from "./paths.js";
import type { GuideOutput, Manifest, Op, PageInfo, RunScope } from "./types.js";

export interface PlanInput {
  scope: RunScope;
  prune: boolean;
  pages: CollectedPage[];
  incomplete: string[];
  errors: string[];
  output: GuideOutput<unknown>;
  shotPath(
    page: PageInfo<unknown>,
    name: string,
    variant: string | undefined,
    ext: "png" | "svg",
  ): string;
  /** Absolute paths other manifests own, which this one must not write. */
  foreign: Set<string>;
  /** Whether the file system treats paths that differ only in case as one file. */
  caseInsensitive: boolean;
  manifestDir: string;
  /** Where the manifest is, to name it in messages. */
  manifestPath: string;
  manifest: Manifest;
  current(path: string): Buffer | null;
  same(a: Buffer, b: Buffer): boolean;
}

export interface Plan {
  ops: Op[];
  manifest: Manifest | null;
  /** What the run left out or kept, for information. */
  messages: string[];
  /** Mistakes in the guides themselves, which fail the run. */
  errors: string[];
}

interface Target {
  owner: string;
  path: string;
  data: string | Buffer;
  kind: "pages" | "shots";
  /** For a page, the keys of the tests that built it. */
  tests?: string[];
}

const because = (reasons: string[]) =>
  reasons.map((reason) => `wrote no guide pages because ${reason}`);

const nothing = (messages: string[], errors: string[] = []): Plan => ({
  ops: [],
  manifest: null,
  messages,
  errors,
});

// the test keys go to the manifest with the page's target, so output.path and render never see them
function targetsOf({ blocks, tests, ...info }: CollectedPage, input: PlanInput): Target[] {
  const owner = `${info.slug}/${info.locale}`;
  const path = input.output.path(info);
  const dir = directoryOf(path);
  const shots: Target[] = [];
  const place = (shot: CollectedShot): ShotItem<Shot> => ({
    kind: "shot",
    name: shot.name,
    alt: shot.alt,
    images: shot.images.map(({ png, ...image }) => {
      const at = input.shotPath(info, shot.name, image.variant, "png");
      shots.push({ owner, path: at, data: png, kind: "shots" });
      // a variant is one the projects set, so one of the registered ones
      return { ...image, src: relativePath(dir, at) } as ShotImage;
    }),
  });
  const placeItem = (item: Item<CollectedShot, CollectedSvg>): Item => {
    if (isShot(item)) return place(item);
    if (item.kind === "command") return item;
    const at = input.shotPath(info, item.name, undefined, "svg");
    shots.push({ owner, path: at, data: item.image.svg, kind: "shots" });
    return { ...item, image: { src: relativePath(dir, at) } };
  };
  const placed = blocks.map((b): Block =>
    b.kind === "say" ? b : { ...b, items: b.items.map(placeItem) },
  );
  const page = { ...info, blocks: placed };
  return [{ owner, path, data: input.output.render(page), kind: "pages", tests }, ...shots];
}

function collisions(targets: Target[], id: Identity): string[] {
  const owners = new Map<string, { owner: string; path: string }>();
  const errors: string[] = [];
  for (const { owner, path } of targets) {
    const first = owners.get(id(path));
    if (first === undefined) owners.set(id(path), { owner, path });
    else if (first.path !== path)
      errors.push(
        first.owner === owner
          ? `page ${owner} writes ${first.path} and ${path}, which are the same file on this file system`
          : `pages ${first.owner} and ${owner} write ${first.path} and ${path}, which are the same file on this file system`,
      );
    else if (first.owner !== owner)
      errors.push(`pages ${first.owner} and ${owner} both write ${path}`);
    // a shots.path that ignores the variant would put every variant's image in one file
    else
      errors.push(
        `page ${owner} writes ${path} more than once; give each variant's shots their own path`,
      );
  }
  return errors;
}

// the manifest's directory bounds everything a prune may later delete, so nothing is written outside it
function outsideRoot(targets: Target[], root: string, id: Identity): string[] {
  return targets
    .filter((t) => !isInside(id(root), id(t.path)))
    .map(
      (t) =>
        `page ${t.owner} writes ${t.path}, outside ${root} where the manifest is; put the manifest in the top folder of the generated files`,
    );
}

// a hand-edited entry could name any file, so one outside the manifest's directory is dropped, never deleted
function withinRoot(
  manifest: Manifest,
  root: string,
  id: Identity,
  from: string,
): { manifest: Manifest; ignored: string[] } {
  const ignored: string[] = [];
  const keep = (entries: string[]) =>
    entries.filter((entry) => {
      const inside = isInside(id(root), id(resolvePath(root, entry)));
      if (!inside) ignored.push(`ignored ${entry} in ${from}: it is outside ${root}`);
      return inside;
    });
  return {
    manifest: {
      schemaVersion: 2,
      pages: keep(manifest.pages),
      shots: keep(manifest.shots),
      tests: manifest.tests,
    },
    ignored,
  };
}

function foreignWrites(targets: Target[], foreign: Set<string>, id: Identity): string[] {
  const owned = new Set([...foreign].map(id));
  return targets
    .filter((t) => owned.has(id(t.path)))
    .map((t) => `page ${t.owner} writes ${t.path}, which another manifest owns`);
}

function unchanged(target: Target, input: PlanInput): boolean {
  const old = input.current(target.path);
  if (!old) return false;
  if (typeof target.data === "string") return old.toString("utf8") === target.data;
  if (old.equals(target.data)) return true;
  // sameScreen reads PNGs only; an SVG differs when its bytes do
  if (target.path.endsWith(".svg")) return false;
  try {
    return input.same(old, target.data);
  } catch {
    return false;
  }
}

function produced(targets: Target[], manifestDir: string): Manifest {
  const entries = (kind: Target["kind"]) =>
    targets
      .filter((t) => t.kind === kind)
      .map((t) => relativePath(manifestDir, t.path))
      .sort();
  const tests = Object.fromEntries(
    targets
      .filter((t) => t.kind === "pages")
      .map((t) => [relativePath(manifestDir, t.path), t.tests ?? []]),
  );
  return { schemaVersion: 2, pages: entries("pages"), shots: entries("shots"), tests };
}

function union(a: Manifest, b: Manifest): Manifest {
  const merge = (x: string[], y: string[]) => [...new Set([...x, ...y])].sort();
  return {
    schemaVersion: 2,
    pages: merge(a.pages, b.pages),
    shots: merge(a.shots, b.shots),
    tests: { ...a.tests, ...b.tests },
  };
}

// deletes run before writes, so a case-only rename may delete the old name and then write the new one
const fileKey = (path: string) => resolvePath(path, ".");
const caseKey = (path: string) => fileKey(path).toLowerCase();

type Identity = (path: string) => string;

// a target keeps its exact spelling so a case-only rename deletes the old name; another manifest's file is
// the same file under any spelling the file system treats as one
function stale(
  old: Manifest,
  targets: Target[],
  manifestDir: string,
  foreign: Set<string>,
  id: Identity,
): Op[] {
  const keep = new Set(targets.map((t) => fileKey(t.path)));
  const owned = new Set([...foreign].map(id));
  return [...new Set([...old.pages, ...old.shots])]
    .map((entry) => resolvePath(manifestDir, entry))
    .filter((path) => !keep.has(fileKey(path)) && !owned.has(id(path)))
    .map((path) => ({ op: "delete", path }));
}

// a file another manifest also lists is theirs to keep, so this manifest lets go of it
function relinquish(
  manifest: Manifest,
  manifestDir: string,
  foreign: Set<string>,
  id: Identity,
): Manifest {
  const owned = new Set([...foreign].map(id));
  const isMine = (entry: string) => !owned.has(id(resolvePath(manifestDir, entry)));
  const mine = (entries: string[]) => entries.filter(isMine);
  return {
    schemaVersion: 2,
    pages: mine(manifest.pages),
    shots: mine(manifest.shots),
    tests: Object.fromEntries(Object.entries(manifest.tests).filter(([entry]) => isMine(entry))),
  };
}

const sameManifest = (a: Manifest, b: Manifest) =>
  JSON.stringify([a.pages, a.shots, Object.entries(a.tests).sort()]) ===
  JSON.stringify([b.pages, b.shots, Object.entries(b.tests).sort()]);

function pruneBlocker(input: PlanInput): string | undefined {
  if (!input.prune) return undefined;
  if (input.incomplete.length > 0) return "pruned nothing because some pages were not written";
  if (input.pages.length === 0) return "pruned nothing because no guide pages were found";
  return undefined;
}

// A filtered run cannot see the tests its filter left out, so the manifest's record of the tests that last
// built a page stands in for them. A page with no record may only be written where there is nothing to overwrite.
function leftOut(page: CollectedPage, input: PlanInput): string | undefined {
  const { slug, locale, meta, source } = page;
  const owner = `${slug}/${locale}`;
  const path = input.output.path({ slug, locale, meta, source });
  const entry = relativePath(input.manifestDir, path);
  if (!Object.hasOwn(input.manifest.tests, entry))
    return input.current(path)
      ? `${owner} (the manifest does not record its tests yet; run every guide once)`
      : undefined;
  const ran = new Set(page.tests);
  const missing = input.manifest.tests[entry]!.filter((key) => !ran.has(key));
  return missing.length > 0
    ? `${owner} (the run left out ${missing.join(", ")}, which built it)`
    : undefined;
}

export function plan(input: PlanInput): Plan {
  const { scope } = input;
  if (scope.kind === "blocked") return nothing(because([scope.reason]));
  if (input.errors.length > 0) return nothing([], because(input.errors));
  const id: Identity = input.caseInsensitive ? caseKey : fileKey;
  const filtered = scope.kind === "filtered";
  const skipped: string[] = [];
  const pages = input.pages.filter((page) => {
    const reason = filtered ? leftOut(page, input) : undefined;
    if (reason) skipped.push(reason);
    return !reason;
  });
  const targets = pages.flatMap((page) => targetsOf(page, input));
  const clashes = [
    ...outsideRoot(targets, input.manifestDir, id),
    ...collisions(targets, id),
    ...foreignWrites(targets, input.foreign, id),
  ];
  if (clashes.length > 0) return nothing([], because(clashes));

  const { manifest: old, ignored } = withinRoot(
    input.manifest,
    input.manifestDir,
    id,
    input.manifestPath,
  );
  const incomplete = [...input.incomplete, ...skipped];
  const messages = [...ignored, ...incomplete.map((entry) => `did not write ${entry}`)];
  const blocker = filtered ? undefined : pruneBlocker(input);
  if (blocker) messages.push(blocker);
  if (filtered)
    messages.push(
      `wrote only pages whose tests all ran and pruned nothing, because ${scope.reason}`,
    );
  const pruning = input.prune && !filtered && !blocker;
  const deletes = pruning ? stale(old, targets, input.manifestDir, input.foreign, id) : [];
  // on a case-insensitive file system the delete removes the target too, so it must be written again
  const deleted = new Set(deletes.map((d) => id(d.path)));
  const writes: Op[] = targets
    .filter((t) => deleted.has(id(t.path)) || !unchanged(t, input))
    .map(({ path, data }) => ({ op: "write", path, data }));
  const made = produced(targets, input.manifestDir);
  const next = pruning ? made : union(relinquish(old, input.manifestDir, input.foreign, id), made);
  const manifest = sameManifest(input.manifest, next) ? null : next;
  return { ops: [...deletes, ...writes], manifest, messages, errors: [] };
}
