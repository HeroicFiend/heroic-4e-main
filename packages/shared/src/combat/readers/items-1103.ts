/**
 * 0.8.349 (lane D-ITEMS) — item-line readers kept in their own module so the compile paths only call them.
 *
 * (1) ITEM AUGMENTS. A psionic item's power prints its augment tiers INSIDE the block, after the base use, as deltas on
 *     the base line rather than as the class cards' "<Field> (Augment N)" keys (51 base items, 55 tier lines):
 *
 *       "Minor Action. You gain resist 5 to all damage until the start of your next turn.Augment 1: Increase the
 *        resistance by 5."                                                   (Psyweave Cloak)
 *       "… Effect: Until the start of your next turn, you gain a +2 bonus to the defense that the triggering enemy hit.
 *        Augment 1: The bonus increases to +5."                              (Defensive Armor)
 *       "… Effect: Each creature adjacent to you takes 1d6 psychic damage and is pushed 1 square. Augment 2: The psychic
 *        damage increases to 2d6. Augment 4: The psychic damage increases to 3d6."   (Feedback Armor)
 *
 *     `splitItemAugments` takes the tiers off the block (the base use no longer reads "Augment 1: …" as a rule of its
 *     own — Gleaming Armor's "Augment 1: You regain the use of this power" had compiled into EVERY use), and
 *     `itemAugmentLine` turns one tier into the line it makes: the base line with the delta applied (a resistance, a
 *     bonus, a burst size, a damage expression, a temporary-hit-point count, a shift distance, "X instead of Y"), the
 *     base line plus a sentence the tier ADDS ("The enemy is also dazed …", "You gain a +4 bonus to Will …"), or the
 *     tier's own sentence when it restates the base effect with another clock or reach ("The triggering enemy takes a
 *     –2 penalty to attack rolls (save ends)"). "As above, and/but/except …" is handed to the class cards' own tier
 *     grammar (compilePcPower's `compileAugmentTier`). The result goes in as `PcPowerInput.augmentLines` — the same
 *     machinery as a psion's Mind Thrust — so a tier the grammar cannot read is the card's note (fail loud), never a
 *     silently weaker or stronger use.
 *
 *     "You regain the use of this power[ but cannot augment it again during this encounter]" is the base use plus
 *     `regainPower which 'this'` (`noAugmentAgain` = the regained use is offered without its tiers this encounter).
 */

import { parseEffectText } from '../effectText.js';
import type { Effect, Modifier, PowerDef, TriggerDef } from '../types.js';
import type { CompiledFeature, SheetLine } from '../compileFeature.js';
import type { PcPowerInput } from '../compilePcPower.js';
import { tierBurstSize } from './items-1105.js';
import { afterChar, atStart, cloneWithFlags, either, guarded, notBehind, SPLIT_AFTER_DOT_BANG_QUERY_CAP } from '../../rules/lookbehindFree.js';

export interface ItemAugmentTier { cost: number; keyword?: string; text: string }

/** "Augment 1:", "Augment 2 (Psychic):", "\tAugment 1:" — the tier heads, wherever the block prints them.
 *  (0.8.351, O-OPS-B: the `(?:^|(?<=[.\s]))` lookbehind is a test now — Safari 16.0–16.3 parses none.) */
const TIER_HEAD = guarded(/\s*Augment\s+(\d+)(?:\s*\(([^)]*)\))?\s*:\s*/g, either(atStart, afterChar(/[.\s]/)));
/** `(?<![\d+\]])` — not inside a dice or weapon term. */
const NOT_AFTER_TERM = notBehind(/[\d+\]]$/i, 1);
/** `(?<!\b(?:total|superior)\s)` — not a qualified condition word. */
const NOT_AFTER_TOTAL_SUPERIOR = notBehind(/\b(?:total|superior)\s$/i, 10);

/** The base line and the tiers it carries. A line with no tier head comes back whole with no tiers. */
export function splitItemAugments(line: string | null | undefined): { base: string | null; tiers: ItemAugmentTier[] } {
  const s = String(line ?? '');
  const heads = [...s.matchAll(TIER_HEAD)];
  if (heads.length === 0) return { base: line ?? null, tiers: [] };
  const base = s.slice(0, heads[0].index).replace(/\s+/g, ' ').trim();
  const tiers: ItemAugmentTier[] = heads.map((h, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].index : s.length;
    const text = s.slice(h.index! + h[0].length, end).replace(/^\s*Effect:\s*/i, '').replace(/\s+/g, ' ').trim();
    return { cost: Number(h[1]), ...(h[2]?.trim() ? { keyword: h[2].trim() } : {}), text };
  });
  return { base: base || null, tiers };
}

