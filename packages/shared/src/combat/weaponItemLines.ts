/**
 * 0.8.351 (O-WEAPONS — the D-WEAPONS owed list, OWED-1105 item 14): item power sentences read before the grammar, each
 * into ONE engine effect, the way 0.8.348's Lightning Weapon switch is (engine/damageRetype.ts `liftRetypeToggle`).
 *
 * 1. Master's Blade (AV2): "Until the end of the encounter, while you wield this weapon, you can have two stances active at
 *    the same time." → `stanceSlots` (engine/stanceSlots.ts).
 *
 * 2. Damage retyping, with a scope (`RetypeScope`; engine/damageRetype.ts):
 *    a. the switches 0.8.348 did not read — a named weapon ("All damage dealt by Icingdeath is cold damage"), two types
 *       ("acid damage and poison damage", "force and lightning damage"), a holy symbol's powers ("All damage dealt by
 *       powers using this holy symbol is radiant damage"), "returns the weapon's damage to normal", and Sunwrath's
 *       encounter use "… is fire and radiant damage until the end of your current turn" (not a switch: the turn's clock);
 *    b. the per-attack retypes — "Trigger: You make a melee attack using this ki focus. Effect: The attack deals fire damage
 *       instead of any other damage type." (the elemental ki focuses, Orb of Psychic Conversion) and "Use this power when you
 *       make a melee attack. Change the damage type dealt by that attack to cold." (the elemental gauntlets). An AT-WILL one
 *       is a switch like the weapons' (the card is a free action the seat takes before the attack; the drawer's
 *       damage-type switch presses the same card); an ENCOUNTER or DAILY one covers the next qualifying attack only;
 *    c. "Use this power to change the damage type dealt by your next divine power to radiant" (Holy Gauntlets), "The next
 *       implement power you use that deals damage of a particular type deals psychic damage instead" (Coercive Gauntlet),
 *       "The next necrotic or poison power you use through this rod deals radiant damage instead of …" (Rod of Stolen
 *       Starlight) — the next qualifying power only;
 *    d. "… melee and close attacks with the staff deal fire damage instead of their normal damage type …" (Hellfire Staff),
 *       "… melee attacks made with the shield deal radiant damage instead of other damage types" (Sun Shield) — switches;
 *       the closing "You can end this effect as a free/minor action" is the switch's second press.
 *
 * Every other sentence of the card goes to the grammar as before (and is reported when the grammar cannot read it) —
 * except on a "next attack" card (2b encounter/daily, 2c): its other sentences speak about THAT attack ("On a hit, the
 * target is also immobilized", "Hit or miss, creatures adjacent to the target … take 3d6 acid damage", "Also, you deal an
 * extra 5 cold damage on successful melee attacks until the end of the encounter", the milestone upgrade). The card itself
 * is used before the attack and targets its user, so the grammar would land them on the user now; they are reported as
 * not automated instead (`notes`), never compiled. The reading is by the card's words, never by item name.
 */
import type { AttackKind, Effect, Predicate, RetypeScope } from './types.js';
import { SPLIT_AFTER_DOT_BANG_QUERY_CAP } from '../rules/lookbehindFree.js';

const DAMAGE_TYPE = '(acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder)';
const TYPE_RE = new RegExp(`^${DAMAGE_TYPE}$`, 'i');

type Input = { effectLine?: string | null; triggerLine?: string | null; usage?: string | null; usageRaw?: string | null };

function sentencesOf(line: string): string[] {
  return line.split(SPLIT_AFTER_DOT_BANG_QUERY_CAP).map(s => s.trim()).filter(Boolean);
}

function capital(s: string): string {
  const t = s.trim();
  return `${t.charAt(0).toUpperCase()}${t.slice(1)}`;
}

function isAtWill(p: Input): boolean {
  return /at[-\s]?will/i.test(`${p.usageRaw ?? ''} ${p.usage ?? ''}`);
}

// ── 1. Master's Blade ─────────────────────────────────────────────────────────────────────────────────────────────────

const STANCE_SLOTS = /^until the end of the encounter, while you wield this weapon, you can have (two|three) stances active at the same time\.?$/i;

// ── 2a. switches the 0.8.348 reader left ─────────────────────────────────────────────────────────────────────────────

