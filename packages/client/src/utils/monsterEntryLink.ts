/**
 * 0.8.354 (6k5P60cCY90pkU01YYWc — "Please add a link to monster's compendium entry in proving grounds, so
 * that I don't have to look it up in compendium manually"): the compendium page of the stat block a map token was
 * built from. A delve's monster tokens (and a table's, when placed from the compendium) carry the parsed block in
 * `monsterData`, with the entry's uuid (`entryUuid`: utils/compendiumMonster.ts) — checked on a live run's 24 tokens.
 * A homebrew or hand-built monster has no compendium page: null.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const seen = new Map<string, string | null>();

export function monsterEntryHref(monsterData: string | null | undefined): string | null {
  if (!monsterData) return null;
  const hit = seen.get(monsterData);
  if (hit !== undefined) return hit;
  let href: string | null = null;
  try {
    const m = JSON.parse(monsterData) as { entryUuid?: unknown };
    if (typeof m?.entryUuid === 'string' && UUID.test(m.entryUuid)) href = `/entry/${m.entryUuid}`;
  } catch { /* not a block */ }
  // Blocks are long strings shared by every token of one kind: remember the answer, bounded.
  if (seen.size > 400) seen.clear();
  seen.set(monsterData, href);
  return href;
}
