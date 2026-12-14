/**
 * Module load hook for the seed (chained after tsx, so it sees transpiled JavaScript): the client's modules read
 * Vite's `import.meta.env`, which plain Node does not have. Inside packages/client it is rewritten to a global the
 * seed fills (seed-env.mjs). Nothing else is changed.
 */
export async function load(url, context, nextLoad) {
  const r = await nextLoad(url, context);
  if (r.source && /packages[\\/]client[\\/]src[\\/]/.test(url)) {
    const src = r.source.toString();
    if (src.includes('import.meta.env')) {
      return { ...r, source: src.replaceAll('import.meta.env', '(globalThis.__VITE_ENV__ ?? {})') };
    }
  }
  return r;
}
