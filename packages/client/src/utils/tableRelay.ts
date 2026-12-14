/**
 * 0.8.351 (lane V-PERM): the player → DM relay at a campaign table, one path for every change a player's card makes to
 * a token the player may not write (a monster's, a DM-run NPC's). firestore.rules keeps those token documents the DM's
 * to write (0.8.317), so the player's screen sends a prompt addressed to the table's DMs — not to one uid — and
 * whichever DM tab is open claims it (a transaction: the first claim deletes it, a second finds nothing) and makes the
 * write. Before this the 0.8.349 designation relay went to `campaign.dmUid` only, so a co-DM running the table alone
 * never received it, and forced movement, temporary hit points on a token with no character and conditions outside a
 * designation had no relay at all (they changed the player's screen only).
 *
 * The rules (firestore.rules, "0.8.351 (V-PERM): relay prompts") accept a prompt to TABLE_DMS only in these shapes —
 * RELAY_KEYS is the client side of that whitelist, and scripts/check-vtt-rules.mjs pins both.
 * The DM's tab checks each relay against the board before writing it (relayLanding): the token is still there, a
 * forced move starts from the square the player saw and stays within its distance, a condition is one the table
 * knows, temporary hit points go only on a token without a character (a character's go to its live doc through the
 * owner — the 'temp-hp' prompt to a uid, unchanged).
 */

/** The `toUid` of a prompt every DM of the campaign (the owner, or a member row 'dm' / 'co-dm') receives. */
export const TABLE_DMS = 'table-dms';

export type RelayKind = 'designate' | 'forced-move' | 'temp-hp' | 'condition' | 'heal' | 'effect';
export const RELAY_KINDS: readonly RelayKind[] = ['designate', 'forced-move', 'temp-hp', 'condition', 'heal', 'effect'];

const COMMON_KEYS = ['kind', 'toUid', 'fromUid', 'fromName', 'label', 'tokenId', 'createdAt'] as const;
/** Every key a relay prompt of each kind may carry (firestore.rules `relayKeysOk`). */
export const RELAY_KEYS: Record<RelayKind, readonly string[]> = {
  designate: [...COMMON_KEYS, 'conditionId', 'source'],
  'forced-move': [...COMMON_KEYS, 'x', 'y', 'fromX', 'fromY', 'moveType', 'distance'],
  'temp-hp': [...COMMON_KEYS, 'amount'],
  condition: [...COMMON_KEYS, 'conditionId', 'source', 'op', 'duration', 'whose'],
  // 0.8.351 (V-PERM-B): hit points a player's card gives a creature only the table may write (V-CTABLE's 'heal').
  heal: [...COMMON_KEYS, 'amount'],
  // 0.8.363 (lane T2 item 1): a timed effect a player's power or feature lays on a creature that player may not write —
  // see effectRelay below.
  // 0.8.365 (lane R2 item 6): and the rest of what a power's line leaves that the table counts (utils/riderEffect
  // readLineEffects) — conditions, ongoing damage, regeneration, a next-attack rider.
  // 0.8.365 (lane F, K2's item d): `op: 'remove'` — the sender takes off an effect its own hero laid (effectRemoveRelay).
  effect: [...COMMON_KEYS, 'conditionId', 'source', 'duration', 'whose', 'customLabel', 'note', 'bonuses', 'resist', 'conditions', 'ongoing', 'regeneration', 'nextAttack', 'op'],
};

/** Conditions a relay may carry: the table's condition list plus the designation markers (firestore.rules
 *  `relayConditionIds`, the same list). */
export const RELAY_CONDITION_IDS: readonly string[] = [
  'blinded', 'dazed', 'deafened', 'dominated', 'dying', 'stabilized', 'grabbed', 'helpless', 'immobilized', 'marked',
  'petrified', 'prone', 'restrained', 'slowed', 'stunned', 'surprised', 'unconscious', 'weakened', 'insubstantial',
  'invisible', 'grantingAdvantage', 'quarry', 'curse', 'oath',
];
export type RelayDuration = 'saveEnds' | 'untilEndOfNextTurn' | 'untilStartOfNextTurn' | 'encounter';
export const RELAY_DURATIONS: readonly RelayDuration[] = ['saveEnds', 'untilEndOfNextTurn', 'untilStartOfNextTurn', 'encounter'];

/** Limits the rules hold too. */
export const RELAY_LIMITS = {
  name: 80, label: 200, id: 128, maxDistance: 20, maxTempHp: 500, maxCoord: 1000, maxHeal: 999,
  /** 0.8.363 (T2): an effect relay's note, the size of one bonus, one resistance, and how many one player may have
   *  waiting at once (the prompt's id is one of EFFECT_SLOTS per writer — a rule cannot count documents, but it can hold
   *  the id to a short list, and a create on an id that exists is refused). */
  note: 300, maxBonus: 10, maxResist: 50, effectSlots: 8,
  /** 0.8.365 (lane R2 item 6): conditions one effect may carry; ongoing damage, regeneration, a next-attack rider's extra
   *  damage and temporary hit points (each 1..maxRider); its attack bonus (1..maxBonus). */
  maxConditions: 4, maxRider: 50,
} as const;

