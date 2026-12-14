/**
 * 0.8.353 (lane V-PERM-C, plan decision 8): players at a table see the other players' heroes as a tabletop would —
 * the name, bloodied / dying / unconscious, the conditions on them — and never hit point numbers unless the campaign
 * already shows party HP (the existing "Show Other PC HP" setting, `settings.showOtherCharacterHP`).
 *
 * The read path is a PUBLIC mirror on the hero's token document (`heroState`), which every member of the campaign may
 * read already (the session's tokens). Nobody is given another player's character or its live doc:
 *  - the hero's own player's screen writes it on its own token from its own vitals (`heroStateFromVitals`);
 *  - every DM screen writes it on every hero token from the live docs it already watches (`heroStateFromLive`).
 * The token's state words read `heroState` when it is there and fall back to the token's own hit points and
 * condition icons (an older token, a table no screen has mirrored yet).
 */

export type HeroWound = 'healthy' | 'bloodied' | 'dying' | 'stable' | 'unconscious' | 'dead';

export type HeroClock = 'saveEnds' | 'startOfMyNextTurn' | 'endOfMyNextTurn' | 'encounter';

/** The public mirror on a hero's token document. `conditions` are condition ids (the wound words are not repeated).
 *  0.8.363 (lane C, oQKmwddx / 9TNglUao): `clocks` — how long each lasts (save ends, the start / end of the hero's next
 *  turn, the encounter), present only when one has a clock, so the initiative list and the token say it to everyone. */
export interface HeroPublicState { wound: HeroWound; conditions: string[]; clocks?: Record<string, HeroClock> }

const CLOCKS: readonly string[] = ['saveEnds', 'startOfMyNextTurn', 'endOfMyNextTurn', 'encounter'];

/** Only the listed conditions' known clocks; undefined when none is left. */
export function cleanClocks(clocks: unknown, conditions: readonly string[]): Record<string, HeroClock> | undefined {
  if (!clocks || typeof clocks !== 'object') return undefined;
  const out: Record<string, HeroClock> = {};
  for (const id of conditions) {
    const c = (clocks as Record<string, unknown>)[id];
    if (typeof c === 'string' && CLOCKS.includes(c)) out[id] = c as HeroClock;
  }
  return Object.keys(out).length ? out : undefined;
}

function withClocks(s: HeroPublicState, clocks: unknown): HeroPublicState {
  const c = cleanClocks(clocks, s.conditions);
  return c ? { ...s, clocks: c } : s;
}

/** Conditions the wound word already says. */
const WOUND_CONDITIONS = new Set(['bloodied', 'dying', 'stabilized', 'unconscious', 'dead']);

function cleanConditions(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out = new Set<string>();
  for (const c of list) {
    const id = typeof c === 'string' ? c : (c && typeof c === 'object' && typeof (c as { conditionId?: unknown }).conditionId === 'string') ? (c as { conditionId: string }).conditionId : null;
    if (id && !WOUND_CONDITIONS.has(id) && id.length <= 40) out.add(id);
  }
  return [...out].sort().slice(0, 20);
}

/**
 * The wound word for a hero (4e: bloodied at half or less; at 0 or less dying and unconscious, unless stabilized;
 * dead at minus its bloodied value or after three failed death saves; an "unconscious" effect at positive hit points
 * reads unconscious).
 */
export function heroWound(v: { currentHp?: unknown; maxHp?: unknown; conditions?: unknown; deathFailures?: unknown }): HeroWound {
  const max = typeof v.maxHp === 'number' && v.maxHp > 0 ? v.maxHp : 0;
  const hp = typeof v.currentHp === 'number' ? v.currentHp : null;
  const conds = new Set(Array.isArray(v.conditions) ? (v.conditions as unknown[]).map(c => (typeof c === 'string' ? c : (c as { conditionId?: string } | null)?.conditionId ?? '')) : []);
  const fails = typeof v.deathFailures === 'number' ? v.deathFailures : 0;
  if (conds.has('dead') || fails >= 3 || (max > 0 && hp != null && hp <= -Math.floor(max / 2))) return 'dead';
  if (hp != null && hp <= 0 && max > 0) return conds.has('stabilized') ? 'stable' : 'dying';
  if (conds.has('dying')) return 'dying';
  if (conds.has('unconscious')) return 'unconscious';
  if (max > 0 && hp != null && hp <= Math.floor(max / 2)) return 'bloodied';
  return 'healthy';
}

