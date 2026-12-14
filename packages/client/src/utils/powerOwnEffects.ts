/**
 * 0.8.369 (o7TiR8HM — a user's warden daily form at a campaign table: its "+1 bonus to AC" for as long as the form
 * lasts, larger with Mark of Warding, never reached their token). Earlier: UtnQLLbf (0.8.362), the same feat's +1 in a
 * delve — that fix taught the ENGINE (engine/effects.ts, the `defenseBonus` case) and nothing at the table read it.
 *
 * Why the by-hand table laid nothing:
 *  - a card with no attack roll (every Personal utility, form and stance) never reached the table's line reader — the
 *    user's own side of a card's lines was laid only from an attack's result (VttPage attachLineEffects / landOwnLines);
 *  - and the line reader (utils/riderEffect) reads a sentence only when it carries a clock word ("until …", "save
 *    ends"): "While you are in this form, you gain a +1 bonus to AC" has none — its clock is the form's;
 *  - and no table code read the feat's standing flag.
 *
 * This reads the card the way the engine does: the card is compiled by the engine's own compiler (shared
 * `compilePcPower`) and the effects it lays on the user or the user's allies — defence, attack, damage, saving throw and
 * speed numbers, resistances, regeneration, and a form's or stance's own numbers — are turned into the table's line
 * effects (utils/riderEffect `LineEffect`), with the clock the compiled effect carries ('stance' = the form's or the
 * stance's clock). A defence bonus one of the user's powers grants is raised by the user's standing flag exactly where the
 * engine raises it (`powerDefenseBonusUp:N`, read by the same `flagNumber` from the same feature compiler). Nothing here
 * names a power, a feat or an id: a line the grammar does not compile is not laid (it is the card's `notAutomated`).
 *
 * An effect that holds only sometimes (against one creature, a per-creature count, a one-use bonus, a granted swing's
 * bonus) is not counted here — it is the engine's to judge — and is left to the card's text. One that holds while a state
 * or until an event the card names ("while you are bloodied", "until you move") is not counted either: it is laid as a
 * note that names its numbers for the player to count by hand (`byHand`).
 */
import { compilePcPower, type PcPowerInput } from '@heroic4e/shared/combat/compilePcPower.js';
import { flagNumber, POWER_DEFENSE_BONUS_UP } from '@heroic4e/shared/combat/defenseBoostFlags1129.js';
import type { AbilityKey, PowerDef } from '@heroic4e/shared/combat/types.js';
import type { LineDuration, LineEffect, LineKind, RiderRecipients } from './riderEffect.js';
import { customEffectId } from './tableRelay.js';

/** The printed card, as the table holds it (VttPower + its compendium fields). */
export interface OwnCard {
  id: string;
  name: string;
  usage?: string | null;
  usageRaw?: string | null;
  actionType?: string | null;
  attackType?: string | null;
  /** "Close burst 5", "Personal" — the compendium's range line. */
  rangeLine?: string | null;
  keywords?: string[] | null;
  className?: string | null;
  level?: number | null;
  target?: string | null;
  attackLine?: string | null;
  hitLine?: string | null;
  missLine?: string | null;
  effectLine?: string | null;
}

const LONG: Record<AbilityKey, string> = { str: 'Strength', con: 'Constitution', dex: 'Dexterity', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };

/** Scores keyed str/con/… from the table's "Strength" / "Str" / "str" keys (10 when unknown). */
export function abilityKeysOf(abilities: Record<string, number> | null | undefined): Record<AbilityKey, number> {
  const out = {} as Record<AbilityKey, number>;
  for (const k of Object.keys(LONG) as AbilityKey[]) {
    const long = LONG[k];
    const v = abilities?.[long] ?? abilities?.[long.slice(0, 3)] ?? abilities?.[k];
    out[k] = typeof v === 'number' ? v : 10;
  }
  return out;
}