export interface RelayBase { fromUid: string; fromName: string; tokenId: string; tokenName: string }

/** A prompt body (without createdAt, which sendVttPrompt stamps) — only the kind's keys, every limit applied. */
export type RelayPromptBody = Record<string, string | number> & { kind: RelayKind; toUid: string };

const clip = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);

function base(kind: RelayKind, b: RelayBase, label: string): RelayPromptBody {
  return {
    kind, toUid: TABLE_DMS, fromUid: b.fromUid, fromName: clip(b.fromName || 'Player', RELAY_LIMITS.name),
    label: clip(label, RELAY_LIMITS.label), tokenId: b.tokenId,
  };
}

export function designateRelay(b: RelayBase & { conditionId: string; source: string }): RelayPromptBody {
  return { ...base('designate', b, `${b.source}: ${b.conditionId} on ${b.tokenName}`), conditionId: b.conditionId, source: clip(b.source, RELAY_LIMITS.name) };
}

export function forcedMoveRelay(b: RelayBase & {
  from: { x: number; y: number }; to: { x: number; y: number }; moveType: 'push' | 'pull' | 'slide'; distance: number;
}): RelayPromptBody {
  return {
    ...base('forced-move', b, `${b.fromName}: ${b.moveType} ${b.tokenName} ${b.distance}`),
    x: b.to.x, y: b.to.y, fromX: b.from.x, fromY: b.from.y, moveType: b.moveType, distance: b.distance,
  };
}

export function tempHpRelay(b: RelayBase & { amount: number; source: string }): RelayPromptBody {
  return { ...base('temp-hp', b, `${b.source}: ${b.tokenName} gains ${b.amount} temporary hit points`), amount: Math.floor(b.amount) };
}

export function conditionRelay(b: RelayBase & {
  op: 'add' | 'remove'; conditionId: string; source: string; duration: RelayDuration; whose?: string | null;
}): RelayPromptBody {
  const body: RelayPromptBody = {
    ...base('condition', b, `${b.source}: ${b.tokenName} ${b.op === 'add' ? 'gains' : 'loses'} ${b.conditionId}`),
    op: b.op, conditionId: b.conditionId, source: clip(b.source, RELAY_LIMITS.name), duration: b.duration,
  };
  if (b.whose) body.whose = b.whose;
  return body;
}

/** 0.8.351 (V-PERM-B): hit points a player's card gives a creature this screen may not write (a monster, a DM-run NPC,
 *  a character the DM runs) — any DM tab lands them. */
export function healRelay(b: RelayBase & { amount: number; source: string }): RelayPromptBody {
  const amount = Math.floor(b.amount);
  return { ...base('heal', b, `${b.source}: ${b.tokenName} regains ${amount} hit points`), amount };
}

// ── 0.8.363 (lane T2 item 1): a timed effect on a creature the player may not write ──────────────────────────────────
// A player's power or feature that lays an effect on another creature — the runepriest's Rune of Protection "+1 to all
// defenses until the end of your next turn" on an ally, a warlord's slowed on a monster, a feature's concealment on a
// friend — was only logged when the creature was another player's hero (or a monster, for anything but a named
// condition). The token rules are not loosened (a token is written by the DM team, or its own owner): the player sends
// an 'effect' prompt, and the screen that may write that token lands it —
//   - a monster, an NPC or a character the DMs run: addressed to TABLE_DMS; any DM tab claims it;
//   - another player's character: addressed to that player (the token's ownerId); their own screen claims it and
//     writes their own token — or a DM tab does, whichever is open first (both watch it; the claim is a transaction).
// With no DM tab and the owner away (play-by-post) the prompt waits in the session until one of them opens the table,
// and the sender is told it is waiting. Each writer has at most RELAY_LIMITS.effectSlots waiting (the prompt's id is
// `fx-<uid>-<n>`). firestore.rules `validEffectRelay` holds every limit below and checks that the writer is a member
// with a character in the campaign, that the token is one the writer can read (not a hidden one — lane T1), and that
// the prompt is addressed to the DMs or to that token's owner.

/** Every defense or attack number an effect may carry (getTokenDefense reads all/ac/fortitude/reflex/will; the attack
 *  roll reads `attack`). */