const SWITCH = new RegExp(`^all (?:the )?damage (?:dealt|you deal) (?:by|with) (this weapon|powers using this holy symbol|[a-z][\\w' -]*?) is ${DAMAGE_TYPE}(?: damage)?(?: and ${DAMAGE_TYPE})? damage( until the end of your (?:current )?turn)?\\.?$`, 'i');
const SWITCH_BACK = /^another free action returns (?:the|its|the weapon's|the item's) damage to normal\.?$/i;

// ── 2b. per-attack ───────────────────────────────────────────────────────────────────────────────────────────────────

const ATTACK_TRIGGER = /^(?:use this power )?(?:when |whenever )?you make (?:a|an) (?:(melee|ranged|close|area) )?attack(?: (?:using|with|through) this ([a-z ]+?))?\.?$/i;
const ATTACK_RETYPE = new RegExp(`^(?:the attack deals ${DAMAGE_TYPE} damage instead of (?:any other damage type|its normal damage(?: type)?|other damage types)|change the damage type dealt by that attack to ${DAMAGE_TYPE})\\.?$`, 'i');

// ── 2c. the next power ───────────────────────────────────────────────────────────────────────────────────────────────

const NEXT_KEYWORD_POWER = new RegExp(`^use this power to change the damage type dealt by your next ([a-z]+) power to ${DAMAGE_TYPE}\\.?$`, 'i');
const NEXT_IMPLEMENT_POWER = new RegExp(`^the next implement power you use that deals damage of a particular type deals ${DAMAGE_TYPE} damage instead\\.?$`, 'i');
const NEXT_TWO_KEYWORD_POWER = new RegExp(`^the next ([a-z]+) or ([a-z]+) power you use through this [a-z ]+? deals ${DAMAGE_TYPE} damage instead of [a-z]+ damage or [a-z]+ damage\\.?$`, 'i');

// ── 2d. the staff / shield switches ──────────────────────────────────────────────────────────────────────────────────

const HELD_SWITCH = new RegExp(`^(?:the (?:staff|shield|weapon) sheds bright light [^,]+, and )?(melee|ranged|close)(?: and (melee|ranged|close))? attacks (?:made )?with the (?:staff|shield|weapon) deal ${DAMAGE_TYPE} damage instead of (?:their normal damage type|other damage types|its normal damage type)(?: and have the [a-z]+ keyword)?\\.?$`, 'i');
const END_SWITCH = /^you can end this effect as a (free|minor) action\.?$/i;

// ── 2e. Ghost Mask Ki Focus, Scabbard of Sacred Might (0.8.353, O-GEAR2) ───────────────────────────────────────────────

/** "Trigger: You make an attack that targets AC." */
const TRIGGER_VS = /^(?:use this power )?(?:when |whenever )?you make an attack that targets (AC|Fortitude|Reflex|Will)\.?$/i;
/** "The attack targets Will instead." */
const VS_SWAP = /^the attack targets (AC|Fortitude|Reflex|Will) instead\.?$/i;
/** "All damage from the attack is psychic damage." */
const ALL_DAMAGE_FROM_ATTACK = new RegExp(`^all (?:the )?damage (?:from|dealt by) the attack is ${DAMAGE_TYPE} damage\\.?$`, 'i');
/** "Use this power when you attack with the weapon most recently sheathed in the scabbard." */
const SHEATHED_HEAD = /^(?:use this power )?when you attack with the weapon most recently sheathed in (?:the|this) scabbard\.?$/i;
/** "The next attack you make with that weapon before the end of your next turn deals radiant damage instead of its normal damage." */
const NEXT_WEAPON_ATTACK = new RegExp(`^the next attack you make with that weapon before the end of your next turn deals ${DAMAGE_TYPE} damage instead of its normal damage(?: type)?\\.?$`, 'i');

const DEFENSE_KEY: Record<string, 'ac' | 'fort' | 'ref' | 'will'> = { ac: 'ac', fortitude: 'fort', reflex: 'ref', will: 'will' };

// ── 3. the "next attack" card's other sentences (0.8.353, O-GEAR2) ─────────────────────────────────────────────────────