/** The card compiled by the engine's compiler, or null when it cannot be (the table then lays nothing from it). */
export function compileOwnCard(card: OwnCard, ctx: {
  level: number; abilities: Record<string, number> | null | undefined;
  /** 0.8.371: the item a carried item's power belongs to — its own sentences (a weapon's "two stances") are read then. */
  ownItem?: string | null;
}): PowerDef | null {
  const input: PcPowerInput = {
    id: card.id, name: card.name, usage: card.usageRaw ?? card.usage ?? null, usageRaw: card.usageRaw ?? null,
    actionType: card.actionType ?? null, attackType: card.attackType ?? null, rangeLine: card.rangeLine ?? null,
    keywords: card.keywords ?? [], className: card.className ?? null, level: card.level ?? null,
    target: card.target ?? null, attackLine: card.attackLine ?? null, hitLine: card.hitLine ?? null,
    missLine: card.missLine ?? null, effectLine: card.effectLine ?? null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
  };
  try {
    return compilePcPower(input, { level: Math.max(1, ctx.level || 1), abilities: abilityKeysOf(ctx.abilities), ...(ctx.ownItem ? { ownItem: ctx.ownItem } : {}) }).def;
  } catch { return null; }
}

/** The engine's Mark of Warding rule (engine/effects.ts, `defenseBonus`): a BONUS (never a penalty) to a defence that one
 *  of the owner's powers grants is `powerDefenseBonusUp:N` higher. Same flag, same reader. */
export function powerDefenseBonusBoost(value: number, ownerFlags: readonly string[] | null | undefined): number {
  return value > 0 ? flagNumber(ownerFlags ?? [], POWER_DEFENSE_BONUS_UP) : 0;
}

/** A table line effect read from the compiled card, with how far its allies reach and who raised a defence. */
export interface OwnLineEffect extends LineEffect {
  /** "each ally within 5 squares of you" (compiled `eachAllyWithin5`), a close burst's size: the allies within N squares. */
  reach?: number;
  /** "one ally", the target of an ally card: the ally the user picked (selected on the map), never a guess. */
  pick?: boolean;
  /** "you or one ally": the picked ally, else the user. */
  orSelf?: boolean;
  /** The standing flag's +N folded into a defence bonus (said on the note). */
  boosted?: number;
  /** Numbers that hold only while something the card names lasts ("while you are bloodied", "until you move", "while
   *  you are in the zone") — the table cannot tell when that ends, so they are NOT counted: the entry is a note
   *  (`counted: false`) that names them for the player to count by hand. Keys: a bonus key, `resist <type>`,
   *  `regeneration`. */
  byHand?: Record<string, number>;
  /** 0.8.370: the entry rides the clock of the stance (or rage, aspect, form) the same card enters — it ends when its
   *  holder assumes another of that shape (`stanceShapeOf`, `stanceEntriesToEnd`). */
  stance?: StanceShape;
}

/**
 * 0.8.370: the shape a card enters — a stance, a rage, an aspect or a form. A creature holds one of each shape at a time:
 * assuming a new stance ends the stance it was in (the Stance keyword's rule). The engine keeps the same rule per shape
 * (shared engine/effects.ts `case 'stance'`, S6: a stance ends the other stances, a rage the other rages).
 */
export type StanceShape = 'stance' | 'rage' | 'aspect' | 'form';

/** The shape the compiled card enters (its `stance` effect, on any line), else 'stance' when the card has the Stance
 *  keyword and the compiler could not read it; null for any other card. */
export function stanceShapeOf(def: PowerDef | null, keywords?: readonly string[] | null): StanceShape | null {
  if (def) {
    for (const line of ['effect', 'hit', 'miss'] as const) {
      const list = ((def as unknown as Record<string, unknown>)[line] ?? []) as Rec[];
      const st = list.find(e => e.kind === 'stance');
      if (st) return st.form === 'form' || st.form === 'rage' || st.form === 'aspect' ? st.form : 'stance';
    }
  }
  return (keywords ?? []).some(k => /^\s*stance\s*$/i.test(k)) ? 'stance' : null;
}

/** An entry a token carries, as far as the stance rule reads it. */
export interface StanceEntryLike { conditionId: string; label?: string; source?: string; stanceShape?: string }

/** 0.8.370: the entries on a creature that end when it assumes a new `shape` from the card `label`: those laid by an
 *  earlier card of the same shape (`stanceShape` on the entry). The same card used again replaces its own entries by id
 *  (useTokenEffects addCondition) and is left to that; entries of another shape, and ordinary effects, are kept.
 *  0.8.371: `holder` — only the creature's OWN stance entries (laid by it: `source` is its name); a stance entry another
 *  creature laid on it rides that creature's stance. `slots` — how many stances it may hold at once (`stanceSlotsOn`): the
 *  new card takes one, the newest others are kept, and the oldest cards' entries end (order = the token's own list). */
