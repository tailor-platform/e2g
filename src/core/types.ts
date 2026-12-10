import type { Meta, Page } from "../types.js";

/**
 * How much of the guides a run covers. A full run writes and may prune; a filtered run writes only the pages
 * whose tests all ran and never prunes; a blocked run writes and deletes nothing.
 */
export type RunScope =
  | { kind: "full" }
  | { kind: "filtered"; reason: string }
  | { kind: "blocked"; reason: string };

// a page as known before its images are placed, which depends on where the page goes
export type PageInfo<M = Meta> = Omit<Page<M>, "blocks">;

export interface GuideOutput<M = Meta> {
  path(page: PageInfo<M>): string;
  render(page: Page<M>): string;
}

export interface Manifest {
  schemaVersion: 2;
  pages: string[];
  shots: string[];
  /** The keys of the tests that built each page, by the page's entry in `pages`. */
  tests: Record<string, string[]>;
}

export type Op =
  | { op: "write"; path: string; data: string | Buffer }
  | { op: "delete"; path: string };
