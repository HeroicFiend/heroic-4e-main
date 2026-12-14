/**
 * 0.8.363 (cPqkTY5A: "animations when attacks are made").
 *
 * One place that turns an attack's result into what the map shows, for every kind of table: a by-hand attack the
 * table resolves, its replay on every other seat (from the combat log's live page), a DM approving a player's
 * attack, and the engine-run fight (a delve, or a fight the campaign table runs — its own events). Before this, four
 * copies of the same few FxSystem calls sat in VttPage, and none of them could honour a player's "attack effects off".
 *
 * 0.8.367 (lane P, the same ticket): the recipes by attack kind, all drawn in code by FxSystem on the map canvas (no
 * image, video or audio file):
 *   melee   a short swing arc at the target, from the attacker's side;
 *   ranged  a streak from the attacker to each target — its travel time grows with the distance, within a cap
 *           (`streakSeconds`);
 *   close   a ring (burst) or a cone (blast) that grows from the attacker over the squares of the area;
 *   area    a ring that grows from the burst's origin square, or a wall that lights square by square — when the
 *           caller knows the template; otherwise the per-target impact alone;
 * then the impact every kind had before on each target (hit = flash, crit = gold flash + sparks, miss = "miss",
 * natural 1 = "miss" + dust). A target's impact waits until the shape reaches it (FxSystem holds it). Every recipe is
 * over in about 0.8 s and none blocks play. Colour by damage type (fire, cold, lightning, thunder, radiant, necrotic,
 * poison, acid, psychic, force — the site's damage-type palette in data/diceThemes.ts); weapon/untyped is steel.
 *
 * Sprites later: a licensed sprite pack (JB2A or another) would be one more recipe here — the FxStep for a kind and
 * damage type would name a sprite sheet instead of a drawn shape, and FxSystem would play it in the same layer with
 * the same gates. Callers would not change.
 *
 * What must never show: an attacker the viewer may not see (a hidden token, or an attack the log marks as by an
 * unseen attacker) — no pulse on it, and no swing, streak, ring or cone that starts from it or points at it: the
 * target's impact only. A target the viewer may not see gets nothing either, and no shape points at it. FxSystem's
 * own line-of-sight gate and its On / Reduced / Off mode (prefers-reduced-motion starts Reduced) still apply on top:
 * Reduced is the impact only (no travel, no growing shapes), Off is nothing.
 */
import { DAMAGE_DICE_COLORS } from '../../data/diceThemes.js';

export type AttackKind = 'melee' | 'ranged' | 'close' | 'area' | 'other';
export type AttackOutcome = 'hit' | 'crit' | 'miss' | 'fumble';
/** FxSystem's mode, as the recipes read it. */
export type AttackFxMotion = 'on' | 'reduced' | 'off';

/** A square box on the grid (squares, top-left + width/height). */
export interface GridBox { x: number; y: number; w: number; h: number }

/** The template an area or close attack covered, as far as the caller knows it. */
export interface AttackArea {
  /** burst = a square around a centre (close: the attacker; area: the origin square); blast = a square beside the
   *  attacker; wall = contiguous squares. */
  shape: 'burst' | 'blast' | 'wall';
  /** The template's squares as a box (burst, blast). */
  box?: GridBox | null;
  /** A close burst's size when no box is known (squares beyond the attacker's own). */
  size?: number | null;
  /** A wall's squares, in the order they were laid (at most WALL_CELLS_MAX). */
  cells?: Array<{ x: number; y: number }> | null;
}

/** 0.8.367: what a by-hand attack's combat-log row (`fx`) and a player's damage request (`attackFx`) carry so the other
 *  seats, and the DM approving it, draw the same shape and colour: the attack's form ("ranged 10", "closeBurst 1",
 *  "Melee weapon"), its damage type, its template. */
export interface AttackFxLog { form?: string; damageType?: string; area?: AttackArea }