/** The mirror from a character's live doc (the DM screens' watcher). */
export function heroStateFromLive(live: Record<string, unknown> | null | undefined): HeroPublicState | null {
  if (!live) return null;
  const deathFailures = (live.deathSaves as { failures?: unknown } | undefined)?.failures;
  const conditions = cleanConditions(live.conditions);
  const durations = (live.conditionDurations && typeof live.conditionDurations === 'object' ? live.conditionDurations : {}) as Record<string, unknown>;
  const saveEnds = Array.isArray(live.saveEnds) ? (live.saveEnds as unknown[]) : [];
  const clocks: Record<string, unknown> = {};
  for (const id of conditions) {
    if (typeof durations[id] === 'string') clocks[id] = durations[id];
    else if (saveEnds.includes(id)) clocks[id] = 'saveEnds';
  }
  return withClocks({
    wound: heroWound({ currentHp: live.currentHp, maxHp: live.maxHp, conditions: live.conditions, deathFailures }),
    conditions,
  }, clocks);
}

/** The mirror from this screen's own vitals (the hero's own player). */
export function heroStateFromVitals(v: {
  currentHp: number; maxHp: number; conditionIds: readonly string[]; deathFailures: number;
  /** 0.8.363: each condition's clock, when this screen knows it. */
  clocks?: Record<string, string>;
}): HeroPublicState {
  return withClocks({
    wound: heroWound({ currentHp: v.currentHp, maxHp: v.maxHp, conditions: [...v.conditionIds], deathFailures: v.deathFailures }),
    conditions: cleanConditions([...v.conditionIds]),
  }, v.clocks);
}

export function sameHeroState(a: HeroPublicState | null | undefined, b: HeroPublicState | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  const ca = a.clocks ?? {}, cb = b.clocks ?? {};
  const sameClocks = Object.keys(ca).length === Object.keys(cb).length && Object.keys(ca).every(k => ca[k] === cb[k]);
  return a.wound === b.wound && a.conditions.length === b.conditions.length && a.conditions.every((c, i) => c === b.conditions[i]) && sameClocks;
}

/** A token as the state words read it. */
export interface HeroTokenLike {
  characterId?: string | null; isPlayerControlled?: boolean; ownerId?: string | null;
  currentHp?: number | null; maxHp?: number | null; statusEffects?: readonly string[] | null;
  heroState?: HeroPublicState | null;
}

export function isHeroToken(t: HeroTokenLike): boolean {
  return !!t.characterId || !!t.isPlayerControlled;
}

/** The hero's public state: the mirror when a screen has written one, else what the token itself carries. */
export function heroStateOfToken(t: HeroTokenLike): HeroPublicState {
  if (t.heroState && typeof t.heroState.wound === 'string') {
    return withClocks({ wound: t.heroState.wound, conditions: cleanConditions(t.heroState.conditions) }, t.heroState.clocks);
  }
  return {
    wound: heroWound({ currentHp: t.currentHp ?? null, maxHp: t.maxHp ?? null, conditions: t.statusEffects ?? [] }),
    conditions: cleanConditions(t.statusEffects ?? []),
  };
}

const WOUND_WORD: Record<HeroWound, string | null> = {
  healthy: null, bloodied: 'Bloodied', dying: 'Dying (unconscious)', stable: 'Unconscious (stable)', unconscious: 'Unconscious', dead: 'Dead',
};

/** "Bloodied", "Dying (unconscious)", then the conditions by their table labels. */
export function heroStateWords(s: HeroPublicState, labelOf: (id: string) => string): string[] {
  const words: string[] = [];
  const w = WOUND_WORD[s.wound];
  if (w) words.push(w);
  for (const c of s.conditions) words.push(labelOf(c));
  return words;
}

/**
 * May this viewer see a hero token's hit point NUMBERS (the bar, the "31/40", the floating −8)? The DM, the hero's own
 * player (its token, or one of their characters), and everyone when the campaign shows party HP. Not a hero → null (the
 * monster settings decide, as before).
 */
export function heroHpVisible(
  t: HeroTokenLike,
  viewer: { isDm: boolean; uid: string | null; myCharacterIds?: ReadonlySet<string> | readonly string[]; showOtherCharacterHP?: boolean | null },
): boolean | null {
  if (!isHeroToken(t)) return null;
  if (viewer.isDm) return true;
  if (viewer.uid && t.ownerId === viewer.uid) return true;
  const mine = viewer.myCharacterIds;
  if (t.characterId && mine && (Array.isArray(mine) ? mine.includes(t.characterId) : (mine as ReadonlySet<string>).has(t.characterId))) return true;
  return viewer.showOtherCharacterHP === true;
}