const SENTENCES = (s: string): string[] => s.split(SPLIT_AFTER_DOT_BANG_QUERY_CAP).map(x => x.trim()).filter(Boolean);
const end = (s: string): string => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/** Replace the ONE match of `re` in `text`; null when it matches none or more than one (the delta is ambiguous). */
function replaceOnce(text: string, re: RegExp, by: (m: RegExpExecArray) => string): string | null {
  const g = cloneWithFlags(re, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  const all = [...text.matchAll(g)];
  if (all.length !== 1) return null;
  const m = all[0] as unknown as RegExpExecArray;
  return text.slice(0, m.index) + by(m) + text.slice(m.index + m[0].length);
}

const CONDITION_WORDS = ['dazed', 'stunned', 'dominated', 'immobilized', 'restrained', 'slowed', 'weakened', 'blinded', 'deafened', 'prone', 'unconscious', 'helpless', 'marked'];
const kindsOf = (text: string): Set<string> => new Set(parseEffectText(text, { who: 'effect', keywords: [] }).effects.map((e: Effect) => e.kind));

/**
 * One delta sentence applied to the working base line. Returns the rewritten line, or null when the sentence is not a
 * delta of a shape read here (the caller then treats it as a sentence of its own).
 */
function applyDelta(work: string, sentence: string): string | null {
  const s = sentence.replace(/[.\s]+$/, '').trim();
  let m: RegExpExecArray | null;
  // "Increase the resistance by 5." — the base's one resistance number.
  if ((m = /^Increase the resistance by (\d+)$/i.exec(s)))
    return replaceOnce(work, /\bresist(?:ance)?\s+(\d+)\b/i, x => x[0].replace(x[1], String(Number(x[1]) + Number(m![1]))));
  // "The bonus increases to +5." / "… to 5" (Guardian's Armor once its enhancement is folded) — the base's one +N bonus.
  if ((m = /^The bonus increases to \+?(\d+)$/i.exec(s)))
    return replaceOnce(work, /\+(\d+)(\s+(?:[a-z]+\s+)?bonus)\b/i, x => `+${m![1]}${x[2]}`);
  // "You instead gain the bonus to all defenses." — the base's one "bonus to <defense>".
  if ((m = /^You instead gain the bonus to (all defenses|AC|Fortitude|Reflex|Will)$/i.exec(s)))
    return replaceOnce(work, /\bbonus to (?:all defenses|AC|Fortitude|Reflex|Will)\b/i, () => `bonus to ${m![1]}`);
  // "The size of the burst increases to 2." — the base's one burst.
  if ((m = /^The size of the (burst|blast) increases to (\d+)$/i.exec(s)))
    return replaceOnce(work, new RegExp(String.raw`\b${m[1]}\s+(\d+)\b`, 'i'), x => x[0].replace(x[1], m![2]));
  // "The psychic damage increases to 2d6." / "The damage equals 1d10." / "The extra damage equals 2[W]." /
  // "The psychic damage equals 1d10 + 2." — the base's one damage expression of that kind.
  if ((m = /^The ((?:extra\s+)?(?:[a-z]+\s+)?)damage (?:increases to|equals) ((?:\d+d\d+|\d+\[W\]|\d+)(?:\s*\+\s*\d+)?)$/i.exec(s))) {
    const kind = m[1].trim();
    const typed = kind && !/^extra$/i.test(kind) ? kind.replace(/^extra\s+/i, '') : '';
    const extra = /\bextra\b/i.test(kind);
    const re = guarded(new RegExp(String.raw`\b((?:\d+d\d+|\d+\[W\]|\d+)(?:\s*\+\s*\d+)?)\s+(${extra ? 'extra\\s+' : '(?:extra\\s+)?'}${typed ? `${typed}\\s+` : '(?:[a-z]+\\s+)?'}damage)\b`, 'i'), NOT_AFTER_TERM);
    return replaceOnce(work, re, x => `${m![2]} ${x[2]}`);
  }
  // "The number of temporary hit points equals 3." / "You gain double the number of temporary hit points."
  if ((m = /^The number of temporary hit points equals (\d+)$/i.exec(s)))
    return replaceOnce(work, /\b(\d+) temporary hit points\b/i, () => `${m![1]} temporary hit points`);
  if (/^You gain (?:double|twice) the number of temporary hit points$/i.test(s))
    return replaceOnce(work, /\b(\d+) temporary hit points\b/i, x => `${Number(x[1]) * 2} temporary hit points`);
  // "The number of squares you shift equals half your speed."
  if ((m = /^The number of squares you shift equals (half your speed|your speed|\d+)$/i.exec(s))) {
    const to = /^\d+$/.test(m[1]) ? `${m[1]} squares` : `a number of squares equal to ${m[1]}`;
    return replaceOnce(work, /\bshift (?:up to )?(\d+) squares?\b/i, () => `shift ${to}`);
  }
  // "You gain a +2 power bonus to the saving throw." / "You gain a bonus to the saving throw equal to 1." — the save
  // the base makes, with the bonus.
  if ((m = /^You gain a (?:\+(\d+) )?(?:(power|item|untyped) )?bonus to the saving throw(?: equal to (\d+))?$/i.exec(s))) {
    const n = m[1] ?? m[3];
    if (!n) return null;
    return replaceOnce(work, /\b(make|makes) a saving throw\b/i, x => `${x[1]} a saving throw with a +${n}${m![2] && m![2].toLowerCase() !== 'untyped' ? ` ${m![2].toLowerCase()}` : ''} bonus`);
  }
  // "You have total concealment instead of concealment." / "The enemy is stunned until …, instead of dazed."
  if ((m = /^(.*?),?\s+instead of\s+([a-z ]+)$/i.exec(s))) {
    const was = m[2].trim().toLowerCase();
    const head = m[1];
    const phrase = new RegExp(String.raw`\b((?:[a-z]+\s+)?${was})\b`, 'i').exec(head)?.[1]
      ?? CONDITION_WORDS.find(w => w !== was && new RegExp(String.raw`\b${w}\b`, 'i').test(head));
    if (!phrase || phrase.toLowerCase() === was) return null;
    return replaceOnce(work, guarded(new RegExp(String.raw`\b${was}\b`, 'i'), NOT_AFTER_TOTAL_SUPERIOR), () => phrase.toLowerCase());
  }
  return null;
}

const REGAIN = /^You regain the use of this power(\s+but (?:you )?cannot augment it again (?:during|for) (?:this|the) encounter)?$/i;

export interface ItemAugmentLine {
  /** The tier's fields for `PcPowerInput.augmentLines` ("Effect", "Keyword"). */
  fields: Record<string, string>;
  /** "You regain the use of this power": the use comes back (`regainPower 'this'`), the tier's line is the base's. */
  regain?: { noAugmentAgain: boolean };
}

/**
 * The line one tier makes of the base line (`base` = the base use's Effect line, after the item's enhancement is folded
 * in). Null only when the base prints no line to change.
 */
export function itemAugmentLine(base: string | null, tier: ItemAugmentTier): ItemAugmentLine | null {
  const fields: Record<string, string> = {};
  if (tier.keyword) fields.Keyword = tier.keyword;
  const t = tier.text.trim();
  // The class cards' own spelling — their tier grammar reads it against the base line.
  if (/^As (?:above|unaugmented)\b/i.test(t)) { fields.Effect = t; return { fields }; }
  const regain = REGAIN.exec(t.replace(/[.\s]+$/, ''));
  if (regain) {
    if (base) fields.Effect = base;
    return { fields, regain: { noAugmentAgain: !!regain[1] } };
  }
  if (!base) { fields.Effect = t; return { fields }; }
  let work = base;
  const added: string[] = [];
  for (const sentence of SENTENCES(t)) {
    const next = applyDelta(work, sentence);
    if (next != null) { work = next; continue; }
    added.push(end(sentence));
  }
  if (added.length === 0) { fields.Effect = work; return { fields }; }
  // A sentence of its own: ADDED to the base use ("also", or nothing the base does), or the base effect RESTATED with
  // another clock, reach or degree (its effects are of the kinds the base line's are) — then it replaces the base line.
  const addedText = added.join(' ');
  const restates = added.length === 1 && work === base && !/\balso\b/i.test(addedText) && (() => {
    const b = kindsOf(base), a = kindsOf(addedText);
    return a.size > 0 && [...a].every(k => b.has(k));
  })();
  fields.Effect = restates ? addedText : `${end(work)} ${addedText}`;
  return { fields };
}

/** One tier as `liftItemAugments` took it off the block: its printed text and, for "regain the use", the regain. */
export interface LiftedItemTier { printed: string; regain?: { noAugmentAgain: boolean } }

/**
 * Take the tiers off an item power's input before it compiles: the base line loses them, `augmentLines` carries them.
 * Returns each tier's printed text (and its regain) by cost, for `wireItemAugments`. A block with no tier head is left
 * alone.
 */
export function liftItemAugments(input: PcPowerInput): Map<number, LiftedItemTier> {
  const out = new Map<number, LiftedItemTier>();
  for (const key of ['effectLine', 'hitLine', 'missLine'] as const) {
    const { base, tiers } = splitItemAugments(input[key]);
    if (tiers.length === 0) continue;
    input[key] = base;
    const lines: NonNullable<PcPowerInput['augmentLines']> = [];
    for (const tier of tiers) {
      const made = itemAugmentLine(base, tier);
      if (!made) continue;
      // The tier's line belongs to the line it was printed on (an attack item's Hit line, otherwise the Effect).
      const fields: Record<string, string> = {};
      for (const [k, v] of Object.entries(made.fields)) fields[k === 'Effect' && key === 'hitLine' ? 'Hit' : k === 'Effect' && key === 'missLine' ? 'Miss' : k] = v;
      lines.push({ cost: tier.cost, fields });
      out.set(tier.cost, { printed: `Augment ${tier.cost}${tier.keyword ? ` (${tier.keyword})` : ''}: ${tier.text}`, ...(made.regain ? { regain: made.regain } : {}) });
    }
    input.augmentLines = [...(input.augmentLines ?? []), ...lines];
    break;
  }
  return out;
}

/** The effects as the engine acts on them — a modifier's source label (the tier's own name) aside. */
const sameEffects = (a: Effect[] | undefined, b: Effect[] | undefined): boolean =>
  JSON.stringify(a ?? [], (k, v) => (k === 'source' || k === 'label' || k === 'feature' ? undefined : v))
  === JSON.stringify(b ?? [], (k, v) => (k === 'source' || k === 'label' || k === 'feature' ? undefined : v));

/**
 * Wire the tiers into a compiled item power: a triggered power's window offers each tier it can pay for
 * (`then.augments`, 0.8.340's machinery), the bar offers the rest (`def.augments`). A tier with a note is not lifted
 * onto the trigger (the note stays on the card). The "regain the use" tiers add `regainPower 'this'` to the tier.
 * Returns the notes the card gains: a tier whose compiled effects are the base use's own (the delta landed on
 * something the engine's card does not carry — a burst the trigger never places) is said, never offered as a change.
 */
export function wireItemAugments(def: PowerDef, lifted: Map<number, LiftedItemTier>): string[] {
  const notes: string[] = [];
  const tiers = def.augments ?? [];
  if (tiers.length === 0) return notes;
  const lineKey = def.attack ? 'hit' : 'effect';
  for (const a of tiers) {
    const t = lifted.get(a.cost);
    if (t?.regain) {
      const baseLine = (a[lineKey] ?? def[lineKey] ?? []) as Effect[];
      a[lineKey] = [...baseLine, { kind: 'regainPower', which: 'this', who: 'self', ...(t.regain.noAugmentAgain ? { noAugmentAgain: true } : {}) } as Effect];
      continue;
    }
    // "The attack deals 1[W] extra damage" on a card whose use IS a basic attack (Psychokinetic Weapon, Ghost Dance
    // Weapon): the extra damage belongs to that attack's hit, which a separate damage effect beside `usePower` is not —
    // it would land hit or miss. Said, never applied.
    const tierFx = (a[lineKey] ?? []) as Effect[];
    const baseFx = (def[lineKey] ?? []) as Effect[];
    // 0.8.351 (O-ITEMS): the extra damage is the swing's own hit rider (`usePower.onHit`) — dealt only when the basic
    // attack hits, never beside it (it had been said and left by hand since 0.8.349).
    if (!a.notAutomated?.length && tierFx.some(e => e.kind === 'usePower') && tierFx.some(e => e.kind === 'damage' && !baseFx.some(b => sameEffects([b], [e])))) {
      const extra = tierFx.filter(e => e.kind === 'damage' && !baseFx.some(b => sameEffects([b], [e])));
      if (tierFx.filter(e => e.kind === 'usePower').length === 1 && extra.every(e => e.kind === 'damage' && (e.damage.extra || e.damage.weaponDice))) {
        a[lineKey] = tierFx.filter(e => !extra.includes(e)).map(e => e.kind === 'usePower'
          ? { ...e, onHit: [...(e.onHit ?? []), ...extra.map(x => ({ ...x, who: 'target' } as Effect))] } : e);
        continue;
      }
      const note = `${t?.printed ?? `augment ${a.cost}`} — the extra damage rides the basic attack the card makes, which the tier cannot reach; add it by hand on a hit`;
      a.notAutomated = [note];
      notes.push(note);
      continue;
    }
    // 0.8.351 (O-ITEMS — Phrenic Armor, Staff of Scourging Revelation, Bolstering Weapon): "The size of the burst
    // increases to N" on a body that names its burst — the tier carries its own burst (`then.area` per tier).
    const burst = t ? tierBurstSize(t.printed) : null;
    if (burst != null && def.trigger?.then.area?.kind === 'closeBurst') {
      a.area = { kind: 'closeBurst', size: burst };
      a.notAutomated = (a.notAutomated ?? []).filter(n => !/size of the burst/i.test(n));
      if (!a.notAutomated.length) delete a.notAutomated;
      continue;
    }
    if (!a.notAutomated?.length && !a.area && !a.targets && !a.attack && sameEffects(a[lineKey], def[lineKey])) {
      const note = `${t?.printed ?? `augment ${a.cost}`} — the engine's card does not change with it; apply it by hand`;
      a.notAutomated = [note];
      notes.push(note);
    }
  }
  // An item's "Augmentable" keyword prices its tiers in power points; it does not turn the item's own use into a draw
  // on the pool (an encounter item power read as `pool: 'pp'` spent a point per use and never expended).
  if (def.usage.kind === 'encounter' && def.usage.pool === 'pp') { const { pool: _p, ...rest } = def.usage; void _p; def.usage = rest; }
  if (def.trigger) {
    const offered = tiers.filter(a => !a.notAutomated?.length && (a.effect || a.hit))
      .map(a => ({ cost: a.cost, effects: (a.effect ?? a.hit)!, ...(a.area?.kind === 'closeBurst' ? { area: a.area } : {}) }));
    if (offered.length) def.trigger = { ...def.trigger, then: { ...def.trigger.then, augments: offered } };
  }
  return notes;
}

// ── (2) The named item lines owed since 0.8.330/0.8.331 ───────────────────────────────────────────────────────────

/** What the item power's input rewrite left for the step after compilePcPower. */
export interface ItemPowerMarks {
  /** Symbol of Victory: "when you or an ally within N squares of you scores a critical hit. That character gains an
   *  action point." — the range. */
  critActionPoint?: number;
  /** Ring of the Radiant Storm: "If you've reached at least one milestone today, a daily … power can trigger this power
   *  instead" — the trigger's usage widens to dailies after a milestone. */
  dailyAfterMilestone?: boolean;
  /** Feybread Biscuit: "For the next 12 hours, you gain a +N power bonus on <skill> checks and regain an extra N hit
   *  point(s) whenever you spend a healing surge." */
  surgeBonus?: { skill?: { name: string; value: number }; hp: number; printed: string };
}

const SKILLS = ['acrobatics', 'arcana', 'athletics', 'bluff', 'diplomacy', 'dungeoneering', 'endurance', 'heal', 'history', 'insight', 'intimidate', 'nature', 'perception', 'religion', 'stealth', 'streetwise', 'thievery'];

/**
 * The item power's own lines before the grammar reads them (an item block, never a class card):
 *
 *   "Trigger: You attack an enemy with an encounter lightning or radiant power and miss every target."   (Ring of the
 *        Radiant Storm) — the owner's own use that missed them all, spelled the way the trigger grammar reads it
 *        ("You miss every target with …", `missedAll`).
 *   "Effect: You regain the use of the power." after such a trigger — the TRIGGERING power (`regainPower 'triggering'`).
 *   "If you've reached at least one milestone today, a daily lightning or radiant power can trigger this power instead."
 *        — the trigger answers a daily use too, once a milestone is reached today (`filter.dailyNeedsMilestone`).
 *   "You can use this power when you or an ally within 5 squares of you scores a critical hit. That character gains an
 *        action point." (Symbol of Victory) — built after the compile (`critActionPoint`).
 *   "Teleport up to 5 squares (or up to 10 if you're an eladrin)." (Eladrin Boots) — the seat's race picks the number;
 *        with no race known the parenthesis stays (noted).
 *   "You eat a feybread biscuit. For the next 12 hours, you gain a +1 power bonus on Endurance checks and regain an
 *        extra 1 hit point whenever you spend a healing surge." (Feybread Biscuit) — eating it spends no surge; the two
 *        bonuses last until the next extended rest (the 0.8.331 "12 hours" ruling).
 */
export function rewriteItemPowerInput(input: PcPowerInput, race?: string | null): ItemPowerMarks {
  const marks: ItemPowerMarks = {};
  const trig = /^You attack (?:an enemy|a creature|one or more (?:enemies|creatures)) (with .+?) and miss (?:every|each|all) (?:targets?|enemies|creatures)\.?$/i.exec((input.triggerLine ?? '').trim());
  if (trig) input.triggerLine = `You miss every target ${trig[1]}.`;
  if (input.triggerLine && input.effectLine) {
    let eff = input.effectLine.replace(/\bYou regain the use of the power\b/i, 'You regain the use of the triggering power');
    const daily = /\s*If you(?:'ve| have) reached at least one milestone today, a daily (?:[a-z]+ )*?power can trigger this power instead\.?\s*$/i.exec(eff);
    if (daily && trig && /\bencounter\b/i.test(trig[1])) { eff = eff.slice(0, daily.index).trim(); marks.dailyAfterMilestone = true; }
    input.effectLine = eff;
  }
  const crit = /^You can use this power when you or an ally within (\d+) squares of you scores a critical hit\.\s*That (?:character|creature|ally) gains an action point\.?$/i.exec((input.effectLine ?? '').trim());
  if (crit && !input.triggerLine) { marks.critActionPoint = Number(crit[1]); input.effectLine = null; }
  const race2 = /\s*\(or up to (\d+) if you(?:'re| are) an? ([a-z-]+)\)/i.exec(input.effectLine ?? '');
  if (race2 && race) {
    const yes = race.trim().toLowerCase().replace(/s$/, '') === race2[2].toLowerCase();
    input.effectLine = yes
      ? input.effectLine!.slice(0, race2.index).replace(/\bup to \d+ squares\s*$/i, `up to ${race2[1]} squares`) + input.effectLine!.slice(race2.index + race2[0].length)
      : input.effectLine!.slice(0, race2.index) + input.effectLine!.slice(race2.index + race2[0].length);
  }
  const fey = /^(?:You (?:eat|consume|drink) [^.]+\.\s*)?For the next 12 hours, you gain a \+(\d+) power bonus (?:on|to) ([a-z]+) checks and regain an extra (\d+) hit points? whenever you spend a healing surge\.?$/i.exec((input.effectLine ?? '').trim());
  if (fey && SKILLS.includes(fey[2].toLowerCase())) {
    marks.surgeBonus = { skill: { name: fey[2].toLowerCase(), value: Number(fey[1]) }, hp: Number(fey[3]), printed: fey[0] };
  }
  return marks;
}

/** The step after the compile: what `rewriteItemPowerInput` marked. Returns the notes it cleared (the printed lines it
 *  now carries), so the caller drops them from the card's notes. */
export function finishItemPower(def: PowerDef, marks: ItemPowerMarks, itemName: string): { cleared: (note: string) => boolean } {
  let cleared = (_n: string): boolean => false;
  if (marks.critActionPoint != null && !def.trigger) {
    const trigger: TriggerDef = {
      when: 'crit', who: 'self', filter: { rollBy: 'selfOrAlly', range: marks.critActionPoint },
      then: { effects: [{ kind: 'gainActionPoint', who: 'triggeringAlly', elseSelf: true }] },
      actionCost: 'free', label: def.name,
    };
    def.trigger = trigger;
    def.effect = [...trigger.then.effects!];
    cleared = n => /scores a critical hit|gains an action point|You can\b/i.test(n);
  }
  if (marks.dailyAfterMilestone && def.trigger?.filter?.usage?.includes('encounter')) {
    def.trigger = { ...def.trigger, filter: { ...def.trigger.filter, usage: [...new Set([...def.trigger.filter.usage, 'daily' as const])], dailyNeedsMilestone: true } };
  }
  if (marks.surgeBonus) {
    const consume = def.effect.filter(e => e.kind === 'consume');
    const skill = marks.surgeBonus.skill;
    def.effect = [
      ...consume,
      ...(skill ? [{ kind: 'modifier', modifier: { source: itemName, applies: 'skill', type: 'power', value: skill.value, skill: skill.name }, duration: 'untilExtendedRest', who: 'self' } as Effect] : []),
      { kind: 'modifier', modifier: { source: itemName, applies: 'surgeHealing', type: 'untyped', value: marks.surgeBonus.hp }, duration: 'untilExtendedRest', who: 'self' } as Effect,
    ];
    cleared = n => /\b12 hours\b|healing surge|Endurance/i.test(n);
  }
  return { cleared };
}

/** "resist 10 to all damage from ranged attacks and area attacks" — the scoped resistance the sheet's stamp carries
 *  (`itemProperties.ts`, `resist:ranged` / `resist:area`) and the seat applies (`standingResistFromStamp`). */
const STAMPED_SCOPED_RESIST = /^(?:You gain |You have |Gain )?resist(?:ance)?\s+\d+\s+to\s+all\s+(?:damage\s+)?(?:from|against|dealt by)\s+(?:melee|ranged|close|area)(?:\s+attacks?)?(?:\s*(?:,\s*(?:and\s+|or\s+)?|\s+and\s+|\s+or\s+)(?:melee|ranged|close|area)(?:\s+attacks?)?)*\.?$/i;

/**
 * An item Property's sentences the feature grammar leaves noted or reads too wide, read here after `compileFeature`:
 *
 *   "While an enemy is affected by your Warlock's Curse, it gains vulnerable 10 psychic." (Rod of Ulban) — the owner's
 *        standing flag `designationVulnerable:curse:psychic:10`; the engine adds it to any creature its curse is on.
 *   "When you hit an enemy with a lightning or radiant power and deal damage to it, you can roll the damage twice and
 *        use either result." (Ring of the Radiant Storm) — `damageRollTwice` on attacks with those keywords.
 *   "…, the next attack that hits that enemy deals 1 extra force damage." (Diamond Wand) — the trigger no longer deals
 *        the 1 on THIS hit: it lays a one-hit vulnerability on the enemy (`scope.nextHit`, until the encounter ends).
 *   "When any creature attacks you, you gain a +1 item bonus to attack rolls with this rod against that creature until
 *        the end of your next turn." (Rod of Resurgent Valor) — held to implement attacks against that creature.
 *   "You gain resist 10 to all damage from ranged attacks and area attacks." (Shield of Deflection) — the stamp's own
 *        line; the seat applies it (0.8.330), so the line says so instead of "noted".
 */
export function readItemPropertyLines(itemName: string, property: CompiledFeature, sentences: string[], hasBuilderRules: boolean): void {
  const lineOf = (s: string) => property.lines.findIndex(l => l.text.replace(/\s+/g, ' ').trim() === s || (l.note && s.includes(l.note)) || l.text.includes(s));
  const automate = (s: string, via: SheetLine['via']): void => {
    const own = s.replace(/\s+/g, ' ').trim();
    property.lines = property.lines.filter(l => !(l.verdict === 'noted' || l.verdict === 'noPlayEffect') || !(l.text.includes(own) || own.includes(l.text) || (l.note != null && own.includes(l.note))));
    if (!property.lines.some(l => l.text === own && l.verdict === 'automated')) property.lines.push({ source: itemName, kind: 'itemProperty', text: own, verdict: 'automated', via });
  };
  void lineOf;
  for (const raw of sentences) {
    const s = raw.replace(/\s+/g, ' ').trim();
    let m: RegExpExecArray | null;
    if ((m = /^While an enemy is affected by your (Warlock's Curse|Hunter's Quarry|Oath of Enmity), it (?:gains|has) vulnerable (\d+) ([a-z]+)\.?$/i.exec(s))) {
      const which = /curse/i.test(m[1]) ? 'curse' : /quarry/i.test(m[1]) ? 'quarry' : 'oath';
      property.features.push(`designationVulnerable:${which}:${m[3].toLowerCase()}:${m[2]}:${itemName}`);
      automate(s, 'engine');
      continue;
    }
    if ((m = /^When you hit an enemy with an? ((?:[a-z]+)(?:(?:,| or| and|, or) [a-z]+)*) (?:power|attack) and deal damage to it, you can roll the damage twice and use either result\.?$/i.exec(s))) {
      const kws = m[1].toLowerCase().split(/,\s*|\s+or\s+|\s+and\s+/).map(x => x.trim()).filter(Boolean);
      const mod: Modifier = { source: itemName, applies: 'damageRollTwice', type: 'untyped', value: 0, predicate: { kind: 'keyword', any: kws } };
      property.modifiers.push(mod);
      automate(s, 'engine');
      continue;
    }
    if ((m = /\bthe next attack that hits (?:that enemy|the target|it|that creature) deals (\d+) extra (?:([a-z]+) )?damage\.?$/i.exec(s))) {
      const n = Number(m[1]);
      let changed = false;
      property.triggers = property.triggers.map(t => {
        const fx = t.then.effects ?? [];
        const i = fx.findIndex(e => e.kind === 'damage' && e.damage.extra && e.damage.flat === n && !e.damage.dice);
        if (i < 0) return t;
        changed = true;
        const vuln: Effect = { kind: 'vulnerable', value: n, type: 'all', duration: 'encounter', who: 'target', scope: { nextHit: true } };
        return { ...t, then: { ...t.then, effects: [...fx.slice(0, i), vuln, ...fx.slice(i + 1)] } };
      });
      if (changed) automate(s, 'engine');
      continue;
    }
    if ((m = /^When any creature attacks you, you gain a \+(\d+) item bonus to attack rolls with this (rod|orb|staff|wand|totem|tome|holy symbol|implement) against that creature until the end of your next turn\.?$/i.exec(s))) {
      const value = Number(m[1]);
      property.triggers = property.triggers.map(t => {
        const fx = t.then.effects ?? [];
        const i = fx.findIndex(e => e.kind === 'attackBonus' && e.value === value);
        if (i < 0 || t.when !== 'attacked') return t;
        const mod: Effect = { kind: 'modifier', modifier: { source: itemName, applies: 'attack', type: 'item', value, predicate: { kind: 'implement' }, against: { vsCreature: 'triggering' } }, duration: 'eont', who: 'self' };
        // "any creature" — an ally's attack on you counts too.
        return { ...t, who: 'any', then: { ...t.then, effects: [...fx.slice(0, i), mod, ...fx.slice(i + 1)] } };
      });
      continue;
    }
    // Eladrin Boots: "Add 2 to the maximum range of any teleport you make (other than that provided by these boots)."
    if ((m = /^Add (\d+) to the maximum range of any teleport you make(?: \(other than (?:that|those|the one) provided by (?:these|this|the) [a-z' -]+\))?\.?$/i.exec(s))) {
      property.modifiers.push({ source: itemName, applies: 'teleportDistance', type: 'item', value: Number(m[1]), predicate: { kind: 'always' } });
      automate(s, 'engine');
      continue;
    }
    // The sheet's stamp reads the same sentence (itemProperties.ts) whatever rules the entry ships.
    void hasBuilderRules;
    if (STAMPED_SCOPED_RESIST.test(s)) { automate(s, 'stamp'); continue; }
  }
}

/** Eladrin Boots: an item whose property adds to "any teleport you make (other than that provided by these boots)" names
 *  itself on its own powers' teleports (`ownItem`), so the bonus leaves them alone. */
export function stampOwnTeleports(powers: Array<{ def: PowerDef }>, property: CompiledFeature | null, itemName: string): void {
  if (!property?.modifiers.some(m => m.applies === 'teleportDistance' && m.source === itemName)) return;
  for (const { def } of powers) {
    for (const list of [def.effect, def.hit, def.miss, def.trigger?.then.effects]) {
      for (const e of list ?? []) if (e.kind === 'teleport' && (e.who ?? 'self') === 'self') e.ownItem = itemName;
    }
  }
}
