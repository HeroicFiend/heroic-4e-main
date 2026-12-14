/**
 * Module load hook (chained AFTER tsx, so it sees transpiled JS):
 * rewrites Vite's `import.meta.env` to a global the harness controls —
 * client modules read env at module scope and would TypeError under plain
 * Node. Zero production-code changes; Vite builds are untouched.
 */
/** 0.8.342: client imports of firebaseHomebrew.js resolve to the harness stand-in (fakeFirebaseHomebrew.mjs), which
 *  serves test-provided packs and otherwise passes through to the real module. */
export async function resolve(specifier, context, nextResolve) {
  if (/(^|[\\/])firebaseHomebrew\.js$/.test(specifier) && context.parentURL
    && /packages[\\/]client[\\/]/.test(decodeURIComponent(context.parentURL))) {
    return { url: new URL('./fakeFirebaseHomebrew.mjs', import.meta.url).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  const r = await nextLoad(url, context);
  if (r.source && /packages[\\/]client[\\/]/.test(url)) {
    const src = r.source.toString();
    if (src.includes('import.meta.env')) {
      return { ...r, source: src.replaceAll('import.meta.env', '(globalThis.__VITE_ENV__ ?? {})') };
    }
  }
  return r;
}
