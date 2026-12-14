/**
 * 0.8.363 (lane F): the campaign table's turn, as the API reads and advances it for `/heroic turn` and
 * `/heroic endturn` from Discord.
 *
 * MIRRORED, NOT SHARED: the table's own reducers live in the client (packages/client/src/utils/encounterLifecycle.ts
 * `advanceTurnPatch`, lane D) and its creature view in utils/creatureView.ts; the API cannot import client code (the
 * image carries packages/server and packages/shared only). tests/unit/discord-table-1205.test.ts runs this copy and
 * the client's on the same encounters and fails on any difference, so a change there that is not made here is caught.
 * A Discord end of turn is the same write as a player's End my turn: the turn pointer, the round, the numbered
 * boundary record (`turnSeq`, `turnEnds`) — never the combatant list — and the boundary is left for a DM tab to
 * claim (`boundarySeq` untouched), exactly as a player's press leaves it.
 */

export interface TableRow {
  id: string;
  name?: string;
  type?: 'pc' | 'npc' | 'monster' | string;
  charId?: string | null;
  tokenId?: string | null;
  ownerId?: string;
  isHidden?: boolean;
  isDefeated?: boolean;
  isDelayed?: boolean;
  surprised?: boolean;
  [k: string]: unknown;
}

export interface TurnEnd { seq: number; endedId: string | null; endedRound: number; startedId: string | null; round: number; by: string; held?: 'delay' | 'ready'; lostDelay?: true; lapsedDelays?: string[] }

export interface TableEncounter {
  active?: boolean;
  round?: number;
  turnIndex?: number;
  combatants?: TableRow[];
  surpriseRound?: boolean;
  interruptingCombatantId?: string | null;
  turnSeq?: number;
  turnEnds?: TurnEnd[];
  /** When the turn now running started (ms, the writer's clock) — every seat's Turn Timer reads it. */
  turnStartedAt?: number;
  boundarySeq?: number;
  [k: string]: unknown;
}

/** encounterLifecycle.ts TURN_ENDS_KEPT. */
export const TURN_ENDS_KEPT = 12;

/** encounterLifecycle.ts `delayLapsed` — line for line. */
export function delayLapsed(c: { id: string; isDelayed?: boolean | null }, cur: Pick<TableEncounter, 'turnEnds'> | null): boolean {
  if (!c.isDelayed) return false;
  let lost = -1, held = -1;
  for (const e of cur?.turnEnds ?? []) {
    if ((e.startedId === c.id && e.lostDelay) || e.lapsedDelays?.includes(c.id)) lost = Math.max(lost, e.seq);
    if (e.endedId === c.id && e.held === 'delay') held = Math.max(held, e.seq);
  }
  return lost > held;
}

/** encounterLifecycle.ts `withTurnEnd`: 0.8.365 (lane TB) — each entry restates the rows whose delayed turn is lost. */
function withTurnEnd(cur: TableEncounter, end: Omit<TurnEnd, 'seq' | 'lapsedDelays'>): Pick<TableEncounter, 'turnSeq' | 'turnEnds'> {
  const seq = (cur.turnSeq ?? 0) + 1;
  const lapsed = (cur.combatants ?? []).filter(c => c.isDelayed && delayLapsed(c, cur)).map(c => c.id);
  const turnEnds = [...(cur.turnEnds ?? []), { ...end, seq, ...(lapsed.length ? { lapsedDelays: lapsed } : {}) }].slice(-TURN_ENDS_KEPT);
  return { turnSeq: seq, turnEnds };
}

/** encounterLifecycle.ts `advanceTurnPatch` — line for line. */
export function advanceTurnPatch(cur: TableEncounter | null, by: string, now: number = Date.now()): Partial<TableEncounter> | null {
  if (!cur || !cur.active) return null;
  const { combatants = [], turnIndex = 0, round = 1 } = cur;
  if (combatants.length === 0) return null;
  const n = combatants.length;
  const inSurprise = !!cur.surpriseRound;
  let nextIdx = turnIndex;
  let nextRound = round;
  let wrapped = false;
  for (let i = 0; i < n; i++) {
    nextIdx += 1;
    if (nextIdx >= n) { nextIdx = 0; wrapped = true; }
    const c = combatants[nextIdx];
    // 0.8.365 (Rules Compendium 241): a delayed row is not stepped over — reaching it, the delayed turn is lost.
    if (c?.isDefeated && c?.type !== 'pc') continue;
    if (inSurprise && !wrapped && c?.surprised) continue;
    break;
  }
  if (wrapped && !inSurprise) nextRound += 1;
  const surpriseOver = inSurprise && wrapped;
  return {
    turnIndex: nextIdx,
    round: nextRound,
    interruptingCombatantId: null,
    turnStartedAt: now,
    ...(surpriseOver ? { surpriseRound: false } : {}),
    ...withTurnEnd(cur, {
      endedId: combatants[turnIndex]?.id ?? null, endedRound: round, startedId: combatants[nextIdx]?.id ?? null, round: nextRound, by,
      ...(combatants[nextIdx]?.isDelayed && nextIdx !== turnIndex ? { lostDelay: true as const } : {}),
    }),
  };
}