export interface AttackEffectInput {
  kind: AttackKind;
  /** The attacker's token, when the table knows it. `hidden` = this viewer may not see it. */
  attacker?: { tokenId: string; hidden: boolean; side: 'party' | 'enemy' } | null;
  /** Each target. `hidden` = this viewer may not see that target. No `outcome` = the attack is declared and not yet
   *  resolved (an engine-run fight's AttackDeclared): the shape is drawn, the impact comes with the result. */
  targets: ReadonlyArray<{ tokenId: string; outcome?: AttackOutcome | null; hidden?: boolean }>;
  /** The damage type(s) the attack deals ("fire", "fire and radiant", ["cold"]) — colours the effect. */
  damageType?: string | readonly string[] | null;
  /** The power's keywords, read when no damage type is known (a power with the Fire keyword is fire). */
  keywords?: readonly string[] | null;
  /** The template, when the caller knows it (close and area attacks). */
  area?: AttackArea | null;
}

/** One drawing instruction, carried out by FxSystem. `reach` = the targets a shape arrives at (their impact waits). */
export type FxStep =
  | { op: 'pulse'; tokenId: string; color: number }
  | { op: 'flash'; tokenId: string; color?: number }
  | { op: 'burst'; tokenId: string; kind: 'crit' | 'fumble' }
  | { op: 'float'; tokenId: string; text: string; kind: 'miss' }
  | { op: 'swing'; from: string; to: string; color: number }
  | { op: 'streak'; from: string; to: string; color: number }
  | { op: 'ring'; at: { tokenId: string; size: number } | { box: GridBox }; color: number; reach: string[] }
  | { op: 'cone'; from: string; toward: { box: GridBox }; color: number; reach: string[] }
  | { op: 'wall'; cells: Array<{ x: number; y: number }>; color: number; reach: string[] };

export const PARTY_PULSE = 0x60c8ff;
export const ENEMY_PULSE = 0xff7a5c;
export const CRIT_GOLD = 0xffd34d;
/** Weapon / untyped damage: neutral steel. */
export const STEEL = 0xc4ccd6;
export const WALL_CELLS_MAX = 40;

// ── Colour by damage type ─────────────────────────────────────────────────────

export const DAMAGE_TYPES = ['fire', 'cold', 'lightning', 'thunder', 'radiant', 'necrotic', 'poison', 'acid', 'psychic', 'force'] as const;
export type FxDamageType = typeof DAMAGE_TYPES[number];

const hex = (s: string): number => parseInt(s.replace('#', ''), 16);
const bg = (t: FxDamageType, i: number): string => {
  const b = DAMAGE_DICE_COLORS[t].background;
  return Array.isArray(b) ? b[Math.min(i, b.length - 1)] : b;
};
/** One colour per damage type, each taken from that type's dice palette (data/diceThemes.ts DAMAGE_DICE_COLORS) —
 *  the swatch that reads on a dark map: fire's red-orange, cold's blue, lightning's yellow, thunder's pale numbers,
 *  radiant's gold, necrotic's pale violet, poison's violet, acid's green, psychic's magenta, force's cyan. */
export const DAMAGE_FX_COLORS: Readonly<Record<FxDamageType, number>> = {
  fire: hex(bg('fire', 1)),
  cold: hex(bg('cold', 1)),
  lightning: hex(bg('lightning', 0)),
  thunder: hex(DAMAGE_DICE_COLORS.thunder.foreground),
  radiant: hex(bg('radiant', 2)),
  necrotic: hex(DAMAGE_DICE_COLORS.necrotic.foreground),
  poison: hex(bg('poison', 3)),
  acid: hex(bg('acid', 0)),
  psychic: hex(bg('psychic', 2)),
  force: hex(bg('force', 0)),
};

/** The first damage type named — in the damage type(s), else in the keywords — or null (weapon / untyped). */
export function attackDamageTypeOf(damageType: AttackEffectInput['damageType'], keywords?: readonly string[] | null): FxDamageType | null {
  const first = (text: string): FxDamageType | null => {
    let best: FxDamageType | null = null; let at = Infinity;
    const s = text.toLowerCase();
    for (const t of DAMAGE_TYPES) {
      const i = s.search(new RegExp(`\\b${t}\\b`));
      if (i >= 0 && i < at) { at = i; best = t; }
    }
    return best;
  };
  const dt = Array.isArray(damageType) ? damageType.join(' ') : (damageType as string | null | undefined) ?? '';
  return first(dt) ?? first((keywords ?? []).join(' '));
}

