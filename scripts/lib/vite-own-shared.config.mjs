/**
 * `npx vite --config ../../scripts/lib/vite-own-shared.config.mjs` (from packages/client): the client's own Vite config
 * plus one resolver that serves `@heroic4e/shared[/sub]` from THIS checkout's packages/shared/dist.
 *
 * Why (0.8.351, O-OPS-A): in a worktree whose node_modules is a junction into a sibling checkout
 * (scripts/check-workspace-links.mjs fails on it), the dev server would otherwise serve that checkout's shared dist —
 * a headless check would then test somebody else's code. Used by scripts/check-messaging-browser.mjs; nothing else
 * changes (same plugins, proxy, ports and env).
 */
import { mergeConfig } from 'vite';
import base from '../../packages/client/vite.config.ts';
import { sharedTarget } from './own-workspace-resolve.mjs';

export default mergeConfig(base, {
  plugins: [{ name: 'h4e-own-shared', enforce: 'pre', resolveId: (id) => sharedTarget(id) }],
  optimizeDeps: { exclude: ['@heroic4e/shared'] },
});