export function stanceEntriesToEnd<C extends StanceEntryLike>(conds: readonly C[] | null | undefined, shape: StanceShape, label: string,
  opts: { holder?: string | null; slots?: number } = {}): C[] {
  const old = (conds ?? []).filter(c => c.stanceShape === shape && (c.label ?? '') !== label
    && (!opts.holder || !c.source || c.source === opts.holder));
  const keep = Math.max(0, (opts.slots ?? 1) - 1);
  if (!keep) return old;
  const cards = [...new Set(old.map(c => c.label ?? ''))];
  const ending = new Set(cards.slice(0, Math.max(0, cards.length - keep)));
  return old.filter(c => ending.has(c.label ?? ''));
}

/** 0.8.371: the entry an item's "two stances at once" daily lays on its user (the compiled `stanceSlots` effect — the
 *  compendium's only such rows are one weapon's daily power), or null for any other card. The count rides the entry's id
 *  (`custom:stance-slots-<n>-…`, read by `stanceSlotsOn`): nothing new is stored on the token. The table does not track
 *  what the hero wields, so the note asks the player to take it off when the weapon is put away. */
export function stanceSlotsGrant(def: PowerDef | null): { conditionId: string; label: string; note: string; slots: number } | null {
  if (!def) return null;
  for (const line of ['effect', 'hit', 'miss'] as const) {
    const list = ((def as unknown as Record<string, unknown>)[line] ?? []) as Array<{ kind?: string; slots?: number; item?: string }>;
    const g = list.find(e => e.kind === 'stanceSlots');
    if (!g) continue;
    const slots = Math.max(2, Math.min(9, Math.trunc(g.slots ?? 2)));
    const item = (g.item ?? '').trim() || 'the weapon';
    const n = slots === 2 ? 'two' : slots === 3 ? 'three' : String(slots);
    return {
      conditionId: customEffectId(`stance slots ${slots} ${item}`), label: `${item}: ${n} stances at once`, slots,
      note: `Until the end of the encounter you can hold ${n} stances at once; a new one ends the oldest. Remove this when you put ${item} away.`,
    };
  }
  return null;
}

/** 0.8.371: how many stances a creature may hold at once — the largest `stanceSlotsGrant` entry on it, else 1. */
export function stanceSlotsOn(conds: readonly StanceEntryLike[] | null | undefined): number {
  let n = 1;
  for (const c of conds ?? []) {
    const m = /^custom:stance-slots-(\d)-/.exec(c.conditionId);
    if (m) n = Math.max(n, Number(m[1]));
  }
  return n;
}

export interface OwnAura { radius: number; label: string; duration: LineDuration; until?: string }

export interface OwnReading {
  effects: OwnLineEffect[];
  /** Auras the card gives its user (a stance's "aura 1 …"): the table places them as an area that follows the token. */
  auras: OwnAura[];
}

type Rec = { kind: string; who?: unknown; duration?: unknown; value?: number; which?: unknown; against?: unknown; oneUse?: boolean;
  type?: string; ability?: AbilityKey; abilityFactor?: number; amount?: number; whileBloodied?: boolean; whileNotBloodied?: boolean;
  modifier?: { applies?: string; value?: number; defenses?: string[]; against?: unknown; vsCreature?: unknown; per?: unknown; dice?: unknown; predicate?: { kind?: string } };
  modifiers?: Array<{ applies?: string; value?: number; defenses?: string[]; against?: unknown; vsCreature?: unknown; per?: unknown; dice?: unknown; predicate?: { kind?: string } }>;
  form?: string; radius?: number; label?: string; cumulative?: boolean; swingBonus?: boolean };

const DEF_KEY: Record<string, string> = { ac: 'ac', fort: 'fortitude', ref: 'reflex', will: 'will' };
const mod = (score: number): number => Math.floor((score - 10) / 2);