/** The effect's colour: the damage type's, or steel. */
export function attackFxColor(input: Pick<AttackEffectInput, 'damageType' | 'keywords'>): number {
  const t = attackDamageTypeOf(input.damageType, input.keywords);
  return t ? DAMAGE_FX_COLORS[t] : STEEL;
}

// ── Kinds, areas, timing ──────────────────────────────────────────────────────

/** "Melee 1", "Ranged 10", "Close burst 1", "closeBlast 3", "Area burst 2 within 10", "wall 8" … → the kind. */
export function attackKindOf(form: string | null | undefined): AttackKind {
  const f = (form ?? '').trim().toLowerCase();
  if (f.startsWith('melee')) return 'melee';
  if (f.startsWith('ranged')) return 'ranged';
  if (f.startsWith('close')) return 'close';
  if (f.startsWith('area') || f.startsWith('wall')) return 'area';
  return 'other';
}

/** The bounding box of some squares. */
export function gridBoxOf(cells: ReadonlyArray<{ x: number; y: number }>): GridBox | null {
  if (!cells.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of cells) { x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x); y1 = Math.max(y1, c.y); }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * The template, from the targeting's own form ("closeBurst 1", "closeBlast 3", "areaBurst 2", "wall 8" — what the
 * table's aiming prints) and the squares it covered. Null when the form has no template (melee, ranged).
 */
export function attackAreaOf(form: string | null | undefined, cells: ReadonlyArray<{ x: number; y: number }> | null | undefined): AttackArea | null {
  const f = (form ?? '').trim().toLowerCase().replace(/\s+/g, '');
  const size = Number((form ?? '').match(/(\d+)/)?.[1] ?? NaN);
  const box = gridBoxOf(cells ?? []);
  if (f.startsWith('closeburst')) return { shape: 'burst', box, size: Number.isFinite(size) ? size : null };
  if (f.startsWith('closeblast')) return box ? { shape: 'blast', box } : null;
  if (f.startsWith('areaburst')) return box ? { shape: 'burst', box } : null;
  if (f.startsWith('wall') || f.startsWith('areawall')) return cells?.length ? { shape: 'wall', cells: cells.slice(0, WALL_CELLS_MAX).map(c => ({ x: c.x, y: c.y })) } : null;
  return null;
}

/**
 * The template of an engine-run attack, from its kind and the squares it covered (AttackDeclared `areaCells`): a close
 * attack whose squares surround the attacker's square is a burst, else a blast; an area attack whose squares fill a square
 * box is a burst, else a wall.
 */
export function attackAreaFromCells(
  kind: AttackKind, cells: ReadonlyArray<{ x: number; y: number }> | null | undefined, attackerCell?: { x: number; y: number } | null,
): AttackArea | null {
  const box = gridBoxOf(cells ?? []);
  if (!box || !cells) return null;
  if (kind === 'close') {
    // The engine's burst squares leave out the attacker's own: a box around the attacker is a burst.
    const holdsAttacker = !!attackerCell && attackerCell.x >= box.x && attackerCell.x < box.x + box.w
      && attackerCell.y >= box.y && attackerCell.y < box.y + box.h;
    return holdsAttacker ? { shape: 'burst', box } : { shape: 'blast', box };
  }
  if (kind === 'area') {
    const filled = box.w === box.h && cells.length >= box.w * box.h * 0.6;
    return filled ? { shape: 'burst', box } : { shape: 'wall', cells: cells.slice(0, WALL_CELLS_MAX).map(c => ({ x: c.x, y: c.y })) };
  }
  return null;
}

// ── Powers used with no attack roll (an engine-run fight) ──────────────────────

/** An engine power's targeting form, as a seat's view carries it (`ViewCombatant.powers[].area`). */
export interface EngineFormSpec { kind: string; size?: number }
type Cell = { x: number; y: number };

/**
 * 0.8.367 (lane P): the kind and template of a power used with NO attack roll in an engine-run fight (Magic Missile's
 * Effect damage). The engine declares no attack for it, so there are no template squares: a close burst rings the user
 * by its size; a blast's box is the squares of the creatures it landed on; an area burst is a box of its size centred on
 * them; a wall draws its impacts only. No form known (a creature whose cards this seat does not hold): a swing when
 * every target stands beside the user, else a streak.
 */
