/**
 * Re-exec the calling script under tsx when Node would otherwise walk into
 * our TS graph and die. Node ≥23 strips types natively — it happily loads a
 * .ts entry, then throws ERR_MODULE_NOT_FOUND on the .js-suffixed
 * specifiers our TS sources use internally (only tsx remaps those). That is
 * exactly how net-proving-sim/net-delve-gen "broke on clean HEAD" after the
 * Node 25 upgrade: `npx tsx …` still worked, `node …` no longer did.
 *
 * Usage — the guard must be the FIRST import, and every import that reaches
 * TS must be dynamic (static siblings would fail at link time, before any
 * module body runs):
 *
 *   import './lib/ensure-tsx.mjs';
 *   const { thing } = await import('../packages/shared/src/thing.ts');
 *
 * Under tsx this module is a no-op; under plain node it spawns
 * `node --import tsx <same argv>` and exits with the child's status.
 */
import { spawnSync } from 'node:child_process';

const underTsx = process.execArgv.some((a) => a.includes('tsx')) ||
  !!process.env.H4E_TSX_CHILD;

if (!underTsx) {
  let tsx = 'tsx';
  try { tsx = import.meta.resolve('tsx'); } catch { /* bare name resolves from cwd */ }
  const r = spawnSync(
    process.execPath,
    ['--import', tsx, ...process.argv.slice(1)],
    { stdio: 'inherit', env: { ...process.env, H4E_TSX_CHILD: '1' } },
  );
  process.exit(r.status ?? 1);
}
