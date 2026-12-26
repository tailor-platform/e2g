# @tailor-platform/e2g

## 0.5.1

### Patch Changes

- [#30](https://github.com/tailor-platform/e2g/pull/30) [`70c11ad`](https://github.com/tailor-platform/e2g/commit/70c11adc4aed0aadd08c451986a21ab055a4d72b) Thanks [@Qwantime](https://github.com/Qwantime)! - Give emoji two columns in terminal images, as the programs that print them do. Text after an emoji, such as the right border of a table, no longer sits one column too far left.

## 0.5.0

### Minor Changes

- [#26](https://github.com/tailor-platform/e2g/pull/26) [`596a6b3`](https://github.com/tailor-platform/e2g/commit/596a6b391ff72aabf172ab2189ef9fa59355ee04) Thanks [@jackchuka](https://github.com/jackchuka)! - Filtered runs now write guides. A run filtered with `-g`, a file, `--last-failed`, `-t`, `.only`, watch mode and the like writes the pages whose tests all ran and passed, and prunes nothing; only a run of every guide prunes. Sharded, repeated and UI-mode runs still write nothing.

  The manifest is now version 2: it records the tests that built each page, which a filtered run checks before rewriting the page. A version 1 manifest is not read: delete it and run every guide once in a run that is not filtered, then remove pages of guides deleted since by hand.

## 0.4.0

### Minor Changes

- [#15](https://github.com/tailor-platform/e2g/pull/15) [`9c7f648`](https://github.com/tailor-platform/e2g/commit/9c7f648ba8398fdad17bcde10ea40cb8f4187277) Thanks [@jackchuka](https://github.com/jackchuka)! - Guides can now show a screenshot per variant, such as desktop and mobile, or light and dark. Set `use.guideVariant` on a project, give every locale a project for each variant, and register the variants as `Register["variants"]`. The variants of a locale share one page, whose shots carry one image per variant; `blocksToMarkdown(blocks, { media })` renders them as a `<picture>` that shows the image for the reader's screen. A page is written only when every variant passed, and the run fails when the variants differ in steps, paragraphs, shot names, `alt`s or `meta`. A test can read the `guideVariant` fixture to do what only one layout needs inside a `test.step`, which stays out of the page. The README has a recipe.

  Breaking changes:

  - `render(page)` no longer takes an `image()` callback. Each shot has `images: { variant?, src, regions }[]` in place of `regions`, with `src` relative to the page's directory.
  - `blocksToMarkdown(blocks, options?)` takes options in place of the `image` callback.
  - `output.path(page)` and `shots.path(page, name, variant)` get the page without `blocks` (`PageInfo`). `shots.path` also gets the shot's variant.

- [#17](https://github.com/tailor-platform/e2g/pull/17) [`dc7e55c`](https://github.com/tailor-platform/e2g/commit/dc7e55c5f2a843a8b221283a5e74fdd2d7f6c96b) Thanks [@jackchuka](https://github.com/jackchuka)! - Guides can now document command-line tools. Under Vitest, `guide.command` shows a command and its output in a step, and `guide.screen` takes the screen of an interactive session as an SVG that is also kept as text. `terminal.run` and `terminal.spawn` run a command in a pseudo-terminal, in a throwaway home directory that shows as `~`. `renderTerminal` turns raw terminal output into text and SVG without Vitest. Set up the guide projects with `guideProjects(locales)` and write the pages with `guidesReporter`, both from `@tailor-platform/e2g/vitest/reporter`; a run that may not include every guide writes nothing. `blocksToMarkdown` renders commands as `console` blocks and screens as images, or as `text` blocks with `{ screen: "text" }`. The pseudo-terminal comes from the optional peer dependency `@lydell/node-pty`. A project with its own extended `test` adds the fixtures with `.extend(guideFixtures)`. The `vitest` entries need Vitest 5 or later. The terminal supports macOS and Linux only. The README has a "CLI guides" section. The Playwright reporter's `shots.path(page, name, variant, ext)` also gets the file extension, always `"png"`.

  Breaking changes:

  - A step's `shots` are now `items`, which also hold commands and screens. A shot is `{ kind: "shot", name, alt, images }`, so filter on `kind` where you read a step's shots.
  - Both reporters keep generated files under the manifest's directory. A page, screenshot or screen SVG outside it fails the run and nothing is written, so put the manifest in the top folder of the generated files. A manifest entry outside it is never deleted; it is dropped from the manifest with a warning.

## 0.3.0

### Minor Changes

- [#12](https://github.com/tailor-platform/e2g/pull/12) [`5722a4e`](https://github.com/tailor-platform/e2g/commit/5722a4e3da2149431cf1066f6dc385e478968abb) Thanks [@jackchuka](https://github.com/jackchuka)! - Each shot in a page now has `regions`: the boxes of its `highlight` elements in the image, as fractions of the image's width and height, in the order the locators were given. They are measured with the `hide` elements gone, clipped to the image and rounded to 4 decimals, so they do not depend on the device scale or on the size the image is shown at. Use them to place markers or tooltips over the screenshots, such as for a step-by-step tour; the README has a recipe. A highlight entirely outside the image now fails `guide.shot`, since the image would show neither the element nor its outline.

  A crop or highlight inside an iframe is now measured where it shows on the page, rather than at its position within the frame.

  Each `step` and `say` block now has a `location`: where its `guide.step` or `guide.say` was called, with the file relative to the config's `rootDir`. Use it to link a page to its test or to show the test's code beside it.

  `Shot` has the new required `regions` field, and `Region` and `SourceLocation` are exported.

## 0.2.0

### Minor Changes

- [#7](https://github.com/tailor-platform/e2g/pull/7) [`9660e69`](https://github.com/tailor-platform/e2g/commit/9660e6900a3ce0020751196c0ecdd2582e6ea168) Thanks [@jackchuka](https://github.com/jackchuka)! - `guide.shot` takes `hide`: locators whose elements are left out of the shot, such as rows that other tests created. Each matched element's inline `display` is set to `none` while the shot is taken and put back afterwards, so it works under a strict CSP and inside shadow roots and frames, and the crop is measured with the elements gone. A locator may match no element or several. A page rule with `display: ... !important` wins over it; hide such an element with `style`.

  The README has a new recipe on keeping shots stable between runs.

## 0.1.1

### Patch Changes

- [#3](https://github.com/tailor-platform/e2g/pull/3) [`82ec3b4`](https://github.com/tailor-platform/e2g/commit/82ec3b4a3a682a221e129d0ae31e9cf0a2799fab) Thanks [@jackchuka](https://github.com/jackchuka)! - README: install from npm.

## 0.1.0

### Minor Changes

- [`caa9fab`](https://github.com/tailor-platform/e2g/commit/caa9fab739f08f6eee8acb1c4f1a6d9b81d7e4ac) Thanks [@jackchuka](https://github.com/jackchuka)! - First release: generate localized user guide pages with screenshots from Playwright e2e tests.