export function noRollFormOf(
  spec: EngineFormSpec | null | undefined, user: Cell | null | undefined, targets: ReadonlyArray<Cell>,
): { kind: AttackKind; area: AttackArea | null } {
  const k = spec?.kind ?? '';
  const size = typeof spec?.size === 'number' && spec.size >= 0 ? spec.size : null;
  const box = gridBoxOf(targets);
  if (k === 'melee') return { kind: 'melee', area: null };
  if (k === 'ranged') return { kind: 'ranged', area: null };
  if (k === 'closeBurst') return { kind: 'close', area: { shape: 'burst', size: size ?? 1 } };
  if (k === 'closeBlast') return { kind: 'close', area: box ? { shape: 'blast', box } : null };
  if (k === 'areaBurst') {
    if (!box) return { kind: 'area', area: null };
    const side = Math.max(2 * (size ?? 1) + 1, box.w, box.h);
    const cx = box.x + Math.floor((box.w - 1) / 2), cy = box.y + Math.floor((box.h - 1) / 2);
    const half = Math.floor((side - 1) / 2);
    return { kind: 'area', area: { shape: 'burst', box: { x: cx - half, y: cy - half, w: side, h: side } } };
  }
  if (k === 'wall') return { kind: 'area', area: null };
  if (k === 'personal') return { kind: 'other', area: null };
  const beside = !!user && targets.length > 0 && targets.every(t => Math.max(Math.abs(t.x - user.x), Math.abs(t.y - user.y)) <= 1);
  return { kind: beside ? 'melee' : 'ranged', area: null };
}

/** The parts of an engine event this reads (the shared event union, loosely). */
export interface EngineFxEvent { type: string; targetId?: unknown; sourceId?: unknown; attackId?: unknown; damageType?: unknown }

/**
 * 0.8.367 (lane P): where a power used with NO attack roll landed, from the engine's `PowerUsed` and the events of the
 * same batch: each target (not the user) that took damage from the user with no attack attached, or — on the other
 * side only — a condition or a forced move from the user. A heal or a boon on an ally is not an attack and draws
 * nothing. A `PowerUsed` that carries an `attackId` is drawn by its AttackDeclared instead (never twice). Null = no shape.
 */
export function noRollPowerLanding(
  use: { combatantId: string; targetIds: readonly string[]; attackId?: string | null },
  batch: ReadonlyArray<EngineFxEvent>,
  sideOf: (id: string) => string | null,
): { targetIds: string[]; damageType: string[] } | null {
  if (use.attackId) return null;
  const mine = sideOf(use.combatantId);
  const fromUser = (e: EngineFxEvent, id: string) => e.targetId === id && e.sourceId === use.combatantId && !e.attackId;
  const targetIds: string[] = [];
  const types: string[] = [];
  for (const id of new Set(use.targetIds)) {
    if (id === use.combatantId) continue;
    const dealt = batch.filter(e => e.type === 'DamageApplied' && fromUser(e, id));
    if (dealt.length) {
      targetIds.push(id);
      for (const d of dealt) if (Array.isArray(d.damageType)) types.push(...d.damageType.filter((t): t is string => typeof t === 'string'));
      continue;
    }
    const foe = sideOf(id) !== mine;
    if (foe && batch.some(e => (e.type === 'ConditionApplied' || e.type === 'ForcedMoved') && fromUser(e, id))) targetIds.push(id);
  }
  return targetIds.length ? { targetIds, damageType: [...new Set(types)] } : null;
}

/** A ranged streak's travel time: longer for a farther target, within a cap (seconds). */
export const STREAK_MIN_S = 0.12;
export const STREAK_MAX_S = 0.3;
export function streakSeconds(squares: number): number {
  return Math.min(STREAK_MAX_S, STREAK_MIN_S + 0.02 * Math.max(0, squares));
}
/** How long an area shape takes to grow over its squares (seconds) — the targets' impact waits for it. */
export function growSeconds(squaresAcross: number): number {
  return Math.min(0.3, 0.14 + 0.03 * Math.max(0, squaresAcross));
}
/** A melee swing reaches its target at this point (seconds). */
export const SWING_REACH_S = 0.11;

// ── The recipes ───────────────────────────────────────────────────────────────

