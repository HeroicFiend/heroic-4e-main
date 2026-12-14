/**
 * 0.8.363 (JDcwN44n — Argent Rain): WHEN a zone on the by-hand table acts, read from its own text.
 *
 * Argent Rain prints "Any creature that enters the zone or ends its turn there takes 5 fire damage. A creature can take
 * this damage only once per turn." The table prompted every zone at the START of the turn of each creature standing in
 * it, whatever its text said, and never on entry: the creature that started its turn in the zone was offered damage it
 * does not take, the one that walked in or ended its turn there was offered nothing.
 *
 * The delve's engine reads a zone's text with `parseZoneText` (shared/combat/effectText.ts) into the moments it ticks —
 * `onEnter`, `onStartTurn`, `onEndTurn`, `onLeave` — and the "only once per turn" receipt. The table now asks the same
 * reader, so the two tables agree: a zone prompts at each moment its text names, with the damage it names there, and a
 * zone that prints the once-per-turn limit shares one receipt per creature per turn across its moments. A creature
 * entering a zone is affected once per turn by that entry (the engine's `onEnter` reading, RC "Zones").
 *
 * 0.8.363 (lane T2 item 5): the shared reader also names the zone OWNER's turn ("At the start of your turn, each creature
 * within the zone takes …" — `ownerStart` / `ownerEnd`, prompted for each creature inside at the owner's turn), carries the
 * bracketed "once per turn" / "once per round" itself (so the engine and this table keep the same receipt), and says what
 * it leaves to the DM (`byHand`: "Whenever you take damage from an attack, …", a tick on the origin square or on the
 * target alone). A zone with no moment it can read is UNREAD and says so plainly — the table no longer claims a
 * start-of-turn effect it may not have. A damage line the reader missed is placed only by the moment words its sentence
 * uses (shared zoneMoments1205); with none it stays unread.
 */
import { applyLevelScaling, parseZoneText } from '@heroic4e/shared/combat/effectText.js';
import { substituteAbilityCounts } from '@heroic4e/shared/combat/compilePcPower.js';
import type { AbilityKey } from '@heroic4e/shared/combat/types.js';
import type { ZoneAction1206 } from '@heroic4e/shared/combat/zoneKinds1206.js';
import { ZONE_ENTERS_RE, ZONE_STARTS_RE, ZONE_ENDS_RE } from '@heroic4e/shared/combat/zoneMoments1205.js';

/** 'ownerStart' / 'ownerEnd' (0.8.363 T2): the zone owner's own turn — every creature inside, not the one whose turn it is. */
export type ZoneMoment = 'enter' | 'start' | 'end' | 'leave' | 'ownerStart' | 'ownerEnd';

export interface ZoneTick {
  moment: ZoneMoment;
  /** The damage the zone deals at this moment ("5", "1d6+4"), or null for a tick with no damage (a condition, a heal). */
  dmgExpr: string | null;
  /** The damage type ('fire'), or 'untyped'. */
  type: string;
  /** Who it ticks for, as the text says: every creature, the owner's enemies, the owner's allies. */
  filter: 'creature' | 'enemy' | 'ally' | 'allyOrSelf' | 'self';
  /** "5 + your Intelligence modifier": the ability the amount adds, when the text was not worked out for its owner. */
  ability?: string;
  /** 0.8.365 (lane Z2): the creatures it is for, when only some ("undead", "bloodied", "dazed") — said on the prompt. */
  only?: string;
}