/** Who a compiled `who` lands on, from the user's side; null = not the user's side (a target, an enemy). */
type Recipients = { who: RiderRecipients; reach?: number; pick?: boolean; orSelf?: boolean };
function recipients(who: unknown, def: PowerDef): Recipients | null {
  const w = typeof who === 'string' ? who : who == null ? 'target' : '';
  if (w === 'self') return { who: 'self' };
  if (w === 'target') {
    const f = def.targets?.filter;
    if (f === 'self') return { who: 'self' };
    if (f === 'ally') return { who: 'allies', pick: true };
    if (f === 'allyOrSelf') return { who: 'allies', pick: true, orSelf: true };
    return null;
  }
  if (w === 'ally' || w === 'triggeringAlly' || (w === 'eachTarget' && def.targets?.filter === 'ally')) return { who: 'allies', pick: true };
  if (w === 'eachAdjacentAlly') return { who: 'allies', reach: 1 };
  if (w === 'eachAllyInArea') {
    const a = def.area as { kind?: string; size?: number } | undefined;
    return { who: 'allies', ...(a?.kind === 'closeBurst' && typeof a.size === 'number' ? { reach: a.size } : {}) };
  }
  const within = /^(each|one)(?:Bloodied)?(Ally|AllyOrSelf)Within(\d+)$/.exec(w);
  if (within) {
    const n = parseInt(within[3], 10);
    if (within[1] === 'each') return { who: within[2] === 'AllyOrSelf' ? 'selfAndAllies' : 'allies', reach: n };
    return { who: 'allies', pick: true, ...(within[2] === 'AllyOrSelf' ? { orSelf: true } : {}) };
  }
  return null;
}

/** `event`: the compiled clock is an event or a state ("until you move", "while you are bloodied"): not counted. */
interface Clock { duration: LineDuration; until?: string; whoseTarget?: boolean; event?: boolean; stance?: StanceShape }

/** The table clock of a compiled duration; `stance` = the clock of the form or stance the same card enters. */
function clockOf(d: unknown, stance: Clock | null): Clock | null {
  if (d === 'stance') return stance ?? { duration: 'encounter', until: 'until the stance ends' };
  if (d === 'eont') return { duration: 'untilEndOfNextTurn' };
  if (d === 'sont') return { duration: 'untilStartOfNextTurn' };
  if (d === 'eotnt') return { duration: 'untilEndOfNextTurn', whoseTarget: true };
  if (d === 'sotnt') return { duration: 'untilStartOfNextTurn', whoseTarget: true };
  if (d === 'encounter') return { duration: 'encounter' };
  if (d === 'saveEnds') return { duration: 'saveEnds' };
  if (d === 'thisTurn') return { duration: 'untilEndOfYourTurn' };
  // An event or state clock ("until you move", "while you are bloodied", "while you are in the zone"): the table cannot
  // tell when it ends, so its numbers are not counted — a note for the encounter names them (`byHand`). One the user
  // ends ("until you end it", a form dismissed as a minor action) is counted: the user takes it off when they end it.
  if (d && typeof d === 'object') {
    const o = d as { kind?: string; event?: string };
    if (o.kind === 'untilEvent' && o.event === 'ends') return { duration: 'encounter', until: 'until you end it' };
    return { duration: 'encounter', event: true };
  }
  return null;
}

/** A number that holds every time (no filter, no per-creature count, no extra dice, no condition). */
function always(m: { against?: unknown; vsCreature?: unknown; per?: unknown; dice?: unknown; predicate?: { kind?: string } }): boolean {
  return !m.against && !m.vsCreature && !m.per && !m.dice && (!m.predicate || m.predicate.kind === 'always');
}

/**
 * The effects a compiled card lays on its user and the user's allies, as the table's line effects — one per recipient
 * and clock, its numbers merged. `lines`: which of the card's compiled lists to read (an effect-only card: its Effect;
 * an attack's result: what landed). `ownerFlags`: the user's standing flags (the feature compiler's `features`).
 */