/** The impact every kind plays on each target it reached. */
function impact(input: AttackEffectInput, color: number): FxStep[] {
  const steps: FxStep[] = [];
  for (const t of input.targets) {
    if (t.hidden || !t.outcome) continue;
    if (t.outcome === 'crit') {
      steps.push({ op: 'flash', tokenId: t.tokenId, color: CRIT_GOLD }, { op: 'burst', tokenId: t.tokenId, kind: 'crit' });
    } else if (t.outcome === 'hit') {
      steps.push(color === STEEL ? { op: 'flash', tokenId: t.tokenId } : { op: 'flash', tokenId: t.tokenId, color });
    } else {
      steps.push({ op: 'float', tokenId: t.tokenId, text: 'miss', kind: 'miss' });
      if (t.outcome === 'fumble') steps.push({ op: 'burst', tokenId: t.tokenId, kind: 'fumble' });
    }
  }
  return steps;
}

function seenAttacker(input: AttackEffectInput): string | null {
  const a = input.attacker;
  return a && !a.hidden ? a.tokenId : null;
}
function seenTargets(input: AttackEffectInput): string[] {
  return input.targets.filter(t => !t.hidden).map(t => t.tokenId);
}

/** The travel / growing shape for each kind (drawn before the impact; nothing that starts from or points at a token
 *  this viewer may not see). */
const SHAPES: Readonly<Record<AttackKind, (input: AttackEffectInput, color: number) => FxStep[]>> = {
  melee: (input, color) => {
    const from = seenAttacker(input);
    return from ? seenTargets(input).filter(id => id !== from).map(to => ({ op: 'swing' as const, from, to, color })) : [];
  },
  ranged: (input, color) => {
    const from = seenAttacker(input);
    return from ? seenTargets(input).filter(id => id !== from).map(to => ({ op: 'streak' as const, from, to, color })) : [];
  },
  close: (input, color) => {
    // A close attack grows FROM the attacker: drawn only when the attacker is seen (it would point at it).
    const from = seenAttacker(input);
    const area = input.area;
    if (!from || !area) return [];
    const reach = seenTargets(input);
    if (area.shape === 'burst') {
      const size = area.size ?? (area.box ? Math.max(1, Math.floor((area.box.w - 1) / 2)) : null);
      return size != null ? [{ op: 'ring', at: { tokenId: from, size }, color, reach }] : [];
    }
    if (area.shape === 'blast' && area.box) return [{ op: 'cone', from, toward: { box: area.box }, color, reach }];
    return [];
  },
  area: (input, color) => {
    // An area attack grows from its origin square, not from the attacker: drawn when the viewer sees the attacker or
    // at least one target (an attack nobody on this screen can see draws nothing).
    const area = input.area;
    const reach = seenTargets(input);
    if (!area || (!seenAttacker(input) && reach.length === 0)) return [];
    if (area.shape === 'burst' && area.box) return [{ op: 'ring', at: { box: area.box }, color, reach }];
    if (area.shape === 'wall' && area.cells?.length) return [{ op: 'wall', cells: area.cells.slice(0, WALL_CELLS_MAX), color, reach }];
    return [];
  },
  other: () => [],
};

/** The recipe per attack kind: pulse, shape, impact. A new look for one kind goes here; callers never change. */
function recipe(input: AttackEffectInput, motion: AttackFxMotion): FxStep[] {
  if (motion === 'off') return [];
  const color = attackFxColor(input);
  const a = input.attacker;
  const steps: FxStep[] = [];
  if (a && !a.hidden) steps.push({ op: 'pulse', tokenId: a.tokenId, color: a.side === 'party' ? PARTY_PULSE : ENEMY_PULSE });
  // Reduced motion: the impact only — no travel, no growing shapes.
  if (motion === 'on') steps.push(...(SHAPES[input.kind] ?? SHAPES.other)(input, color));
  steps.push(...impact(input, color));
  return steps;
}

export const ATTACK_EFFECTS: Readonly<Record<AttackKind, (input: AttackEffectInput, motion?: AttackFxMotion) => FxStep[]>> = {
  melee: (i, m = 'on') => recipe({ ...i, kind: 'melee' }, m),
  ranged: (i, m = 'on') => recipe({ ...i, kind: 'ranged' }, m),
  close: (i, m = 'on') => recipe({ ...i, kind: 'close' }, m),
  area: (i, m = 'on') => recipe({ ...i, kind: 'area' }, m),
  other: (i, m = 'on') => recipe({ ...i, kind: 'other' }, m),
};