/** "On a hit, …", "If the attack is successful, …" — rides THAT attack's hit. */
const RIDE_HIT = /^(?:on a hit|if the attack (?:is successful|hits)),\s*(.+)$/i;
/** "Hit or miss, …" — rides that attack whatever it rolls. */
const RIDE_ANY = /^hit or miss,\s*(.+)$/i;
/** Holy Gauntlets' "If the power doesn't normally deal damage, no extra damage is dealt" — the damage rider's own gate. */
const NO_DAMAGE_NO_EXTRA = /^if the power doesn't normally deal damage, no extra damage is dealt\.?$/i;
/** "Also, you deal an extra 1 cold damage on successful melee attacks until the end of the encounter" (and "… on successful
 *  attacks with the fire keyword", "… until the end of your next turn"). */
const STANDING_EXTRA = new RegExp(`^(?:also,\\s*)?(?:you\\s+)?(?:deal|gain) an extra (\\d+) ${DAMAGE_TYPE} damage on successful (?:(melee|ranged|close|area) )?attacks(?: with the ([a-z]+) keyword)? until the end of (the encounter|your next turn)\\.?$`, 'i');
/** "If you've reached at least one milestone today[ before using this power], instead gain an extra 2 cold damage on …". */
const MILESTONE_EXTRA = new RegExp(`^if you've reached at least one milestone today(?: before using this power)?, instead (?:you\\s+)?(?:deal|gain) an extra (\\d+) ${DAMAGE_TYPE} damage on successful (?:(melee|ranged|close|area) )?attacks(?: with the ([a-z]+) keyword)? until the end of (the encounter|your next turn)\\.?$`, 'i');

/** The standing extra damage as a timed modifier on the user (the card targets its user). */
function standingExtra(m: RegExpExecArray, item: string): Effect {
  const parts: Predicate[] = [];
  if (m[3]) parts.push({ kind: 'attackType', any: [m[3].toLowerCase() as AttackKind] });
  if (m[4]) parts.push({ kind: 'keyword', any: [m[4].toLowerCase()] });
  const predicate: Predicate = parts.length === 0 ? { kind: 'always' } : parts.length === 1 ? parts[0] : { kind: 'and', all: parts };
  return {
    kind: 'modifier', who: 'self', duration: /encounter/i.test(m[5]) ? 'encounter' : 'eont',
    modifier: { source: item, applies: 'damage', type: 'untyped', value: Number(m[1]), damageType: [m[2].toLowerCase()], predicate },
  };
}

export interface WeaponItemLift<T> {
  input: T; effects: Effect[]; notes: string[];
  /** 0.8.353 (O-GEAR2): a "next attack" card's sentences that ride THAT attack, for the compiler to read through the grammar
   *  onto the retype (`RetypeScope.onHit` / `hitOrMiss`); a sentence the grammar cannot read stays a note. */
  riders?: Array<{ on: 'hit' | 'any'; sentence: string; printed: string }>;
}

/**
 * The card with the sentences above taken out, and the effects they become. Null when none of them is on the card (the
 * card compiles as before). `ownItem` is the item the card belongs to (an item's own power), required.
 */
