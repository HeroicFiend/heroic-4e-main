# Rules coverage: the pinned numbers

`gate.json` holds the coverage numbers the release check compares against.

The coverage audit (`node scripts/audit-coverage.mjs`) compiles every power, feature, item and feat a character
sheet can carry, the way the table compiles them, and counts how many lines of each are automated, noted or silent.
`node scripts/audit-coverage.mjs --gate` fails when:

- any element is silent (nothing happens and nothing says so),
- the share of accounted or automated lines drops more than half a point below the numbers pinned here, for
  everything or for any one corpus,
- an override entry has no stated reason, or
- a line with no play effect carries no rule (see the residual, below).

The numbers are re-pinned only on purpose, with the reason written into `pinnedBy`.

## The residual: lines with no play effect

Some lines of combat text do nothing at the table and are meant to do nothing. The audit does not count such a line
as automated. It counts the line as accounted for only when the line falls under one of three rules:

1. **Out of play.** The line changes nothing the engine models in a delve, and offers no action a player could take
   in one.
2. **Builder-side.** The line is resolved before the delve begins, by the character builder.
3. **Already enforced.** The line restates a rule the engine enforces by default.

Every such line is listed with its family and its rule number in the residual file a full audit writes
(`residual.json` and `residual.md`). `node scripts/publish-residual.mjs` copies that file to the site's public data,
where the coverage page (`/proving-grounds/coverage`) shows it. A line with no play effect and no rule fails the gate.

What a run writes (its full record, several megabytes) is a working file, not part of the project. See
`scripts/lib/coverage-paths.mjs` for where those go.