/** What an attack draws on this screen (pure — the unit tests read it). */
export function attackEffectSteps(input: AttackEffectInput, motion: AttackFxMotion = 'on'): FxStep[] {
  return recipe(input, motion);
}

/**
 * What a DM's screen tells the other seats about an attack it applied for a player (a player's by-hand attack is
 * applied by the DM's approval and writes no combat-log row for the seats to replay). Every seat reads it, so it
 * names only what every player may see: no attacker the players may not see, no target they may not see.
 * `concealedFromPlayers` is the campaign's rule (utils/vttPermissions isTokenConcealed).
 */
export interface AttackFxBroadcast {
  kind: AttackKind;
  attacker: { tokenId: string; side: 'party' | 'enemy' } | null;
  targets: Array<{ tokenId: string; outcome: AttackOutcome }>;
  /** 0.8.367: the colour's source and the template, when known. */
  damageType?: string | null;
  area?: AttackArea | null;
}
export function attackFxBroadcast(input: AttackEffectInput, concealedFromPlayers: (tokenId: string) => boolean): AttackFxBroadcast | null {
  const a = input.attacker;
  const attacker = a && !concealedFromPlayers(a.tokenId) ? { tokenId: a.tokenId, side: a.side } : null;
  const targets = input.targets
    .filter((t): t is { tokenId: string; outcome: AttackOutcome; hidden?: boolean } => !!t.outcome && !concealedFromPlayers(t.tokenId))
    .map(t => ({ tokenId: t.tokenId, outcome: t.outcome }));
  if (targets.length === 0) return null;
  const out: AttackFxBroadcast = { kind: input.kind, attacker, targets };
  const dt = attackDamageTypeOf(input.damageType, input.keywords);
  if (dt) out.damageType = dt;
  // A close template is drawn from the attacker: it goes out only with an attacker the players may see.
  if (input.area && (input.kind !== 'close' || attacker)) out.area = input.area;
  return out;
}

/** The FxSystem calls the steps need (FxSystem implements all of them; a test double may leave the shapes out). */
export interface AttackFxTarget {
  attackPulse(tokenId: string, opts?: { color?: number }): void;
  hitFlash(tokenId: string, opts?: { color?: number; shake?: boolean }): void;
  burst(tokenId: string, kind: 'crit' | 'fumble'): void;
  floatTextOverToken(tokenId: string, text: string, kind: 'miss'): void;
  getMode?(): AttackFxMotion;
  attackSwing?(from: string, to: string, color: number): void;
  attackStreak?(from: string, to: string, color: number): void;
  attackRing?(at: { tokenId: string; size: number } | { box: GridBox }, color: number, reach: string[]): void;
  attackCone?(from: string, toward: { box: GridBox }, color: number, reach: string[]): void;
  attackWall?(cells: Array<{ x: number; y: number }>, color: number, reach: string[]): void;
}

/** Play an attack's effects on this screen — nothing when the viewer turned attack effects off. */
export function playAttackEffect(fx: AttackFxTarget | null | undefined, input: AttackEffectInput, enabled: boolean): void {
  if (!fx || !enabled) return;
  const motion: AttackFxMotion = fx.getMode?.() ?? 'on';
  for (const s of attackEffectSteps(input, motion)) {
    switch (s.op) {
      case 'pulse': fx.attackPulse(s.tokenId, { color: s.color }); break;
      case 'flash': fx.hitFlash(s.tokenId, s.color != null ? { color: s.color } : undefined); break;
      case 'burst': fx.burst(s.tokenId, s.kind); break;
      case 'float': fx.floatTextOverToken(s.tokenId, s.text, s.kind); break;
      case 'swing': fx.attackSwing?.(s.from, s.to, s.color); break;
      case 'streak': fx.attackStreak?.(s.from, s.to, s.color); break;
      case 'ring': fx.attackRing?.(s.at, s.color, s.reach); break;
      case 'cone': fx.attackCone?.(s.from, s.toward, s.color, s.reach); break;
      case 'wall': fx.attackWall?.(s.cells, s.color, s.reach); break;
    }
  }
}
