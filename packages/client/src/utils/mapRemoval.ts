/**
 * 0.8.366 lane F2 (the verifier's item 1 — a BLOCKER: "6 tokens will be removed", and the heroes were among them).
 * What removing a map from a campaign does to the table's tokens. lane M's first cut (vSSK5Xoj) deleted every token
 * standing on the map, the heroes' own tokens included, so the table opened on another map with only that map's old
 * monsters and every player read "Waiting for your token". A hero's token is never deleted by a map going away:
 *
 *  - the map the players are on (the session's map): the table moves to the next of the campaign's maps (the one the
 *    table would open on) and every hero standing on the removed map goes with it — hidden or not;
 *  - another map (one set up ahead, one the party left): a hero whose character has a token on another map that stays
 *    is a placeholder set up ahead, and goes with the map; a hero with no other token goes to the table's map.
 *
 * Everything else standing on the map (monsters, markers, objects) is deleted with it, and the confirmation names it.
 * Pure: firebaseCampaigns.removeMapFromCampaign reads the documents and writes what this decides.
 */
import { tokenMapOf } from './tokenMaps.js';

export interface RemovalToken { id: string; name?: string | null; characterId?: string | null; mapId?: string | null }

export interface MapRemovalPlan {
  /** Token documents deleted with the map (not heroes, and heroes' set-up-ahead placeholders). */
  deleteIds: string[];
  /** Their names, for the confirmation (a placeholder reads "<hero> (set up ahead)"). */
  deleteNames: string[];
  /** Hero tokens that leave the map for `landing`. */
  heroIds: string[];
  heroNames: string[];
  /** The map the heroes (and, when `tableMoves`, the table) go to; null = no other map — they wait for the next one. */
  landing: string | null;
  /** The removed map is the one the players are on: the session moves to `landing`. */
  tableMoves: boolean;
}

export function planMapRemoval(tokens: readonly RemovalToken[], mapId: string, sessionMapId: string | null, remainingMapIds: readonly string[]): MapRemovalPlan {
  const remaining = remainingMapIds.filter(m => m !== mapId);
  const tableMoves = !!sessionMapId && sessionMapId === mapId;
  const landing = tableMoves ? (remaining[0] ?? null) : (sessionMapId && remaining.includes(sessionMapId) ? sessionMapId : (remaining[0] ?? null));
  const on = tokens.filter(t => tokenMapOf(t, sessionMapId) === mapId);
  const elsewhere = new Set(tokens.filter(t => !!t.characterId && tokenMapOf(t, sessionMapId) !== mapId).map(t => t.characterId as string));
  const plan: MapRemovalPlan = { deleteIds: [], deleteNames: [], heroIds: [], heroNames: [], landing, tableMoves };
  const seenHero = new Set<string>();
  for (const t of on) {
    const name = t.name || 'A token';
    if (t.characterId) {
      // The table moves: the heroes on this map are the party (one token each; a second one here is a stray copy).
      // It stays: a hero with a token elsewhere is a placeholder set up ahead.
      const placeholder = tableMoves ? seenHero.has(t.characterId) : elsewhere.has(t.characterId) || seenHero.has(t.characterId);
      seenHero.add(t.characterId);
      if (!placeholder) { plan.heroIds.push(t.id); plan.heroNames.push(name); continue; }
      plan.deleteIds.push(t.id);
      plan.deleteNames.push(`${name} (set up ahead)`);
      continue;
    }
    plan.deleteIds.push(t.id);
    plan.deleteNames.push(name);
  }
  return plan;
}

/** The confirmation's sentence about the tokens: what goes with the map, where the heroes and the table go. */
export function mapRemovalWords(plan: MapRemovalPlan, mapName: (id: string) => string): string {
  const list = (names: string[]): string => {
    const counts = new Map<string, number>();
    for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
    const parts = [...counts].map(([n, k]) => (k > 1 ? `${n} ×${k}` : n));
    return parts.length > 6 ? `${parts.slice(0, 6).join(', ')} and ${parts.length - 6} more` : parts.join(', ');
  };
  const out: string[] = [];
  const where = plan.landing ? mapName(plan.landing) : null;
  if (plan.tableMoves) {
    out.push(where ? `The players are on this map: the table moves to ${where}.` : 'The players are on this map, and the campaign has no other map: the table waits until you add one.');
  }
  if (plan.heroIds.length) {
    const heroes = list(plan.heroNames);
    out.push(where ? `The heroes on it (${heroes}) go to ${where}; no hero's token is removed.` : `The heroes on it (${heroes}) keep their tokens and go to the next map you put up.`);
  }
  out.push(plan.deleteIds.length
    ? `Removed with the map: ${list(plan.deleteNames)} (${plan.deleteIds.length} token${plan.deleteIds.length === 1 ? '' : 's'}).`
    : 'No token is removed.');
  return out.join(' ');
}