/** 0.8.365 (lane Z2): a table's `only` in words ("undead or shadow creatures", "bloodied creatures"). */
export function zoneOnlyWords(only: { creatureType?: string[]; bloodied?: boolean; markedByOwner?: true; vulnerableTo?: string; conditions?: string[] } | undefined): string | undefined {
  if (!only) return undefined;
  const parts = [
    only.creatureType?.length ? `${only.creatureType.join(' or ')} creatures` : '',
    only.bloodied === true ? 'bloodied creatures' : only.bloodied === false ? 'creatures that are not bloodied' : '',
    only.markedByOwner ? 'creatures marked by its maker' : '',
    only.vulnerableTo ? `creatures vulnerable to ${only.vulnerableTo}` : '',
    only.conditions?.length ? `${only.conditions.join(' or ')} creatures` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : undefined;
}

export interface ZoneTiming {
  ticks: ZoneTick[];
  /** "A creature can take this damage only once per turn": one receipt per creature per turn, shared by every moment. */
  oncePerTurn: boolean;
  /** "… only once per round" (Hunger of Hadar): the receipt is the round's, not the turn's. */
  oncePerRound?: boolean;
  /** The reader found at least one moment in the text. */
  read: boolean;
  /** 0.8.363 (T2): an `ownerEnd` tick that names the owner's NEXT turn — not on the turn the zone was placed. */
  ownerTickNext?: boolean;
  /** 0.8.363 (T2): what the reader leaves to the DM, in its own words (the zone's other sentences were read). */
  byHand?: string[];
  /** 0.8.363 (T2): no moment, and every sentence read — what a creature has while it stands inside (concealment,
   *  difficult terrain, a penalty, a bonus): the zone acts by being there, not at a turn's start. */
  standing?: boolean;
  /** 0.8.365 (lane Z): what the reader left with no reason of its own (the table's "does not read" sentences). */
  unreadLeft?: string[];
  /** 0.8.365 (lane Z): the actions the zone gives its owner or the creatures in it (reminded at that creature's turn). */
  actions?: ZoneAction1206[];
  /** 0.8.365 (lane Z): the power's own lines printed among the zone's (resolved with the power, not the zone). */
  own?: string[];
  /** 0.8.365 (lane Z): the zone does nothing by itself (standing too: nothing to apply). */
  inert?: boolean;
}

/** Damage line in zone text (the table's older pattern): "1d6+4 fire damage", "takes 5 damage". */
const ZONE_DMG_RE = /(\d+(?:d\d+)?(?:\s*[+-]\s*\d+)?)\s*(fire|cold|lightning|thunder|acid|poison|necrotic|radiant|psychic|force)?\s*damage/i;

type ZoneEffectLike = { kind: string; damage?: { dice?: string | number; flat?: number; type?: string[]; ability?: string } };

function tickOf(moment: ZoneMoment, eff: ZoneEffectLike, filter: ZoneTick['filter']): ZoneTick {
  if (eff.kind === 'damage' && eff.damage) {
    const dice = String(eff.damage.dice ?? eff.damage.flat ?? '').replace(/\s+/g, '');
    return {
      moment, dmgExpr: dice || null, type: eff.damage.type?.[0]?.toLowerCase() ?? 'untyped', filter,
      ...(eff.damage.ability ? { ability: eff.damage.ability } : {}),
    };
  }
  return { moment, dmgExpr: null, type: 'untyped', filter };
}

/** When the zone with this text acts. `level` picks the text's "Level N:" tier (the zone's owner's level, when known). */
export function zoneTimingOf(text: string | null | undefined, level?: number | null): ZoneTiming {
  const raw = (text ?? '').trim();
  if (!raw) return { ticks: [], oncePerTurn: false, read: false };
  const scaled = applyLevelScaling(raw, level ?? 1) || raw;
  const ticks: ZoneTick[] = [];
  let oncePerTurn = false;
  let oncePerRound = false;
  let ownerTickNext = false;
  let byHand: string[] = [];
  let parsedOk = false;
  let standing = false;
  let unreadLeft: string[] = [];
  let actions: ZoneAction1206[] = [];
  let own: string[] = [];
  let inert = false;
  try {
    // 0.8.365 (lane Z): `split` — the power's own lines and the zone's actions come back apart (shared zoneKinds1206).
    const parsed = parseZoneText(scaled, { split: true });
    parsedOk = true;
    actions = parsed.actions ?? [];
    own = parsed.own ?? [];
    // The reader's leftovers that say what the DM does by hand (its "— by hand" / "the rest by hand" notes).
    byHand = parsed.notAutomated.filter(n => /\bby hand\b/i.test(n));
    unreadLeft = parsed.notAutomated.filter(n => !/\bby hand\b/i.test(n));
    const fields = [parsed.effects, ...(parsed.sides ?? [])].some(z => Object.keys(z).some(k => k !== 'filter' && k !== 'filters'));
    // 0.8.365 (lane Z3): the events the zone answers (`onEvent`). The table sees a creature drop to 0 hit points (VttPage
    // `zoneDropPrompts1206`); a hit, damage from an attack, a surge spent, a forced move, the zone's end and the rest are
    // the delve's engine's — here they stay with the DM, in the zone's own words.
    const unwatched = [parsed.effects, ...(parsed.sides ?? [])].flatMap(z => z.onEvent ?? []).filter(e => e.when !== 'creatureDrops');
    for (const e of unwatched) byHand.push(`${e.text} — by hand at this table (the delve's engine answers it)`);
    standing = parsed.notAutomated.length === 0 && !unwatched.length && (fields || actions.length > 0);
    // 0.8.365 (lane Z — "The burst creates a zone that lasts until the end of your next turn." and nothing more): a zone
    // that does nothing by itself (its power's attacks and sustain lines are the card's) — fully read, nothing to apply.
    inert = parsed.notAutomated.length === 0 && !fields && !actions.length;
    for (const z of [parsed.effects, ...(parsed.sides ?? [])]) {
      const onlyWords = zoneOnlyWords(z.only);
      const before = ticks.length;
      if (z.oncePerTurn) oncePerTurn = true;
      if (z.oncePerRound) oncePerRound = true;
      if (z.ownerTickNext) ownerTickNext = true;
      const filterFor = (field: 'onEnter' | 'onStartTurn' | 'onEndTurn' | 'onLeave' | 'onOwnerStartTurn' | 'onOwnerEndTurn'): ZoneTick['filter'] =>
        ((z.filters as Record<string, ZoneTick['filter'] | undefined> | undefined)?.[field] ?? (z.filter as ZoneTick['filter'] | undefined) ?? 'creature');
      for (const e of (z.onEnter ?? []) as ZoneEffectLike[]) ticks.push(tickOf('enter', e, filterFor('onEnter')));
      for (const e of (z.onStartTurn ?? []) as ZoneEffectLike[]) ticks.push(tickOf('start', e, filterFor('onStartTurn')));
      for (const e of (z.onEndTurn ?? []) as ZoneEffectLike[]) ticks.push(tickOf('end', e, filterFor('onEndTurn')));
      for (const e of (z.onLeave ?? []) as ZoneEffectLike[]) ticks.push(tickOf('leave', e, filterFor('onLeave')));
      for (const e of (z.onOwnerStartTurn ?? []) as ZoneEffectLike[]) ticks.push(tickOf('ownerStart', e, filterFor('onOwnerStartTurn')));
      for (const e of (z.onOwnerEndTurn ?? []) as ZoneEffectLike[]) ticks.push(tickOf('ownerEnd', e, filterFor('onOwnerEndTurn')));
      if (onlyWords) for (const t of ticks.slice(before)) t.only = onlyWords;
    }
  } catch { /* an unreadable text falls through to the pattern below */ }
  if (oncePerRound) oncePerTurn = false;
  const extras = { ...(oncePerRound ? { oncePerRound } : {}), ...(ownerTickNext ? { ownerTickNext } : {}), ...(byHand.length ? { byHand } : {}), ...(actions.length ? { actions } : {}), ...(own.length ? { own } : {}) };
  if (ticks.length) return { ticks, oncePerTurn, ...extras, read: true };
  // The reader found no moment: the older damage pattern — only when the reader could not run at all, and only at a
  // moment the sentence itself names. A text the reader read and left to the DM stays unread and says so.
  const dmg = parsedOk ? null : ZONE_DMG_RE.exec(scaled);
  if (dmg) {
    const expr = dmg[1].replace(/\s+/g, '');
    const type = dmg[2]?.toLowerCase() ?? 'untyped';
    const moments: ZoneMoment[] = [];
    if (ZONE_ENTERS_RE.test(scaled)) moments.push('enter');
    if (ZONE_STARTS_RE.test(scaled)) moments.push('start');
    if (ZONE_ENDS_RE.test(scaled)) moments.push('end');
    if (moments.length) {
      return { ticks: moments.map(moment => ({ moment, dmgExpr: expr, type, filter: 'creature' as const })), oncePerTurn, ...extras, read: true };
    }
  }
  return {
    ticks: [], oncePerTurn: false, read: false, ...(byHand.length ? { byHand } : {}), ...(standing || inert ? { standing: true } : {}),
    ...(inert ? { inert } : {}), ...(unreadLeft.length ? { unreadLeft } : {}), ...(actions.length ? { actions } : {}), ...(own.length ? { own } : {}),
  };
}

/** 0.8.363 (T2 item 5): what the table says for a zone it cannot time — plainly, with the zone's own words, instead of a
 *  start-of-turn effect it may not have.
 *  0.8.365 (lane Z): a zone that does nothing by itself says so; one whose every leftover has a reason of its own shows
 *  those reasons ("by hand: …"), not the generic "does not read". */
export function unreadZoneLine(creature: string, zoneName: string, timing: Pick<ZoneTiming, 'byHand' | 'standing' | 'inert' | 'unreadLeft'>, description: string | null | undefined): string {
  const text = (description ?? '').trim();
  if (timing.inert) return `${creature} is in ${zoneName} — the zone itself does nothing to a creature inside (its power's other lines are used from the card)`;
  if (timing.standing) return `${creature} is in ${zoneName} — while inside${text ? `: ${text}` : ''}`;
  if (timing.byHand?.length && !timing.unreadLeft?.length) return `${creature} is in ${zoneName} — by hand: ${timing.byHand.join('; ')}`;
  const by = timing.byHand?.length ? timing.byHand.join('; ') : text;
  return `${creature} is in ${zoneName} — the table does not read this zone's text, so it applies nothing; apply it by hand${by ? `: ${by}` : ''}`;
}

/** 0.8.365 (lane Z): the action a zone gives, said for the one who may take it ("As a move action, you can move the zone 3
 *  squares" → "Cyclone Scourge — Kira may act (a move action): As a move action, you can move the zone 3 squares"). */
export function zoneActionLine(who: string, zoneName: string, a: ZoneAction1206): string {
  const cost = a.action === 'atWill' ? 'at will' : a.action === 'any' ? '' : `${/^[aeiou]/.test(a.action) ? 'an' : 'a'} ${a.action} action`;
  return `${zoneName} — ${who} may act${cost ? ` (${cost})` : ''}: ${a.text}`;
}

const ABILITY_NAMES = ['Strength', 'Constitution', 'Dexterity', 'Intelligence', 'Wisdom', 'Charisma'] as const;
const ABILITY_SHORT: Record<string, string> = { Strength: 'Str', Constitution: 'Con', Dexterity: 'Dex', Intelligence: 'Int', Wisdom: 'Wis', Charisma: 'Cha' };

/** 0.8.365 (lane Z): the fields of a power card that hold what it says, not how it is used (meta lines). */
const CARD_META_FIELD = /^\s*(?:class|display|keywords|level|power usage|action type|power type|attack type|attack|target|trigger|requirement|prerequisite|range|short description|flavor|miss|primary (?:attack|target)|secondary (?:attack|target)|tertiary (?:attack|target)|sustain\b.*)\s*$/i;

/** Sentences of a text, split after ". ", "! " or "? " (no lookbehind — Safari 16.0–16.3). */
function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  for (const part of text.split(/([.!?])\s+/)) {
    if (/^[.!?]$/.test(part)) { out.push(`${cur}${part}`.trim()); cur = ''; } else cur += part;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

/**
 * 0.8.365 (lane Z — "zones the table does not read"): the text a power card's zone IS, from its fields — what the table
 * stores as the zone's description and reads.
 *
 * The table took the card's Effect (else its Hit) whole. Of the 525 Zone-keyword powers that cut three ways:
 *   - an attack made FROM another power's zone ("Requirement: The Grease power must be active") is no zone at all — its Hit
 *     ("You knock the target prone") was read as one (`fromZone`);
 *   - a zone printed in a feature's own line (" Star Pact (Binder)": "The burst also creates a zone of difficult terrain …",
 *     "Elemental Spirit", "Cosmic Magic") was never seen — the Hit's damage was read instead;
 *   - the sentences BEFORE the zone ("1[W] + Strength modifier radiant damage. The attack creates a zone …", "Your spirit
 *     companion disappears.", "You slide each target 2 squares.") are the power's own lines, resolved with the power — the
 *     delve's compiler already starts the zone at its own sentence (compilePcPower `zi`); the table now does the same.
 * `none`: no field names a zone (the card carries the keyword only).
 */
export function zoneTextFromFields(fields: Record<string, string | undefined> | null | undefined, level = 1): { text: string; kind: 'zone' | 'fromZone' | 'none'; field?: string } {
  // The "Level 11: 7 fire damage" tiers name the amount of a sentence that may sit before the zone's — worked out first.
  const f: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(fields ?? {})) f[k] = v ? (applyLevelScaling(v, level) || v) : v;
  const fallback = (f['Effect'] || f['Hit'] || '').trim();
  const req = Object.entries(f).find(([k]) => /^\s*requirement\s*$/i.test(k))?.[1] ?? '';
  if (/\b(?:power|it)\b[^.]{0,60}\bmust be active\b/i.test(req)) return { text: fallback, kind: 'fromZone' };
  const keys = ['Effect', 'Hit', ...Object.keys(f).filter(k => k !== 'Effect' && k !== 'Hit' && !CARD_META_FIELD.test(k))];
  for (const k of keys) {
    const t = (f[k] ?? '').trim();
    if (!t) continue;
    const ss = sentencesOf(t);
    const at = ss.findIndex(s => /\bzones?\b/i.test(s));
    if (at < 0) continue;
    return { text: ss.slice(at).join(' '), kind: 'zone', field: k.trim() };
  }
  return { text: fallback, kind: 'none' };
}

/** The zone's text as its owner placed it: the "Level N:" tier for the owner's level, and "N + your Intelligence modifier"
 *  / "damage equal to your Wisdom modifier" worked out with the owner's ability scores (the zone acts on the DM's screen,
 *  where the owner's scores are not). An ability the scores do not give is left in words.
 *  0.8.365 (lane Z): and every number the sheet knows — "a power bonus to damage rolls equal to your Constitution
 *  modifier", "resistance … equal to twice your Intelligence modifier", "a penalty to attack rolls equal to your Strength
 *  modifier" — by the delve compiler's own substitution (compilePcPower `substituteAbilityCounts`), so both tables read
 *  the same number. */
export function zoneTextForOwner(text: string, level: number, abilities?: Record<string, number> | null): string {
  let out = applyLevelScaling(text, level) || text;
  if (!abilities) return out;
  {
    // "regeneration equal to 10 + your highest ability modifier" — the owner's highest score names the ability.
    let best: string | null = null;
    let bestScore = -1;
    for (const name of ABILITY_NAMES) {
      const short = ABILITY_SHORT[name];
      const score = abilities[name] ?? abilities[short] ?? abilities[short.toLowerCase()];
      if (typeof score === 'number' && score > bestScore) { best = name; bestScore = score; }
    }
    if (best) out = out.replace(/\byour highest ability modifier\b/gi, `your ${best} modifier`);
  }
  {
    const keyed: Record<AbilityKey, number> = { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 };
    for (const name of ABILITY_NAMES) {
      const short = ABILITY_SHORT[name];
      const score = abilities[name] ?? abilities[short] ?? abilities[short.toLowerCase()];
      if (typeof score === 'number') keyed[short.toLowerCase() as AbilityKey] = score;
    }
    // Damage keeps its own reading below ("takes 5 + your Intelligence modifier" → a number); the standing counts are the
    // compiler's.
    out = substituteAbilityCounts(out, keyed, level);
  }
  for (const name of ABILITY_NAMES) {
    const short = ABILITY_SHORT[name];
    const score = abilities[name] ?? abilities[short] ?? abilities[short.toLowerCase()];
    if (typeof score !== 'number') continue;
    const mod = Math.floor((score - 10) / 2);
    // "takes 5 + your Intelligence modifier poison damage" → "takes 9 poison damage"; "1d10 + your Wisdom modifier" → "1d10+4".
    out = out.replace(new RegExp(`\\b(\\d+d\\d+|\\d+)\\s*\\+\\s*your ${name} modifier\\b`, 'gi'), (_m, n: string) =>
      /d/i.test(n) ? `${n}${mod >= 0 ? '+' : '-'}${Math.abs(mod)}` : String(parseInt(n, 10) + mod));
    // "takes cold damage equal to your Intelligence modifier" → "takes 4 cold damage".
    out = out.replace(new RegExp(`\\b(takes?)\\s+((?:[a-z]+\\s+(?:and\\s+[a-z]+\\s+)?)?)damage equal to your ${name} modifier\\b`, 'gi'),
      (_m, verb: string, type: string) => `${verb} ${Math.max(0, mod)} ${type}damage`);
  }
  return out;
}

/** The receipt key a zone's tick is counted under: every moment shares one when the zone prints "only once per turn"
 *  (or per round); otherwise an entry is counted once per turn (RC: a creature is affected by entering a zone once per
 *  turn) and the turn moments are each their own. `turnKey` is "round:whose turn" (the combatant id). */
export function zoneReceiptKey(zoneId: string, tokenId: string, turnKey: string, moment: ZoneMoment, oncePerTurn: boolean, oncePerRound?: boolean): string | null {
  if (oncePerRound) return `${zoneId}|${tokenId}|r${turnKey.split(':')[0]}`;
  if (oncePerTurn) return `${zoneId}|${tokenId}|${turnKey}`;
  if (moment === 'enter') return `${zoneId}|${tokenId}|${turnKey}|enter`;
  return null;
}