// 0.8.365 (lane R2 item 6): and the holder's damage rolls, saving throws and speed (riderEffect's `bonuses`).
export const EFFECT_BONUS_KEYS: readonly string[] = ['all', 'ac', 'fortitude', 'reflex', 'will', 'attack', 'damage', 'save', 'speed'];
/** Damage types an effect's resistance (positive) or vulnerability (negative) may name. */
export const EFFECT_RESIST_KEYS: readonly string[] = ['all', 'acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison', 'psychic', 'radiant', 'thunder'];
const CUSTOM_ID_RE = /^custom:[a-z0-9-]{1,60}$/;
/** 0.8.365 (lane R2 item 6): the conditions an effect may carry beside its own id — the relay's named conditions and the
 *  table ids riderEffect lays that are not designations (concealment, no opportunity attacks, removed from play). */
export const EFFECT_CONDITION_IDS: readonly string[] = [
  'blinded', 'dazed', 'deafened', 'dominated', 'grabbed', 'helpless', 'immobilized', 'marked', 'petrified', 'prone', 'restrained',
  'slowed', 'stunned', 'surprised', 'unconscious', 'weakened', 'insubstantial', 'invisible', 'grantingAdvantage',
  'partialConcealment', 'totalConcealment', 'noOpportunityAttacks', 'removedFromPlay',
];
/** Ongoing damage types (the resistance types, and untyped). */
export const EFFECT_ONGOING_TYPES: readonly string[] = ['untyped', 'acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison', 'psychic', 'radiant', 'thunder'];
/** 0.8.365 (lane R2 item 8): an effect's clock may also be "until the end of your turn" — the sender's current turn
 *  (`whose` required); landed as the sender's next-turn clock already counted for this round. */
export type EffectRelayDuration = RelayDuration | 'untilEndOfThisTurn';
export const EFFECT_DURATIONS: readonly EffectRelayDuration[] = [...RELAY_DURATIONS, 'untilEndOfThisTurn'];
const DICE_RE = /^\d{1,2}d\d{1,3}(?:\+\d{1,3})?$/;
export interface RelayNextAttack { by: 'ally' | 'self' | 'any'; byTokenId?: string; extraDamage?: number; extraDice?: string; attack?: number; tempHp?: number }
export interface RelayEffectExtras {
  conditions: string[] | null; ongoing: { amount: number; type: string } | null; regeneration: number | null; nextAttack: RelayNextAttack | null;
}
/** The extras cut to the rules' bounds (null = not sent). */
export function boundedEffectExtras(x: {
  conditions?: unknown; ongoing?: unknown; regeneration?: unknown; nextAttack?: unknown;
}): RelayEffectExtras {
  const conds = Array.isArray(x.conditions) ? [...new Set(x.conditions.filter((c): c is string => typeof c === 'string' && EFFECT_CONDITION_IDS.includes(c)))].slice(0, RELAY_LIMITS.maxConditions) : [];
  const o = x.ongoing as { amount?: unknown; type?: unknown } | null | undefined;
  const ongoing = o && typeof o.amount === 'number' && Number.isFinite(o.amount) && o.amount >= 1
    ? { amount: Math.min(RELAY_LIMITS.maxRider, Math.trunc(o.amount)), type: typeof o.type === 'string' && EFFECT_ONGOING_TYPES.includes(o.type) ? o.type : 'untyped' } : null;
  const regeneration = typeof x.regeneration === 'number' && Number.isFinite(x.regeneration) && x.regeneration >= 1 ? Math.min(RELAY_LIMITS.maxRider, Math.trunc(x.regeneration)) : null;
  let nextAttack: RelayNextAttack | null = null;
  const n = x.nextAttack as Record<string, unknown> | null | undefined;
  if (n && (n.by === 'ally' || n.by === 'self' || n.by === 'any')) {
    const out: RelayNextAttack = { by: n.by };
    if (typeof n.byTokenId === 'string' && n.byTokenId.length > 0 && n.byTokenId.length <= RELAY_LIMITS.id) out.byTokenId = n.byTokenId;
    const cut = (v: unknown, hi: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.min(hi, Math.trunc(v)) : null);
    const dmg = cut(n.extraDamage, RELAY_LIMITS.maxRider); if (dmg) out.extraDamage = dmg;
    if (typeof n.extraDice === 'string' && DICE_RE.test(n.extraDice)) out.extraDice = n.extraDice;
    const atk = cut(n.attack, RELAY_LIMITS.maxBonus); if (atk) out.attack = atk;
    const thp = cut(n.tempHp, RELAY_LIMITS.maxRider); if (thp) out.tempHp = thp;
    if (out.extraDamage || out.extraDice || out.attack || out.tempHp) nextAttack = out;
  }
  return { conditions: conds.length ? conds : null, ongoing, regeneration, nextAttack };
}