export function ownSideEffects(def: PowerDef | null, opts: {
  lines?: ReadonlyArray<'effect' | 'hit' | 'miss'>;
  abilities?: Record<string, number> | null;
  ownerFlags?: readonly string[] | null;
}): OwnReading {
  const out: OwnReading = { effects: [], auras: [] };
  if (!def) return out;
  const scores = abilityKeysOf(opts.abilities);
  const groups = new Map<string, OwnLineEffect>();
  for (const line of opts.lines ?? ['effect']) {
    const list = ((def as unknown as Record<string, unknown>)[line] ?? []) as Rec[];
    // The form or stance this list enters: its clock is the clock of every 'stance' effect beside it.
    const st = list.find(e => e.kind === 'stance');
    const word: StanceShape = st?.form === 'form' ? 'form' : st?.form === 'rage' ? 'rage' : st?.form === 'aspect' ? 'aspect' : 'stance';
    const stanceClock: Clock | null = st
      ? { ...(clockOf(st.duration, null) ?? { duration: 'encounter' as LineDuration }), until: `until the ${word} ends`, stance: word }
      : null;
    const kind: LineKind = line;
    const add = (r: Recipients, clock: Clock, fill: (g: OwnLineEffect) => void): void => {
      const key = `${line}|${r.who}|${r.reach ?? ''}|${r.pick ? 1 : 0}|${r.orSelf ? 1 : 0}|${clock.duration}|${clock.until ?? ''}|${clock.whoseTarget ? 1 : 0}|${clock.event ? 1 : 0}`;
      let g = groups.get(key);
      if (!g) {
        g = {
          line: kind, who: r.who, duration: clock.duration, counted: !clock.event, text: '',
          ...(clock.until ? { until: clock.until } : {}), ...(clock.whoseTarget ? { whoseTarget: true } : {}),
          ...(r.reach != null ? { reach: r.reach } : {}), ...(r.pick ? { pick: true } : {}), ...(r.orSelf ? { orSelf: true } : {}),
          ...(clock.stance ? { stance: clock.stance } : {}),
        };
        groups.set(key, g);
      }
      fill(g);
      // 0.8.369 review: a number on an event or state clock is never counted — it moves to the note (`byHand`).
      if (clock.event) toByHand(g);
    };
    const num = (g: OwnLineEffect, k: string, v: number): void => {
      if (!v) return;
      g.bonuses = { ...(g.bonuses ?? {}), [k]: (g.bonuses?.[k] ?? 0) + v };
    };
    const defense = (r: Recipients, clock: Clock, which: unknown, value: number, byPower: boolean): void => {
      const boost = byPower ? powerDefenseBonusBoost(value, opts.ownerFlags) : 0;
      const keys = which === 'all' ? ['all'] : Array.isArray(which) ? which.map(k => DEF_KEY[String(k)]).filter(Boolean) : [];
      if (!keys.length) return;
      add(r, clock, g => { for (const k of keys) num(g, k, value + boost); if (boost) g.boosted = Math.max(g.boosted ?? 0, boost); });
    };
    const applyModifier = (r: Recipients, clock: Clock, m: NonNullable<Rec['modifier']>, extra = 0): void => {
      if (!always(m)) return;
      const v = (m.value ?? 0) + extra;
      if (!v) return;
      if (m.applies === 'defense') {
        // A defence bonus a modifier carries is the power's too — but the engine raises only its `defenseBonus` effects
        // (effects.ts); a modifier is left as printed, as the engine leaves it.
        defense(r, clock, m.defenses?.length ? m.defenses : 'all', v, false);
      } else if (m.applies === 'attack' || m.applies === 'damage' || m.applies === 'save' || m.applies === 'speed') {
        add(r, clock, g => num(g, m.applies!, v));
      }
    };
    for (const e of list) {
      if (e.kind === 'stance') {
        // The form's or stance's own numbers ride the stance (its modifiers are its holder's).
        for (const m of e.modifiers ?? []) applyModifier({ who: 'self' }, stanceClock ?? { duration: 'encounter', stance: word }, m);
        continue;
      }
      if (e.kind === 'aura') {
        const r = recipients(e.who ?? 'self', def);
        const clock = clockOf(e.duration, stanceClock);
        if (r?.who === 'self' && clock && typeof e.radius === 'number' && e.radius > 0) {
          out.auras.push({ radius: e.radius, label: e.label || def.name, duration: clock.duration, ...(clock.until ? { until: clock.until } : {}) });
        }
        continue;
      }
      if (!['defenseBonus', 'attackBonus', 'resist', 'modifier', 'regeneration'].includes(e.kind)) continue;
      // 0.8.371: a PENALTY the compiler gives the card's "target" on a card whose target is its user names someone else —
      // the attack the card grants (an off-hand basic attack's -2), or an enemy the card names. Laid on the user it was a
      // standing penalty to every roll; it is the card's text for the player (and the engine's), not the user's number.
      const penalty = (e.kind === 'modifier' ? (e.modifier?.value ?? 0) : e.kind === 'resist' ? 0 : (e.value ?? 0)) < 0;
      if (penalty && e.who === 'target' && def.targets?.filter === 'self') continue;
      // The engine's default subject for each of these kinds is the user (engine/effects.ts `e.who ?? 'self'`).
      const r = recipients(e.who ?? 'self', def);
      if (!r) continue;
      const clock = clockOf(e.duration, stanceClock);
      if (!clock) continue;
      if (e.kind === 'defenseBonus') {
        if (e.oneUse || e.against || e.which === 'attacked' || e.cumulative || typeof e.value !== 'number') continue;
        defense(r, clock, e.which, e.value, true);
      } else if (e.kind === 'attackBonus') {
        if (typeof e.value === 'number' && e.value) add(r, clock, g => num(g, 'attack', e.value!));
      } else if (e.kind === 'resist') {
        if (e.against || !e.type) continue;
        const v = (e.value ?? 0) + (e.ability ? Math.floor(mod(scores[e.ability]) * (e.abilityFactor ?? 1)) : 0);
        if (v <= 0) continue;
        const t = e.type === 'all' ? 'all' : e.type.toLowerCase();
        add(r, clock, g => { g.resist = { ...(g.resist ?? {}), [t]: Math.max(g.resist?.[t] ?? 0, v) }; });
      } else if (e.kind === 'modifier' && e.modifier) {
        if (e.oneUse || e.swingBonus) continue;
        applyModifier(r, clock, e.modifier, e.ability ? mod(scores[e.ability]) : 0);
      } else if (e.kind === 'regeneration') {
        if (e.whileBloodied || e.whileNotBloodied) continue;
        const v = (e.amount ?? 0) + (e.ability ? Math.max(0, Math.floor(mod(scores[e.ability]) * (e.abilityFactor ?? 1))) : 0);
        if (v > 0) add(r, clock, g => { g.regeneration = Math.max(g.regeneration ?? 0, v); });
      }
    }
  }
  for (const g of groups.values()) {
    if (!g.bonuses && !g.resist && !g.regeneration && !g.byHand) continue;
    g.text = ownEffectText(g);
    out.effects.push(g);
  }
  return out;
}

