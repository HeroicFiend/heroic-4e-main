/**
 * `node --import ./scripts/lib/own-workspace-hook.mjs …` — resolve `@heroic4e/shared` (and its subpaths) to THIS
 * checkout's packages/shared/dist, whatever node_modules/@heroic4e/shared points at.
 *
 * Why (0.8.351, O-OPS-A): some worktrees' node_modules is a junction into a sibling checkout
 * (scripts/check-workspace-links.mjs fails on it), so a script that loads the server's sources would run them against
 * that checkout's stale shared dist — the H-GIFT2 join grant then silently wrote nothing (computeHiddenReaders was
 * missing and grantJoinReaders swallows errors). This hook leaves every other specifier alone and never edits
 * node_modules. Build the dist first: `npx tsc -b packages/shared`.
 */
import { register } from 'node:module';

register('./own-workspace-resolve.mjs', import.meta.url);