export function liftWeaponItemLines<T extends Input>(p: T, ownItem: string | null | undefined): WeaponItemLift<T> | null {
  if (!ownItem) return null;
  const effects: Effect[] = [];
  let triggerLine = p.triggerLine ?? null;
  const sentences = p.effectLine ? sentencesOf(p.effectLine) : [];
  const keep: string[] = [];
  const atWill = isAtWill(p);
  // The card's own trigger (or its "Use this power when you make a … attack" opening) is the per-attack retype's head.
  const headSentence = sentences.find(s => ATTACK_TRIGGER.test(s));
  const head = ATTACK_TRIGGER.exec(triggerLine ?? '') ?? (headSentence ? ATTACK_TRIGGER.exec(headSentence) : null);
  let headUsed = false;
  let switched = false;
  // 0.8.353 (O-GEAR2): Ghost Mask's defense head and its two sentences; the Scabbard's sheathed-weapon head.
  const vsHead = TRIGGER_VS.exec(triggerLine ?? '') ?? (() => { const h = sentences.find(x => TRIGGER_VS.test(x)); return h ? TRIGGER_VS.exec(h) : null; })();
  let vsTo: 'ac' | 'fort' | 'ref' | 'will' | null = null;
  let vsRetype: string | null = null;
  const sheathed = SHEATHED_HEAD.test(triggerLine ?? '') || sentences.some(x => SHEATHED_HEAD.test(x));
  let sheathedUsed = false;
  for (const s of sentences) {
    let m: RegExpExecArray | null;
    if ((m = STANCE_SLOTS.exec(s))) { effects.push({ kind: 'stanceSlots', slots: m[1].toLowerCase() === 'three' ? 3 : 2, item: ownItem }); continue; }
    if ((m = SWITCH.exec(s))) {
      const who = m[1].toLowerCase();
      const named = who === 'this weapon' || who === 'powers using this holy symbol' || ownItem.toLowerCase().startsWith(who);
      if (named) {
        const scope: RetypeScope = { ...(m[3] ? { also: [m[3].toLowerCase()] } : {}), ...(m[4] ? { clock: 'turn' as const } : {}) };
        effects.push({ kind: 'damageRetype', to: m[2].toLowerCase(), item: ownItem, ...(m[4] ? {} : { toggle: true as const }), ...(Object.keys(scope).length ? { scope } : {}) });
        switched = true;
        continue;
      }
    }
    if (SWITCH_BACK.test(s) && (switched || sentences.some(x => SWITCH.test(x)))) continue;
    if (head && s === headSentence) continue;
    if (head && (m = ATTACK_RETYPE.exec(s))) {
      const to = (m[1] ?? m[2]).toLowerCase();
      const scope: RetypeScope = { ...(head[1] ? { kinds: [head[1].toLowerCase() as AttackKind] } : {}), ...(head[2] ? {} : { anyItem: true }), ...(atWill ? {} : { next: true }) };
      effects.push({ kind: 'damageRetype', to, item: ownItem, ...(atWill ? { toggle: true as const } : {}), scope });
      headUsed = true;
      continue;
    }
    if ((m = NEXT_KEYWORD_POWER.exec(s))) { effects.push({ kind: 'damageRetype', to: m[2].toLowerCase(), item: ownItem, scope: { keywords: [m[1].toLowerCase()], anyItem: true, next: true } }); continue; }
    if ((m = NEXT_IMPLEMENT_POWER.exec(s))) { effects.push({ kind: 'damageRetype', to: m[1].toLowerCase(), item: ownItem, scope: { implement: true, anyItem: true, next: true } }); continue; }
    if ((m = NEXT_TWO_KEYWORD_POWER.exec(s))) { effects.push({ kind: 'damageRetype', to: m[3].toLowerCase(), item: ownItem, scope: { keywords: [m[1].toLowerCase(), m[2].toLowerCase()], next: true } }); continue; }
    if ((m = HELD_SWITCH.exec(s))) {
      const kinds = [m[1], m[2]].filter(Boolean).map(k => k.toLowerCase() as AttackKind);
      effects.push({ kind: 'damageRetype', to: m[3].toLowerCase(), item: ownItem, toggle: true, scope: { kinds } });
      switched = true;
      continue;
    }
    if ((m = END_SWITCH.exec(s)) && switched) {
      // 0.8.353 (O-GEAR2): the end is its own control at the printed price (the drawer's End button), not the card again.
      const last = [...effects].reverse().find((e): e is Extract<Effect, { kind: 'damageRetype' }> => e.kind === 'damageRetype' && !!e.toggle);
      if (last) last.scope = { ...(last.scope ?? {}), endAs: m[1].toLowerCase() as 'free' | 'minor' };
      continue;
    }
    if (vsHead && TRIGGER_VS.test(s)) continue;
    if (vsHead && (m = VS_SWAP.exec(s))) { vsTo = DEFENSE_KEY[m[1].toLowerCase()]; continue; }
    if (vsHead && (m = ALL_DAMAGE_FROM_ATTACK.exec(s))) { vsRetype = m[1].toLowerCase(); continue; }
    if (sheathed && SHEATHED_HEAD.test(s)) continue;
    if (sheathed && (m = NEXT_WEAPON_ATTACK.exec(s))) {
      effects.push({ kind: 'damageRetype', to: m[1].toLowerCase(), item: ownItem, scope: { keywords: ['weapon'], anyItem: true, next: true, clock: 'nextTurn' } });
      sheathedUsed = true;
      continue;
    }
    keep.push(s);
  }
  // Ghost Mask: one "next attack" retype that reaches only an attack against the printed defense, and moves it.
  if (vsHead && vsRetype) {
    effects.push({ kind: 'damageRetype', to: vsRetype, item: ownItem, scope: { vs: DEFENSE_KEY[vsHead[1].toLowerCase()], ...(vsTo ? { vsTo } : {}), anyItem: true, next: true } });
    if (triggerLine && TRIGGER_VS.test(triggerLine)) triggerLine = null;
  } else if (vsHead && vsTo) {
    keep.push(`The attack targets ${vsTo === 'ac' ? 'AC' : vsTo === 'fort' ? 'Fortitude' : vsTo === 'ref' ? 'Reflex' : 'Will'} instead.`);
  }
  if (sheathedUsed && triggerLine && SHEATHED_HEAD.test(triggerLine)) triggerLine = null;
  if (!effects.length) return null;
  // The head was the retype's: the card is no longer a triggered card (it is taken before the attack, like the switch).
  if (headUsed && head && triggerLine && ATTACK_TRIGGER.test(triggerLine)) triggerLine = null;
  // A head that answered nothing stays where it was (the grammar reports it).
  if (head && !headUsed && headSentence) keep.unshift(headSentence);
  // A "next attack" card: what else it says rides that attack — never compiled onto the card's user as it stands.
  // 0.8.353 (O-GEAR2): the sentences of a known shape are read — the attack's riders go back to the compiler (`riders`),
  // the standing extra damage and its milestone upgrade become a timed modifier on the user; the rest stays a note.
  const nextCard = effects.some(e => e.kind === 'damageRetype' && e.scope?.next);
  const notes: string[] = [];
  if (sheathedUsed) notes.push("the scabbard's weapon is not tracked: the next weapon attack before the end of your next turn is the one retyped — by hand if you swing another weapon");
  const riders: NonNullable<WeaponItemLift<T>['riders']> = [];
  if (nextCard) {
    const milestone = keep.map(s => MILESTONE_EXTRA.exec(s)).find((m): m is RegExpExecArray => !!m) ?? null;
    let standing: RegExpExecArray | null = null;
    for (const s of keep) {
      let m: RegExpExecArray | null;
      if ((m = RIDE_HIT.exec(s))) { riders.push({ on: 'hit', sentence: capital(m[1]), printed: s }); continue; }
      if ((m = RIDE_ANY.exec(s))) { riders.push({ on: 'any', sentence: capital(m[1]), printed: s }); continue; }
      if (NO_DAMAGE_NO_EXTRA.test(s) && riders.length) continue;
      if (!standing && (m = STANDING_EXTRA.exec(s))) { standing = m; continue; }
      if (milestone && MILESTONE_EXTRA.test(s)) continue;
      // A requirement on the item, not a rider on the attack (the Scabbard's "must have been sheathed … to gain this power").
      if (/^the weapon must have been sheathed\b/i.test(s)) { notes.push(s.replace(/\.$/, '')); continue; }
      notes.push(`${s.replace(/\.$/, '')} (rides the attack the retype covers — by hand)`);
    }
    if (standing) {
      const base = standingExtra(standing, ownItem);
      effects.push(milestone
        ? { kind: 'when', predicate: { kind: 'self.resource', what: 'milestones', min: 1 }, then: [standingExtra(milestone, ownItem)], else: [base] }
        : base);
    } else if (milestone) {
      notes.push(`${milestone[0].replace(/\.$/, '')} (rides the attack the retype covers — by hand)`);
    }
  }
  return { input: { ...p, effectLine: nextCard ? null : (keep.join(' ') || null), triggerLine }, effects, notes, ...(riders.length ? { riders } : {}) };
}

/** The retype types an item's compiled power offers (the drawer's switch): its `damageRetype` effects. */
export function retypeOffers(effects: readonly Effect[]): Array<Extract<Effect, { kind: 'damageRetype' }>> {
  return effects.filter((e): e is Extract<Effect, { kind: 'damageRetype' }> => e.kind === 'damageRetype' && TYPE_RE.test(e.to));
}