/** The prompt id of a writer's slot n. */
export function effectRelayDocId(uid: string, slot: number): string {
  return `fx-${uid}-${slot}`;
}
/** Every slot id of a writer (the rules' list). */
export function effectRelayDocIds(uid: string): string[] {
  return Array.from({ length: RELAY_LIMITS.effectSlots }, (_, n) => effectRelayDocId(uid, n));
}

function boundedNumbers(m: Record<string, number> | null | undefined, keys: readonly string[], lo: number, hi: number): Record<string, number> | null {
  if (!m) return null;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(m)) {
    if (!keys.includes(k) || typeof v !== 'number' || !Number.isFinite(v)) continue;
    const n = Math.max(lo, Math.min(hi, Math.trunc(v)));
    if (n !== 0) out[k] = n;
  }
  return Object.keys(out).length ? out : null;
}

/** The custom effect id for a name ("Rune of Mending (Rune of Protection)" → custom:rune-of-mending-rune-of-protection). */
export function customEffectId(name: string): string {
  const full = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'effect';
  if (full.length <= 60) return `custom:${full}`;
  // 0.8.370: a name longer than the id holds (a long card name with the note's first words — two entries of one card
  // differ only there) keeps its start and ends in a short hash of the whole name, so two such names never share an id.
  let h = 0x811c9dc5;
  for (let i = 0; i < full.length; i++) { h ^= full.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `custom:${full.slice(0, 52).replace(/-+$/, '')}-${h.toString(36)}`;
}

export function effectRelay(b: RelayBase & {
  /** A named condition (RELAY_CONDITION_IDS) or a custom effect's id (`custom:<slug>`, customEffectId). */
  conditionId: string;
  source: string;
  duration: EffectRelayDuration;
  whose?: string | null;
  /** The token's player, when another player runs it; null/undefined = the table's DMs. */
  toUid?: string | null;
  custom?: { label: string; note?: string | null } | null;
  bonuses?: Record<string, number> | null;
  resist?: Record<string, number> | null;
  /** 0.8.365 (lane R2 item 6): conditions, ongoing damage, regeneration, a next-attack rider (boundedEffectExtras). */
  conditions?: string[] | null;
  ongoing?: { amount: number; type?: string } | null;
  regeneration?: number | null;
  nextAttack?: RelayNextAttack | null;
}): RelayPromptBody & { bonuses?: Record<string, number>; resist?: Record<string, number> } {
  const label = b.custom?.label ?? b.conditionId;
  const body: Record<string, unknown> = {
    ...base('effect', b, `${b.source}: ${b.tokenName} gains ${label}`),
    toUid: b.toUid || TABLE_DMS,
    conditionId: b.conditionId, source: clip(b.source || 'Player', RELAY_LIMITS.name), duration: b.duration,
  };
  if (b.whose) body.whose = clip(b.whose, RELAY_LIMITS.id);
  if (b.custom) {
    body.customLabel = clip(b.custom.label || 'Effect', RELAY_LIMITS.name);
    if (b.custom.note) body.note = clip(b.custom.note, RELAY_LIMITS.note);
  }
  const bonuses = boundedNumbers(b.bonuses, EFFECT_BONUS_KEYS, -RELAY_LIMITS.maxBonus, RELAY_LIMITS.maxBonus);
  if (bonuses) body.bonuses = bonuses;
  const resist = boundedNumbers(b.resist, EFFECT_RESIST_KEYS, -RELAY_LIMITS.maxResist, RELAY_LIMITS.maxResist);
  if (resist) body.resist = resist;
  const x = boundedEffectExtras(b);
  if (x.conditions) body.conditions = x.conditions;
  if (x.ongoing) body.ongoing = x.ongoing;
  if (x.regeneration) body.regeneration = x.regeneration;
  if (x.nextAttack) body.nextAttack = x.nextAttack;
  return body as RelayPromptBody & { bonuses?: Record<string, number>; resist?: Record<string, number> };
}

/**
 * 0.8.365 (lane F — left by lane K2: a power the player stops sustaining left its conditions on the monsters, which a player
 * cannot write): "take off the effect I laid". The same 'effect' prompt with `op: 'remove'`, as strict as the rest: `whose`
 * is the sender's own token and `source` its name (firestore.rules checks the writer owns that token and that it bears that
 * name), and the tab that lands it takes off only an effect of that id that this source put on the token (relayLanding).
 */
export function effectRemoveRelay(b: RelayBase & { conditionId: string; source: string; whose: string; toUid?: string | null; customLabel?: string | null }): RelayPromptBody {
  // 0.8.371: the rules ask every `custom:` id to carry its name (customLabel), a removal too; without it the prompt was
  // refused, so a custom entry a player's hero gave another hero could not be taken off from the player's screen.
  const label = b.conditionId.startsWith('custom:') ? clip((b.customLabel ?? '').trim() || b.conditionId.slice(7), RELAY_LIMITS.name) : '';
  return {
    ...base('effect', b, `${b.source}: ${b.tokenName} loses ${b.conditionId}`),
    toUid: b.toUid || TABLE_DMS,
    conditionId: b.conditionId, source: clip(b.source || 'Player', RELAY_LIMITS.name), duration: 'encounter',
    whose: clip(b.whose, RELAY_LIMITS.id), op: 'remove',
    ...(label ? { customLabel: label } : {}),
  };
}

/** May THIS screen land an 'effect' prompt on that token? A DM tab may land any; a player only on a token they own
 *  (their own character's) — the same line the token rules draw. */
export function mayLandEffect(p: { kind?: string; toUid?: string }, tok: { ownerId?: string | null } | undefined, me: { uid: string | null; isDm: boolean }): boolean {
  if (p.kind !== 'effect' || !tok || !me.uid) return false;
  if (me.isDm) return true;
  return !!tok.ownerId && tok.ownerId === me.uid && p.toUid === me.uid;
}

/**
 * 0.8.351 (V-PERM-B): who a prompt about a creature goes to — its player when a player runs it, else every DM of the
 * table (a monster, an NPC, a character the owner or a co-DM runs: any DM tab present may land it). `isTableDm` is the
 * client's view of the rules' isDMorCoDM (the owner, or a member row 'dm' / 'co-dm').
 */
export function promptRecipient(ownerUid: string | null | undefined, isTableDm: (uid: string) => boolean): string {
  return ownerUid && !isTableDm(ownerUid) ? ownerUid : TABLE_DMS;
}

// ── 0.8.351 (V-PERM-B): the two table-DM prompts that are not token relays ───────────────────────────────────────────
// 'apply-damage' — a player's resolved attack, which a DM tab applies (a click, or on arrival with "Apply Rolled Damage
// Automatically") — and 'surge-adjust' — a DM's surge −1/+1 on a character that DM cannot write, which the tab that can
// write the character's live doc lands. firestore.rules ("0.8.351 (V-PERM-B)") holds the same key lists.
export type TableDmPromptKind = 'apply-damage' | 'surge-adjust';
export const TABLE_DM_PROMPT_KEYS: Record<TableDmPromptKind, readonly string[]> = {
  'apply-damage': ['kind', 'toUid', 'fromUid', 'fromName', 'label', 'createdAt',
    'applyTargets', 'damageType', 'applyEffects', 'alwaysEffects', 'missEffects', 'attackerTokenId', 'forcedMoveByPlayer', 'attackFx'],
  'surge-adjust': ['kind', 'toUid', 'fromUid', 'fromName', 'label', 'createdAt', 'charId', 'amount'],
};
/** The rules' bounds on an apply-damage prompt; the DM tab clamps each target's damage to `damage`. */
export const APPLY_LIMITS = { targets: 30, effects: 20, damage: 999, damageType: 40, fxForm: 40, fxCells: 40 } as const;

export interface ApplyTarget { tokenId: string; damage: number; hit?: boolean }
export type TableDmPromptBody = Record<string, unknown> & { kind: TableDmPromptKind; toUid: string };

/** A player's resolved attack, addressed to every DM of the table — only the keys the rules accept, every bound held
 *  (a request that would not fit is cut to fit rather than refused: the first 30 targets, the first 20 riders). */
export function applyDamageRelay(b: {
  fromUid: string; fromName: string; label: string; applyTargets: ApplyTarget[]; damageType: string | null;
  applyEffects: Array<Record<string, unknown>>; alwaysEffects: Array<Record<string, unknown>>;
  missEffects: Array<Record<string, unknown>>; attackerTokenId: string | null; forcedMoveByPlayer?: boolean;
  /** 0.8.367 (lane P, cPqkTY5A): the attack's form and template, for the effect the DM's approval draws
   *  (engine/fx/attackEffects.ts AttackFxLog). The rules take a map of at most three keys; a wall's squares are capped. */
  attackFx?: { form?: string; damageType?: string; area?: { shape: string; box?: unknown; size?: unknown; cells?: unknown[] | null } } | null;
}): TableDmPromptBody {
  const body: TableDmPromptBody = {
    kind: 'apply-damage', toUid: TABLE_DMS, fromUid: b.fromUid, fromName: clip(b.fromName || 'Player', RELAY_LIMITS.name),
    label: clip(b.label, RELAY_LIMITS.label),
    applyTargets: b.applyTargets.slice(0, APPLY_LIMITS.targets).map(t => ({
      tokenId: t.tokenId, damage: Math.max(0, Math.min(APPLY_LIMITS.damage, Math.floor(t.damage || 0))), hit: t.hit !== false,
    })),
    damageType: clip(b.damageType || 'untyped', APPLY_LIMITS.damageType),
    applyEffects: b.applyEffects.slice(0, APPLY_LIMITS.effects),
    alwaysEffects: b.alwaysEffects.slice(0, APPLY_LIMITS.effects),
    missEffects: b.missEffects.slice(0, APPLY_LIMITS.effects),
    attackerTokenId: b.attackerTokenId && b.attackerTokenId.length <= RELAY_LIMITS.id ? b.attackerTokenId : null,
  };
  if (b.forcedMoveByPlayer) body.forcedMoveByPlayer = true;
  if (b.attackFx && (b.attackFx.form || b.attackFx.area)) {
    const fx: Record<string, unknown> = {};
    if (b.attackFx.form) fx.form = clip(b.attackFx.form, APPLY_LIMITS.fxForm);
    if (b.attackFx.damageType) fx.damageType = clip(b.attackFx.damageType, APPLY_LIMITS.damageType);
    if (b.attackFx.area) {
      const a = b.attackFx.area;
      fx.area = { shape: a.shape, ...(a.box ? { box: a.box } : {}), ...(a.size != null ? { size: a.size } : {}), ...(a.cells?.length ? { cells: a.cells.slice(0, APPLY_LIMITS.fxCells) } : {}) };
    }
    body.attackFx = fx;
  }
  return body;
}

/** A DM's surge change (±1) on a character the sending DM cannot write, for whichever DM tab can. */
export function surgeAdjustRelay(b: { fromUid: string; fromName: string; charId: string; delta: number; label: string }): TableDmPromptBody {
  return {
    kind: 'surge-adjust', toUid: TABLE_DMS, fromUid: b.fromUid, fromName: clip(b.fromName || 'DM', RELAY_LIMITS.name),
    label: clip(b.label, RELAY_LIMITS.label), charId: b.charId, amount: b.delta < 0 ? -1 : 1,
  };
}

/** The keys on a table-DM prompt body that the rules would refuse (empty = acceptable shape). */
export function tableDmPromptKeysRefused(body: Record<string, unknown>): string[] {
  const allowed = TABLE_DM_PROMPT_KEYS[body.kind as TableDmPromptKind];
  if (!allowed) return Object.keys(body);
  return Object.keys(body).filter(k => !allowed.includes(k));
}

/** The DM tab's check on a claimed apply-damage request: the targets still on the map, each damage a whole number in
 *  bounds (the rules cannot look inside the list). */
export function applyTargetsLanding(
  targets: ReadonlyArray<{ tokenId?: unknown; damage?: unknown; hit?: unknown }> | null | undefined,
  tokens: ReadonlyArray<{ id: string }>,
): ApplyTarget[] {
  const out: ApplyTarget[] = [];
  for (const t of (targets ?? []).slice(0, APPLY_LIMITS.targets)) {
    if (typeof t?.tokenId !== 'string' || !tokens.some(x => x.id === t.tokenId)) continue;
    const dmg = typeof t.damage === 'number' && Number.isFinite(t.damage) ? Math.max(0, Math.min(APPLY_LIMITS.damage, Math.floor(t.damage))) : 0;
    out.push({ tokenId: t.tokenId, damage: dmg, hit: t.hit !== false });
  }
  return out;
}

/** The live-doc patch for hit points regained (useTokenEffects.applyHeal's arithmetic: capped at max, dying ends,
 *  bloodied ends above half) — null when nothing changes. */
export function healLivePatch(
  v: { currentHp?: unknown; maxHp?: unknown; conditions?: unknown },
  amount: number,
): { currentHp: number; conditions: string[] } | null {
  if (!(amount > 0)) return null;
  const maxHp = typeof v.maxHp === 'number' && v.maxHp > 0 ? v.maxHp : 1;
  const from = Math.max(0, typeof v.currentHp === 'number' ? v.currentHp : 0);
  const newHp = Math.min(maxHp, from + Math.floor(amount));
  const conds = Array.isArray(v.conditions) ? (v.conditions as unknown[]).filter((c): c is string => typeof c === 'string') : [];
  const conditions = conds.filter(c => c !== 'dying' && (c !== 'bloodied' || newHp <= Math.floor(maxHp / 2)));
  if (newHp === from && conditions.length === conds.length) return null;
  return { currentHp: newHp, conditions };
}

/** A relay prompt as read back (sendVttPrompt's document). */
export interface RelayPrompt {
  kind: string; toUid: string; fromUid: string; fromName: string; label?: string; tokenId?: string | null;
  conditionId?: string | null; source?: string | null;
  x?: number | null; y?: number | null; fromX?: number | null; fromY?: number | null;
  moveType?: string | null; distance?: number | null;
  amount?: number | null;
  op?: string | null; duration?: string | null; whose?: string | null;
  /** effect (0.8.363 T2) */
  customLabel?: string | null; note?: string | null;
  bonuses?: Record<string, unknown> | null; resist?: Record<string, unknown> | null;
  /** effect (0.8.365 R2) */
  conditions?: unknown; ongoing?: unknown; regeneration?: unknown; nextAttack?: unknown;
}

/** The board as the DM's tab sees it, for the checks. */
export interface RelayToken {
  id: string; name: string; x: number; y: number; characterId?: string | null;
  /** 0.8.365 (lane F): who runs it (an 'effect' removal checks the sender's own token). */
  ownerId?: string | null;
  activeConditions?: ReadonlyArray<{ conditionId: string; source: string }> | null;
}

export type RelayAction =
  | { kind: 'designate'; tokenId: string; conditionId: string; source: string }
  | { kind: 'move'; tokenId: string; x: number; y: number; moveType: 'push' | 'pull' | 'slide'; squares: number }
  | { kind: 'temp-hp'; tokenId: string; amount: number; source: string }
  | { kind: 'heal'; tokenId: string; characterId: string | null; amount: number; source: string }
  | { kind: 'add-condition'; tokenId: string; conditionId: string; source: string; duration: RelayDuration; whose: string | null }
  | { kind: 'remove-condition'; tokenId: string; conditionId: string }
  /** 0.8.365 (lane F): an 'effect' prompt with `op: 'remove'` — the sender's own effect taken off (effectRemoveRelay). */
  | { kind: 'remove-effect'; tokenId: string; conditionId: string; source: string }
  | {
    kind: 'add-effect'; tokenId: string; conditionId: string; source: string; duration: EffectRelayDuration; whose: string | null;
    custom: { label: string; note?: string } | null; bonuses: Record<string, number> | null; resist: Record<string, number> | null;
  } & RelayEffectExtras;

export type RelayVerdict = { ok: true; action: RelayAction } | { ok: false; reason: string };

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

/**
 * What the DM's tab writes for a relay prompt — or why it writes nothing. Pure: the caller does the write.
 * `grid` bounds a forced move when the map size is known.
 */
export function relayLanding(
  p: RelayPrompt,
  tokens: ReadonlyArray<RelayToken>,
  grid?: { width: number; height: number } | null,
): RelayVerdict {
  if (!RELAY_KINDS.includes(p.kind as RelayKind)) return { ok: false, reason: `not a relay (${p.kind})` };
  const tok = p.tokenId ? tokens.find(t => t.id === p.tokenId) : undefined;
  if (!tok) return { ok: false, reason: 'the token is no longer on the map' };
  const source = typeof p.source === 'string' ? p.source : '';
  switch (p.kind as RelayKind) {
    case 'designate': {
      if (!p.conditionId || !RELAY_CONDITION_IDS.includes(p.conditionId)) return { ok: false, reason: `unknown designation ${p.conditionId}` };
      if (!str(source, RELAY_LIMITS.name)) return { ok: false, reason: 'no designating creature' };
      return { ok: true, action: { kind: 'designate', tokenId: tok.id, conditionId: p.conditionId, source } };
    }
    case 'forced-move': {
      const { x, y, fromX, fromY, distance } = p;
      const moveType = p.moveType;
      if (!isInt(x) || !isInt(y) || !isInt(fromX) || !isInt(fromY) || !isInt(distance)) return { ok: false, reason: 'squares are not whole numbers' };
      if (moveType !== 'push' && moveType !== 'pull' && moveType !== 'slide') return { ok: false, reason: `unknown forced movement ${moveType}` };
      if (distance < 1 || distance > RELAY_LIMITS.maxDistance) return { ok: false, reason: `distance ${distance} out of range` };
      if (tok.x !== fromX || tok.y !== fromY) return { ok: false, reason: `${tok.name} has moved since the ${moveType} was aimed` };
      if (x < 0 || y < 0 || (grid && (x >= grid.width || y >= grid.height))) return { ok: false, reason: 'the square is off the map' };
      const squares = Math.max(Math.abs(x - tok.x), Math.abs(y - tok.y));
      if (squares === 0) return { ok: false, reason: 'the square is where it already stands' };
      if (squares > distance) return { ok: false, reason: `${squares} squares is more than the ${moveType} ${distance}` };
      return { ok: true, action: { kind: 'move', tokenId: tok.id, x, y, moveType, squares } };
    }
    case 'temp-hp': {
      if (tok.characterId) return { ok: false, reason: `${tok.name} is a character — its temporary hit points go to its own player` };
      const amount = p.amount;
      if (!isInt(amount) || amount < 1 || amount > RELAY_LIMITS.maxTempHp) return { ok: false, reason: `temporary hit points ${amount} out of range` };
      return { ok: true, action: { kind: 'temp-hp', tokenId: tok.id, amount, source: (p.label ?? '').split(':')[0] || p.fromName } };
    }
    case 'heal': {
      // A character's hit points land on its live doc — the caller writes that in one transaction with the claim, so a
      // DM tab the rules refuse leaves the prompt for one they allow.
      const amount = p.amount;
      if (!isInt(amount) || amount < 1 || amount > RELAY_LIMITS.maxHeal) return { ok: false, reason: `hit points ${amount} out of range` };
      return { ok: true, action: { kind: 'heal', tokenId: tok.id, characterId: tok.characterId ?? null, amount, source: (p.label ?? '').split(':')[0] || p.fromName } };
    }
    case 'condition': {
      if (!p.conditionId || !RELAY_CONDITION_IDS.includes(p.conditionId)) return { ok: false, reason: `unknown condition ${p.conditionId}` };
      if (!str(source, RELAY_LIMITS.name)) return { ok: false, reason: 'no source' };
      if (p.op === 'remove') {
        // Only a condition this source put there — a player cannot take the DM's (or another hero's) off.
        const has = (tok.activeConditions ?? []).some(c => c.conditionId === p.conditionId && c.source === source);
        if (!has) return { ok: false, reason: `${tok.name} has no ${p.conditionId} from ${source}` };
        return { ok: true, action: { kind: 'remove-condition', tokenId: tok.id, conditionId: p.conditionId } };
      }
      if (p.op !== 'add') return { ok: false, reason: `unknown op ${p.op}` };
      const duration = RELAY_DURATIONS.includes(p.duration as RelayDuration) ? p.duration as RelayDuration : null;
      if (!duration) return { ok: false, reason: `unknown duration ${p.duration}` };
      const whose = typeof p.whose === 'string' && p.whose ? p.whose : null;
      return { ok: true, action: { kind: 'add-condition', tokenId: tok.id, conditionId: p.conditionId, source, duration, whose } };
    }
    case 'effect': {
      const id = typeof p.conditionId === 'string' ? p.conditionId : '';
      const named = RELAY_CONDITION_IDS.includes(id);
      if (!named && !CUSTOM_ID_RE.test(id)) return { ok: false, reason: `unknown effect ${id}` };
      if (!str(source, RELAY_LIMITS.name)) return { ok: false, reason: 'no source' };
      // 0.8.365 (lane F): the sender takes off an effect its own hero laid — and nothing else.
      if (p.op === 'remove') {
        const mine = typeof p.whose === 'string' ? tokens.find(t => t.id === p.whose) : undefined;
        if (!mine || !mine.ownerId || mine.ownerId !== p.fromUid || mine.name !== source) return { ok: false, reason: `${source} is not the sender's own creature` };
        const has = (tok.activeConditions ?? []).some(c => c.conditionId === id && c.source === source);
        if (!has) return { ok: false, reason: `${tok.name} has no ${id} from ${source}` };
        return { ok: true, action: { kind: 'remove-effect', tokenId: tok.id, conditionId: id, source } };
      }
      if (p.op != null) return { ok: false, reason: `unknown op ${p.op}` };
      const duration = EFFECT_DURATIONS.includes(p.duration as EffectRelayDuration) ? p.duration as EffectRelayDuration : null;
      if (!duration) return { ok: false, reason: `unknown duration ${p.duration}` };
      const label = typeof p.customLabel === 'string' && p.customLabel ? clip(p.customLabel, RELAY_LIMITS.name) : null;
      if (!named && !label) return { ok: false, reason: 'a custom effect with no name' };
      const note = typeof p.note === 'string' && p.note ? clip(p.note, RELAY_LIMITS.note) : null;
      const whose = typeof p.whose === 'string' && p.whose ? p.whose : null;
      if (duration === 'untilEndOfThisTurn' && !whose) return { ok: false, reason: 'a this-turn effect with no turn' };
      return {
        ok: true,
        action: {
          kind: 'add-effect', tokenId: tok.id, conditionId: id, source, duration, whose,
          custom: label ? { label, ...(note ? { note } : {}) } : null,
          bonuses: boundedNumbers(p.bonuses as Record<string, number> | null, EFFECT_BONUS_KEYS, -RELAY_LIMITS.maxBonus, RELAY_LIMITS.maxBonus),
          resist: boundedNumbers(p.resist as Record<string, number> | null, EFFECT_RESIST_KEYS, -RELAY_LIMITS.maxResist, RELAY_LIMITS.maxResist),
          ...boundedEffectExtras(p),
        },
      };
    }
  }
  return { ok: false, reason: 'unreachable' };
}

/** The keys on a body that the rules would refuse for its kind (empty = acceptable shape). */
export function relayKeysRefused(body: Record<string, unknown>): string[] {
  const allowed = RELAY_KEYS[body.kind as RelayKind];
  if (!allowed) return Object.keys(body);
  return Object.keys(body).filter(k => !allowed.includes(k));
}