/** An event-clock group's numbers, taken out of the counted fields into `byHand`. */
function toByHand(g: OwnLineEffect): void {
  const h: Record<string, number> = { ...(g.byHand ?? {}) };
  for (const [k, v] of Object.entries(g.bonuses ?? {})) h[k] = (h[k] ?? 0) + v;
  for (const [k, v] of Object.entries(g.resist ?? {})) h[`resist ${k}`] = Math.max(h[`resist ${k}`] ?? 0, v);
  if (g.regeneration) h.regeneration = Math.max(h.regeneration ?? 0, g.regeneration);
  delete g.bonuses; delete g.resist; delete g.regeneration;
  if (Object.keys(h).length) g.byHand = h;
}

/** Who an entry lands on, in words. First in the note, so two entries of one card on one creature never share the
 *  condition id the table makes from the label and the note's first words (VttPage landLineOnToken). */
function whoWords(g: OwnLineEffect): string {
  const within = g.reach != null ? ` within ${g.reach} square${g.reach === 1 ? '' : 's'}` : '';
  if (g.who === 'self') return 'You';
  if (g.who === 'selfAndAllies') return `You and your allies${within}`;
  if (g.pick) return g.orSelf ? 'You or one ally' : 'One ally';
  return `Your allies${within}`;
}

const signedWord = (k: string, v: number): string => {
  const name = k === 'all' ? 'defenses' : k === 'ac' ? 'AC' : k;
  return k.startsWith('resist ') ? `${name} ${v}` : k === 'regeneration' ? `regeneration ${v}` : `${v > 0 ? '+' : ''}${v} ${name}`;
};

