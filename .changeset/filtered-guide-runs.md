---
"@tailor-platform/e2g": minor
---

Filtered runs now write guides. A run filtered with `-g`, a file, `--last-failed`, `-t`, `.only`, watch mode and the like writes the pages whose tests all ran and passed, and prunes nothing; only a run of every guide prunes. Sharded, repeated and UI-mode runs still write nothing.

The manifest is now version 2: it records the tests that built each page, which a filtered run checks before rewriting the page. A version 1 manifest is not read: delete it and run every guide once in a run that is not filtered, then remove pages of guides deleted since by hand.