/** The row whose turn it is, or null when no fight runs. */
export function currentRow(cur: TableEncounter | null): TableRow | null {
  if (!cur?.active) return null;
  return (cur.combatants ?? [])[cur.turnIndex ?? 0] ?? null;
}

/** firestore.rules `ownsCombatant`: the row was put in the order as theirs, or its token or character is theirs. */
export function ownsRow(uid: string, row: TableRow | null, docs: { token?: { ownerId?: unknown } | null; character?: { ownerUid?: unknown } | null } = {}): boolean {
  if (!uid || !row) return false;
  return row.ownerId === uid
    || (typeof row.tokenId === 'string' && docs.token?.ownerId === uid)
    || (typeof row.charId === 'string' && docs.character?.ownerUid === uid);
}

// ── What players are shown of a creature (client utils/creatureView.ts; functions/discordTableCore.js) ─────────────

export interface TokenLike {
  name?: string; hidden?: boolean; isPlayerControlled?: boolean; characterId?: string | null; alignment?: string | null;
  trapData?: string | null; reveal?: { name?: boolean } | null; alias?: string | null; label?: string | null; ownerId?: string;
}
export interface CampaignLike {
  settings?: { showMonsterNames?: boolean } | null;
  tableEngine?: { state?: string } | null;
  hiddenCharacterIds?: string[];
  [k: string]: unknown;
}

const s = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const onPartySide = (t: TokenLike) => !!(t.isPlayerControlled || t.characterId || t.alignment === 'ally');
const isSecretKeeper = (t: TokenLike) => !onPartySide(t) && !t.trapData;

/** creatureView.ts `shownName`. */
export function shownName(t: TokenLike, showMonsterNames: boolean): string {
  const named = !isSecretKeeper(t) || (typeof t.reveal?.name === 'boolean' ? t.reveal.name : showMonsterNames);
  if (named) return s(t.name);
  const alias = s(t.alias).trim();
  if (alias) return alias.slice(0, 60);
  const label = s(t.label).trim();
  return label ? label.slice(0, 40) : 'Unknown creature';
}

/** functions/discordTableCore.js `publicCreature` — what players are shown of a row in the order; hidden = nothing. */
export function publicCreature(row: TableRow, ctx: { token?: TokenLike | null; campaign?: CampaignLike | null } = {}): { name: string | null; hidden: boolean; partySide: boolean } {
  const token = ctx.token ?? null;
  const campaign = ctx.campaign ?? null;
  const showMonsterNames = campaign?.settings?.showMonsterNames !== false;
  const engine = campaign?.tableEngine?.state === 'active';
  const hiddenChars = Array.isArray(campaign?.hiddenCharacterIds) ? campaign!.hiddenCharacterIds! : [];
  const charId = s(row.charId) || s(token?.characterId);
  if (token?.hidden === true) return { name: null, hidden: true, partySide: onPartySide(token) };
  if (charId && hiddenChars.includes(charId)) return { name: null, hidden: true, partySide: true };
  if (engine && row.isHidden === true) return { name: null, hidden: true, partySide: row.type === 'pc' };
  if (row.type === 'pc') return { name: s(row.name) || 'A hero', hidden: false, partySide: true };
  if (token) return { name: shownName({ ...token, name: s(token.name) || s(row.name) }, showMonsterNames), hidden: false, partySide: onPartySide(token) };
  if (row.isHidden === true) return { name: 'Unknown creature', hidden: false, partySide: false };
  if (row.type === 'npc') return { name: s(row.name) || 'A creature', hidden: false, partySide: false };
  return { name: showMonsterNames ? (s(row.name) || 'A creature') : 'Unknown creature', hidden: false, partySide: false };
}
