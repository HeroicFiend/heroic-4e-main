/**
 * The resolve hook registered by own-workspace-hook.mjs: `@heroic4e/shared[/sub]` → this checkout's
 * packages/shared/dist, following the package's own "exports" map.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SHARED = join(ROOT, 'packages', 'shared');
const EXPORTS = JSON.parse(readFileSync(join(SHARED, 'package.json'), 'utf8')).exports ?? {};

function target(sub) {
  const key = sub ? `./${sub}` : '.';
  const pick = (v) => (typeof v === 'string' ? v : v?.import ?? v?.default ?? null);
  if (EXPORTS[key]) return pick(EXPORTS[key]);
  for (const [pattern, value] of Object.entries(EXPORTS)) {
    if (!pattern.endsWith('/*')) continue;
    const prefix = pattern.slice(0, -1);
    if (key.startsWith(prefix)) return pick(value)?.replace('*', key.slice(prefix.length)) ?? null;
  }
  return null;
}

/** `@heroic4e/shared[/sub]` → the absolute path of this checkout's dist file; anything else → null. */
export function sharedTarget(specifier) {
  if (typeof specifier !== 'string') return null;
  if (specifier !== '@heroic4e/shared' && !specifier.startsWith('@heroic4e/shared/')) return null;
  const rel = target(specifier.slice('@heroic4e/shared'.length).replace(/^\//, ''));
  return rel ? join(SHARED, rel) : null;
}

export async function resolve(specifier, context, nextResolve) {
  const abs = sharedTarget(specifier);
  if (abs) return { url: pathToFileURL(abs).href, shortCircuit: true, format: 'module' };
  return nextResolve(specifier, context);
}
