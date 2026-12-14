/**
 * Resolve a saved encounter's roster rows back to full Monsters
 * (roadmap B1-full). Shared by the Encounter panel's saved-encounter
 * loader and the scene planner's Run Scene button — one resolution
 * order everywhere: campaign library by name → compendium by name →
 * synthesized stat block from the row's level/role (custom rows carry
 * only the DMG math inputs, which is all the generator needs).
 */

import type { Monster, MonsterRole, MonsterGroupRole } from '@heroic4e/shared';
import { calculateXP } from '../engine/monsterMath.js';

export interface SavedRosterRow {
  name: string;
  level: number;
  groupRole?: MonsterGroupRole;
  role?: string;
  xp?: number;
  qty?: number;
  /** Builder-monster JSON (homebrew rows): the row's own stat block, read before any lookup by name. */
  monsterData?: string;
  /** A companion or NPC fighting WITH the party (G9HYolsS6ytjAaeA4bUm): spawns on the party's side, worth no XP. */
  ally?: boolean;
}

export interface ResolvedEncounterMonster {
  monster: Monster;
  count: number;
  xpEach: number;
  ally?: boolean;
}

const VALID_ROLES = new Set(['artillery', 'brute', 'controller', 'lurker', 'skirmisher', 'soldier']);

export interface ResolveRosterOptions {
  /** The signed-in user's own homebrew monsters (a Masterplan import's pack, Monster Builder monsters) — looked up
   *  by name before the generator. Default: read the user's packs once, lazily, only when a row needs it. */
  ownMonsters?: () => Promise<Monster[]>;
  /** Compendium search by name (tests pass a stub; default: the API). */
  searchCompendium?: (name: string, limit: number) => Promise<Monster[]>;
}

/** The user's own pack monsters, read once per call of the resolver (signed out / offline → none). */
async function defaultOwnMonsters(): Promise<Monster[]> {
  try {
    const { useFirebaseAuth } = await import('../firebase.js');
    const uid = useFirebaseAuth().currentUser.value?.uid;
    if (!uid) return [];
    const { listMyPacks, listHomebrewEntries } = await import('../firebaseHomebrew.js');
    const { homebrewToMonster } = await import('../composables/useMonsterLibrary.js');
    const out: Monster[] = [];
    for (const pack of await listMyPacks(uid)) {
      try {
        for (const e of await listHomebrewEntries(pack.id)) {
          if (e.category !== 'monster' && e.category !== 'companion') continue;
          const m = homebrewToMonster(e, pack.id);
          if (m) out.push(m);
        }
      } catch { /* one unreadable pack does not stop the rest */ }
    }
    return out;
  } catch {
    return [];
  }
}

export async function resolveEncounterRoster(
  rows: SavedRosterRow[],
  availableMonsters: Monster[],
  opts: ResolveRosterOptions = {},
): Promise<ResolvedEncounterMonster[]> {
  const searchCompendiumMonsters = opts.searchCompendium
    ?? (await import('./compendiumMonster.js')).searchCompendiumMonsters;
  const { generateQuickMonster } = await import('../engine/monsterHelpers.js');
  let own: Monster[] | null = null;
  const ownByName = async (nameLc: string): Promise<Monster | null> => {
    if (own === null) own = await (opts.ownMonsters ?? defaultOwnMonsters)().catch(() => []);
    return own.find(m => m.name.toLowerCase() === nameLc && (m.hp || (m.powers ?? []).length)) ?? null;
  };

  const resolved: ResolvedEncounterMonster[] = [];
  for (const row of rows) {
    const nameLc = row.name.toLowerCase();
    // A homebrew row carries its whole block — the name lookups below were
    // resolving a builder monster to a same-named compendium entry or to a
    // generated stand-in, and a companion (no compendium entry) always
    // became a generated brute.
    let monster: Monster | null = null;
    if (row.monsterData) {
      try {
        const m = JSON.parse(row.monsterData) as Monster;
        if (m && (m.hp || (m.powers ?? []).length)) monster = m;
      } catch { /* not a builder block — fall through to the lookups */ }
    }
    if (!monster) monster = availableMonsters.find(m => m.name.toLowerCase() === nameLc) ?? null;
    if (!monster) {
      try {
        const hits = await searchCompendiumMonsters(row.name, 6);
        monster = hits.find(m => m.name.toLowerCase() === nameLc) ?? null;
      } catch { /* offline — fall through to the generator */ }
    }
    // 0.8.349: no compendium match — the user's own imported/built monster of that name (an encounter imported from
    // Masterplan before the rows carried their block; a homebrew row saved without monsterData) brings its powers,
    // where the generator gave a stand-in with generic ones.
    if (!monster) monster = await ownByName(nameLc);
    if (!monster) {
      const role = VALID_ROLES.has(row.role ?? '') ? (row.role as MonsterRole) : 'brute';
      monster = generateQuickMonster(row.level, role, row.groupRole ?? 'standard');
      monster.name = row.name;
    }
    resolved.push({
      monster,
      count: row.qty ?? 1,
      xpEach: row.ally ? 0 : (row.xp || calculateXP(row.level, row.groupRole ?? 'standard')),
      ...(row.ally ? { ally: true } : {}),
    });
  }
  return resolved;
}
