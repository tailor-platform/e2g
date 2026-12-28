---
"@tailor-platform/e2g": patch
---

`replace` works again next to direction marks, such as the ones Fluent puts around a value. Since 0.5.1 a rule that ended in front of a mark left the last letter of the value in the output, and a mark at the start of a line or after a color change was missing from the text. A rule that ends in `$` has to allow for a closing mark behind the value, now also after a color change: `[/ord-\w+(\u2069?)$/, "****$1"]`. On a screen, put masks before a rule that turns the marks into visible text, because that rule can cut off the end of the value.