/** The note's words: on whom, how long (the card's name is the entry's label). The counted numbers are added by the
 *  table's own words (lineEffectWords); numbers on an event clock are named here, not counted. */
function ownEffectText(g: OwnLineEffect): string {
  const who = `${whoWords(g)}${g.line !== 'effect' ? ` (on a ${g.line})` : ''}`;
  if (g.byHand) {
    return `${who}: ${Object.entries(g.byHand).map(([k, v]) => signedWord(k, v)).join(', ')} only while the card says — not counted by the table; count it by hand`;
  }
  const clock = g.until ? g.until
    : g.duration === 'untilEndOfNextTurn' ? 'until the end of your next turn'
      : g.duration === 'untilStartOfNextTurn' ? 'until the start of your next turn'
        : g.duration === 'saveEnds' ? 'save ends'
          : g.duration === 'untilEndOfYourTurn' ? 'until the end of your turn' : 'until the end of the encounter';
  const boost = g.boosted ? `; +${g.boosted} to the defence bonus from your feat or feature` : '';
  return `${who}, ${clock}${boost}`;
}

/** The facts a line reading already lays (on whom, which number): the compiled reading adds only what is not among them. */
function factsOf(list: readonly LineEffect[]): Set<string> {
  const out = new Set<string>();
  for (const e of list) {
    const whos = e.who === 'selfAndAllies' ? ['self', 'allies'] : [e.who];
    for (const w of whos) {
      for (const k of Object.keys(e.bonuses ?? {})) out.add(`${w}|b|${k}`);
      for (const k of Object.keys(e.resist ?? {})) out.add(`${w}|r|${k}`);
      if (e.regeneration) out.add(`${w}|regen`);
    }
  }
  return out;
}

/** The compiled own-side effects less the numbers the table's line reader already laid for the same recipients. */
export function notYetRead(compiled: readonly OwnLineEffect[], read: readonly LineEffect[]): OwnLineEffect[] {
  const seen = factsOf(read);
  const out: OwnLineEffect[] = [];
  for (const e of compiled) {
    const whos = e.who === 'selfAndAllies' ? ['self', 'allies'] : [e.who];
    const has = (tag: string): boolean => whos.some(w => seen.has(`${w}|${tag}`));
    const bonuses = Object.fromEntries(Object.entries(e.bonuses ?? {}).filter(([k]) => !has(`b|${k}`)));
    const resist = Object.fromEntries(Object.entries(e.resist ?? {}).filter(([k]) => !has(`r|${k}`)));
    const regeneration = e.regeneration && !has('regen') ? e.regeneration : undefined;
    // A note of numbers left to count by hand: kept unless the line reader already laid every one of them.
    if (e.byHand) {
      const tag = (k: string) => k === 'regeneration' ? 'regen' : k.startsWith('resist ') ? `r|${k.slice(7)}` : `b|${k}`;
      if (Object.keys(e.byHand).some(k => !has(tag(k)))) out.push({ ...e });
      continue;
    }
    if (!Object.keys(bonuses).length && !Object.keys(resist).length && !regeneration) continue;
    const next: OwnLineEffect = { ...e };
    if (Object.keys(bonuses).length) next.bonuses = bonuses; else delete next.bonuses;
    if (Object.keys(resist).length) next.resist = resist; else delete next.resist;
    if (regeneration) next.regeneration = regeneration; else delete next.regeneration;
    out.push(next);
  }
  return out;
}

const DEFENSE_KEYS = new Set(['all', 'ac', 'fortitude', 'reflex', 'will']);
/** A line reading's own-side defence bonus raised by the user's standing flag (the same rule the engine applies to the
 *  bonus a power of the user grants). Penalties and other numbers are left alone. */
export function boostLineDefenses<E extends LineEffect>(e: E, ownerFlags: readonly string[] | null | undefined): E & { boosted?: number } {
  if (e.who === 'target' || !e.bonuses) return e;
  let boosted = 0;
  const bonuses: Record<string, number> = {};
  for (const [k, v] of Object.entries(e.bonuses)) {
    const b = DEFENSE_KEYS.has(k) ? powerDefenseBonusBoost(v, ownerFlags) : 0;
    bonuses[k] = v + b;
    boosted = Math.max(boosted, b);
  }
  return boosted ? { ...e, bonuses, boosted } : e;
}
