/**
 * 0.8.353 — lane O-LEADERS2 (the O-LEADERS by-hand / not-reached list, Nov 6): the compile-side readers, kept in one module
 * so the merge of many lanes is an import union. Hooked from compileFeature.ts (the whole-feature reader and the after-compile
 * fix-ups), compileItemPower.ts (the item power's input before the compile and its card after) and effectText.ts (the
 * sentences lifted before the clause grammar). Pinned by packages/shared/tests/combat/o-leaders2-1106.test.ts against the
 * prod text each reader was written from (ids in the test file's header). The runtime halves: engine/leaderUses1106.ts and
 * engine/standingUses1106.ts.
 */
import type { AbilityKey, DurationShorthand, Effect, EffectWho, PowerDef, TriggerDef } from './types.js';
import type { PcPowerInput } from './compilePcPower.js';

const camelKey = (name: string): string => {
  const words = name.toLowerCase().replace(/[^a-z0-9 ]+/g, '').trim().split(/\s+/).filter(Boolean);
  return words.map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1))).join('');
};
const ABILITY: Record<string, AbilityKey> = { strength: 'str', constitution: 'con', dexterity: 'dex', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
const flat = (t: string): string => t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** "your healing word power", "one of your Channel Divinity powers", "your Channel Divinity class feature", "majestic word"
 *  → the name the engine's `extraUse` looks for ("healing word", "channel divinity", "majestic word"). */
export function extraUseTarget(words: string): string {
  return words.toLowerCase()
    .replace(/^one of\s+/, '')
    .replace(/^(?:an?|one|the)\s+/, '')
    .replace(/^(?:your|his or her|the)\s+/, '')
    .replace(/\s+(?:class feature|powers?)$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const extraUse = (words: string, who: EffectWho = 'self'): Effect => ({ kind: 'extraUse', power: extraUseTarget(words), scope: 'encounter', who });

export interface WholeFeature1106 {
  triggers: TriggerDef[];
  features: string[];
  automated: string[];
  noted: string[];
  /** Clauses with no play effect (a builder rule), each with its residual family. */
  residual?: Array<{ text: string; family: 'none.builderGrant' | 'none.outOfCombat' }>;
}

/**
 * The whole-feature readers of this lane, run before O-LEADERS' (`leaderWholeFeature`). Null for any other text.
 *
 * Uses per encounter that stand:
 *   Epic Recovery (feat): "You can use your second wind twice per encounter." → `secondWindTwice`.
 *   Glorious Channeler (feat): "Twice per encounter, you can use a Channel Divinity power, but not the same power twice." →
 *     the pool holds 2, a card once used is shut (`channelDivinityTwice`, `channelDivinityDistinct`).
 *   Manifest the Divine (class feature): "You can use each of your Channel Divinity powers once per encounter. In addition,
 *     you can select any Channel Divinity feat, even if you do not worship the required god." → `manifestTheDivine` (each
 *     card its own use); the feat half is the builder's.
 *   Artificer's Belt (property): "You can use your Healing Infusion class feature twice in the same round." →
 *     `healingInfusionTwicePerRound`.
 * Event-driven extra uses ("you gain an extra use of <power> … this encounter", on an event the engine already emits):
 *   Renewing Action / Unveiled Action — the action point spent for an extra action (`spendActionPoint`);
 *   Righteous Action — the action point's attack hits (`hit` + `apAttack`), or misses every target (`missedAll` + `apAttack`:
 *     one ally within 5 regains level + Charisma and can shift 1);
 *   Gambler's Word — once per encounter on a critical hit (`crit`);
 *   Implacable Mettle — the target of divine mettle fails the granted saving throw (`saveFailed` + `grantedSaveOf`);
 *   Untiring Virtue — a milestone (`milestoneUse:<names>`, read where the milestone is reached; "for today").
 * Initiative:
 *   Lucky Start — the first attack roll of the encounter rolls twice when the initiative is the highest
 *     (`startOfEncounter` + `initiativeHighest` → a one-use `rollTwice`);
 *   Sense Threat — the Perception check for initiative and the allies' +2 (`senseThreat`, read where initiative is rolled).
 * Still by hand (noted): Spiritual Guidance (an action point spent INSTEAD of an extra action — no such spend exists on the
 * bar), Spare Infusion (the price is the half-elf Dilettante power, which the seat does not mark).
 */
export function leaderWholeFeature1106(text: string, label: string, level = 1): WholeFeature1106 | null {
  const s = flat(text);
  const key = camelKey(label);
  // ── standing uses ──
  if (/^you can use your second wind twice per encounter\.?$/i.test(s)) {
    return { triggers: [], features: ['secondWindTwice'], automated: [`${label}: second wind twice per encounter`], noted: [] };
  }
  if (/^twice per encounter, you can use a channel divinity power, but not the same power twice\.?$/i.test(s)) {
    return { triggers: [], features: ['channelDivinityTwice', 'channelDivinityDistinct'], automated: [`${label}: two Channel Divinity uses per encounter, never the same power twice`], noted: [] };
  }
  {
    const m = /^you can use each of your channel divinity powers once per encounter\.(?:\s*(in addition, you can select any channel divinity feat[^.]*\.?))?$/i.exec(s);
    if (m) return {
      triggers: [], features: ['manifestTheDivine'], automated: [`${label}: each Channel Divinity power once per encounter (no shared use)`], noted: [],
      ...(m[1] ? { residual: [{ text: m[1], family: 'none.builderGrant' as const }] } : {}),
    };
  }
  if (/^you can use your healing infusion class feature twice in the same round\.?$/i.test(s)) {
    return { triggers: [], features: ['healingInfusionTwicePerRound'], automated: [`${label}: Healing Infusion twice in the same round`], noted: [] };
  }
  // ── event-driven extra uses ──
  {
    const m = /^when you spend an action point to take an extra action, you (?:also )?gain (?:an?|one) (?:extra|additional) use of (.+?) (?:for|during) (?:this|the) encounter\.?$/i.exec(s);
    if (m) return {
      triggers: [{ when: 'spendActionPoint', who: 'self', actionCost: 'none', auto: true, label, feature: key, then: { effects: [extraUse(m[1])] } }],
      features: [], automated: [`${label}: spending an action point for an extra action gives one more use of ${extraUseTarget(m[1])} this encounter`], noted: [],
    };
  }
  {
    const m = /^whenever you spend an action point to make an extra attack and you hit with this attack, you gain (?:an?|one) (?:extra|additional) use of (.+?) for (?:the|this) encounter\. if your attack misses, one ally within (\d+) squares of you who can see you regains hit points equal to your level \+ your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier and can shift (\d+) squares? as a free action\.?$/i.exec(s);
    if (m) {
      const within = `oneAllyWithin${m[2]}` as EffectWho;
      return {
        triggers: [
          { when: 'hit', who: 'self', filter: { apAttack: true, oncePerAttack: true }, actionCost: 'none', auto: true, label, feature: key, then: { effects: [extraUse(m[1])] } },
          // The healed ally and the shifted ally are one pick (`choose`'s target rebinds the pair).
          { when: 'missedAll', who: 'self', filter: { apAttack: true }, actionCost: 'none', auto: true, label: `${label} (miss)`, feature: `${key}Miss`, then: { effects: [
            { kind: 'choose', who: within, asTarget: true, then: [
              { kind: 'heal', amount: level, ability: ABILITY[m[3].toLowerCase()], who: 'target' },
              { kind: 'shift', squares: parseInt(m[4], 10), optional: true, who: 'target' },
            ] } as Effect,
          ] } },
        ],
        features: [],
        automated: [
          `${label}: the action point's attack hits → one more use of ${extraUseTarget(m[1])} this encounter`,
          `${label}: it misses every target → one ally within ${m[2]} squares regains your level + ${m[3]} modifier and can shift ${m[4]} (the ally's seat picks the square)`,
        ],
        noted: [],
      };
    }
  }
  {
    const m = /^once per encounter, when you score a critical hit, you gain (?:an?|one) (?:extra|additional) use of (.+?) (?:for|during) (?:this|the) encounter\.?$/i.exec(s);
    if (m) return {
      triggers: [{ when: 'crit', who: 'self', filter: { oncePerEncounter: true }, actionCost: 'none', auto: true, label, feature: key, then: { effects: [extraUse(m[1])] } }],
      features: [], automated: [`${label}: once per encounter, a critical hit gives one more use of ${extraUseTarget(m[1])}`], noted: [],
    };
  }
  {
    const m = /^if the target of ([a-z' ]+?) fails the granted saving throw, you gain (?:an?|one) (?:extra|additional) use of (.+?) (?:for |during )?this encounter, and the target gains a \+(\d+) bonus to all defenses until the end of its next turn\.?$/i.exec(s);
    if (m) return {
      triggers: [{ when: 'saveFailed', who: 'self', filter: { grantedSaveOf: [m[1].toLowerCase()] }, actionCost: 'none', auto: true, label, feature: key, then: { effects: [
        extraUse(m[2]),
        { kind: 'defenseBonus', value: parseInt(m[3], 10), which: 'all', duration: 'eotnt', who: 'triggering', bonusType: 'untyped' } as Effect,
      ] } }],
      features: [], automated: [`${label}: the target of ${m[1]} failing its saving throw gives one more use of ${extraUseTarget(m[2])} and the target +${m[3]} to all defenses until the end of its next turn`], noted: [],
    };
  }
  {
    const m = /^whenever you reach a milestone, you gain (?:an?|one) additional use of (?:your )?(.+?) powers? for today\.?$/i.exec(s);
    if (m) {
      const names = m[1].split(/\s*,\s*(?:or\s+)?|\s+or\s+/i).map(x => extraUseTarget(x)).filter(Boolean);
      return { triggers: [], features: [`milestoneUse:${names.join('|')}`], automated: [`${label}: each milestone gives one more use today of ${names.join(', ')} (the first of them on the bar)`], noted: [] };
    }
  }
  if (/^instead of spending an action point to take an extra action, you can spend an action point to regain the use of an encounter power that has the radiant keyword, or you can gain an extra use of your channel divinity class feature\.?$/i.test(s)) {
    return { triggers: [], features: [], automated: [], noted: [`${label}: an action point spent instead of an extra action (regain a radiant encounter power, or one more Channel Divinity use) — not on the bar; by hand`] };
  }
  if (/^once per day, you can expend your half-elf dilettante power as a free action to use a healing infusion power one extra time during the encounter\.?$/i.test(s)) {
    return { triggers: [], features: [], automated: [], noted: [`${label}: one more Healing Infusion paid with your Dilettante power — the seat does not know which power is the Dilettante pick; by hand`] };
  }
  // ── initiative ──
  // Centered Intuition: "When you roll initiative, you can roll twice and use either result. If you roll the same number both
  // times, you gain a +5 bonus to your initiative check." — the roll-twice answer (read where initiative is rolled since
  // 0.8.351) and the doubles bonus (`initiativeDoubles:N`, turns.ts rollInitiative).
  {
    const m = /^when you roll initiative, you can roll twice and use either result\. if you roll the same number both times, you gain a \+(\d+) bonus to your initiative check\.?$/i.exec(s);
    if (m) return {
      triggers: [{ when: 'startOfEncounter', who: 'self', then: { effects: [{ kind: 'rollTwice' }] }, actionCost: 'none', auto: true, label, feature: key }],
      features: [`initiativeDoubles:${m[1]}`], automated: [`${label}: initiative rolled twice, the higher kept; the same number on both dice adds +${m[1]}`], noted: [],
    };
  }
  if (/^if your initiative is the highest of any combatant's at the start of an encounter, when you make your first attack roll of the encounter you can roll twice and use either result\.?$/i.test(s)) {
    return {
      triggers: [{ when: 'startOfEncounter', who: 'self', filter: { initiativeHighest: true }, actionCost: 'none', auto: true, label, feature: key, then: { effects: [
        { kind: 'modifier', modifier: { source: label, applies: 'rollTwice', type: 'untyped', value: 1 }, duration: 'encounter', who: 'self', oneUse: true } as Effect,
      ] } }],
      features: [], automated: [`${label}: with the highest initiative as the fight begins (ties count), the first attack roll of the encounter is rolled twice, the higher kept`], noted: [],
    };
  }
  if (/^when you roll initiative, you can make a perception check and use its result for your initiative check\. when you do so, allies within 10 squares of you who have a lower initiative than yours gain a \+2 racial bonus to their initiative\.(?:\s*this benefit replaces [a-z' ]+\.?)?$/i.test(s)) {
    const replaces = /this benefit replaces ([a-z' ]+)\.?$/i.exec(s);
    return {
      triggers: [], features: ['senseThreat'],
      automated: [`${label}: the Perception check is rolled with initiative and used when higher; allies within 10 squares with a lower initiative then gain +2`], noted: [],
      ...(replaces ? { residual: [{ text: `This benefit replaces ${replaces[1]}.`, family: 'none.builderGrant' as const }] } : {}),
    };
  }
  return null;
}

/**
 * After-compile fix-ups of a compiled feature (compileFeature's one exit): Helm of Able Defense — "At the start of each
 * encounter, you gain a +2 bonus to all defenses until you take damage for the first time after the end of your first turn
 * (not including a surprise round)." The clock had ended at the FIRST damage; it is held to damage after the owner's first
 * turn (`afterOwnFirstTurn`). Returns the notes it cleared.
 */
export function fixLeaderFeature1106(text: string, triggers: TriggerDef[]): { cleared: (note: string) => boolean } {
  const s = flat(text);
  if (/\buntil you take damage for the first time after the end of your first turn\b/i.test(s)) {
    let n = 0;
    for (const t of triggers) {
      if (t.when !== 'startOfEncounter') continue;
      for (const e of t.then.effects ?? []) {
        const d = (e as { duration?: unknown }).duration as { kind?: string; trigger?: TriggerDef['filter'] extends infer _ ? { when: string; filter?: Record<string, unknown> } : never } | undefined;
        if (d && typeof d === 'object' && d.kind === 'untilTrigger' && d.trigger?.when === 'takesDamage') {
          d.trigger.filter = { ...(d.trigger.filter ?? {}), afterOwnFirstTurn: true };
          n += 1;
        }
      }
    }
    if (n) return { cleared: (note: string) => /\bafter the end of (?:your|the) first turn\b|\bnot including a surprise round\b|\bfor the first time\b/i.test(note) };
  }
  return { cleared: () => false };
}

// ── Item powers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The item power's input before the compile (compileItemPower, beside readers/items-1103 `rewriteItemPowerInput`):
 *   Rod of Divinity — "Trigger: hit with a divine attack power using this rod." (no subject) → "You hit with …"; "You gain one
 *     extra use of your Channel Divinity class feature during this encounter." → the extra-use sentence the grammar reads.
 *   Orb of Temporal Dissonance — "No Action, Close burst 10" on the usage line: the burst the allies' reroll reaches.
 *   Horn of Baldagyr — "a +2 power bonus to attack rolls on his or her first turn during the encounter": until the end of
 *     each one's next turn (the bonus lands at the initiative roll, before anyone's first turn).
 */
export function rewriteLeaderItemInput(input: PcPowerInput, blockText: string): void {
  if (input.triggerLine && /^hit with an? ([a-z]+ )?attack(?: power)? using this (rod|staff|wand|orb|holy symbol|weapon|implement)\.?$/i.test(input.triggerLine.trim())) {
    input.triggerLine = `You ${input.triggerLine.trim().replace(/^hit/i, 'hit')}`;
  }
  if (input.effectLine) {
    input.effectLine = input.effectLine.replace(/\bYou gain one extra use of your Channel Divinity class feature during this encounter\.?/i, 'Gain one additional use of Channel Divinity for this encounter.');
    input.effectLine = input.effectLine.replace(/^(You and each ally within \d+ squares of you) gain (an? \+\d+ [a-z]+ bonus to initiative checks) and an? \+(\d+) power bonus to attack rolls on his or her first turn during the encounter\.?$/i,
      (_all: string, subj: string, init: string, n: string) => `${subj} gain ${init}. ${subj} gain a +${n} power bonus to attack rolls until the end of his or her next turn.`);
  }
  const burst = /\bNo Action,\s*Close burst (\d+)\b/i.exec(blockText);
  if (burst && !input.rangeLine && !input.attackType) { input.attackType = 'Close burst'; input.rangeLine = `Close burst ${burst[1]}`; }
}

/**
 * The item power's card after the compile:
 *   Star of Corellon — "Gain an additional use of your healing word power or your Channel Divinity class feature for this
 *     encounter": the extra-use reader took the two names as one; it is a pick of the two (`choose`).
 *   Champion's Hauberk — "You expend a use of your healing word power to use your Channel Divinity class feature an additional
 *     time during this encounter. You can't use the same Channel Divinity power twice in the same encounter.": one more
 *     Channel Divinity use paid with a Healing Word use (`payWith`), the cards already used shut (`distinct`).
 *   Artificer's Belt — "Trigger: You use your Healing Infusion class feature on an ally. Effect: The ally gains one additional
 *     use of a magic item daily power.": the ally the infusion went to gets one more item daily use.
 *   Staff of the Discerning Watcher — "You and each ally within 5 squares of you can take 10 on the initiative check.": a 10
 *     in place of each one's initiative die when the die was lower (`rerollInitiative keep 'take10'`).
 * Returns the notes it cleared.
 */
export function finishLeaderItemPower(def: PowerDef, input: PcPowerInput): { cleared: (note: string) => boolean } {
  const eff = flat(input.effectLine ?? '');
  const set = (effects: Effect[]): void => {
    def.effect = effects;
    if (def.trigger) def.trigger = { ...def.trigger, then: { ...def.trigger.then, effects: [...effects] } };
  };
  let m = /\bGain an additional use of your ([a-z' ]+?) power or your ([a-z' ]+?) class feature for this encounter\.?/i.exec(eff);
  if (m) {
    set([{ kind: 'choose', who: 'self', then: [], options: [
      { label: `One more use of ${m[1]}`, then: [extraUse(m[1])] },
      { label: `One more use of ${m[2]}`, then: [extraUse(m[2])] },
    ] } as Effect]);
    return { cleared: n => /\bor your\b|\bclass feature\b/i.test(n) };
  }
  m = /\bYou expend a use of your ([a-z' ]+?) power to use your ([a-z' ]+?) class feature an additional time during this encounter\.\s*You can't use the same \2 power twice in the same encounter\.?/i.exec(eff);
  if (m) {
    set([{ ...extraUse(m[2]), payWith: extraUseTarget(m[1]), distinct: true } as Effect]);
    return { cleared: n => /\bexpend a use\b|\bsame channel divinity power twice\b/i.test(n) };
  }
  if (/^The ally gains one additional use of a magic item daily power\.?$/i.test(eff) && def.trigger?.when === 'usedPower') {
    set([{ kind: 'extraUse', power: 'magic item daily', scope: 'day', who: 'triggering' }]);
    return { cleared: n => /\bmagic item daily power\b/i.test(n) };
  }
  m = /^You and each ally within (\d+) squares of you can take 10 on the initiative check\.?$/i.exec(eff);
  if (m && def.trigger?.when === 'startOfEncounter') {
    set([
      { kind: 'rerollInitiative', keep: 'take10', who: 'self' },
      { kind: 'rerollInitiative', keep: 'take10', who: 'eachAllyInArea', within: parseInt(m[1], 10) } as Effect,
    ]);
    return { cleared: n => /\btake 10\b/i.test(n) };
  }
  return { cleared: () => false };
}

// ── Power lines (the parseEffectText pre-pass) ────────────────────────────────────────────────────────────────────────

/**
 * Sentences of a power's Effect line read whole, before the clause grammar:
 *   Holy Ardor (Avenger Attack 9): "Whenever the target takes this ongoing damage, you gain a power bonus to your next damage
 *     roll made before the end of your next turn against your oath of enmity target. The bonus equals your Wisdom modifier."
 *     → a trigger the user holds for the encounter (the target's ongoing tick of the user's own ongoing damage) granting a
 *     one-use power bonus to damage against the oath target, until the end of the user's next turn — the next-roll grant.
 *   "You and each of your allies gain a +N <type> bonus to initiative checks for this encounter." (Improvise Ambush) → the
 *     user AND every ally (the subject reader had read "you" alone).
 */
export function liftLeaderLines1106(text: string, label: string): { rest: string; effects: Effect[] } {
  const effects: Effect[] = [];
  let rest = text;
  // (the power compiler may already have folded "The bonus equals your Wisdom modifier" into "a +4 power bonus")
  rest = rest.replace(/\bWhenever the target takes this ongoing damage, you gain an? (?:\+(\d+) )?(power|item|untyped)? ?bonus to your next damage roll (?:made )?before the end of your next turn(?: against (?:your )?(oath of enmity target|quarry|cursed enemy))?(?:\.\s*The bonus equals your (Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma) modifier)?\.?/i,
    (all: string, n: string | undefined, type: string | undefined, against: string | undefined, ability: string | undefined) => {
      if (!n && !ability) return all;
      const which = !against ? null : /oath/i.test(against) ? 'oath' : /quarry/i.test(against) ? 'quarry' : 'curse';
      const bonus: Effect = {
        kind: 'modifier', modifier: { source: label, applies: 'damage', type: (type?.toLowerCase() ?? 'untyped') as 'power', value: n ? parseInt(n, 10) : 0, ...(which ? { predicate: { kind: 'target.designated', which } } : {}) },
        duration: 'eont' as DurationShorthand, who: 'self', oneUse: true, ...(ability && !n ? { ability: ABILITY[ability.toLowerCase()] } : {}),
      } as Effect;
      effects.push({
        kind: 'grantTrigger', who: 'self', duration: 'encounter',
        trigger: { when: 'takesDamage', who: 'enemy', filter: { onlySubject: 'target', ongoingOnly: true }, actionCost: 'none', auto: true, label: `${label} (the ongoing damage)`, feature: `${camelKey(label)}Ongoing`, then: { effects: [bonus] } },
      } as Effect);
      return ' ';
    });
  rest = rest.replace(/\bYou and each of your allies gain an? \+(\d+) (power|item|untyped|racial|feat|enhancement)? ?bonus to initiative(?: checks)?(?: for (?:this|the) encounter)?\.?/i,
    (_all, n: string, type: string | undefined) => {
      for (const who of ['self', 'eachAlly'] as const) {
        effects.push({ kind: 'modifier', modifier: { source: label, applies: 'initiative', type: (type?.toLowerCase() ?? 'untyped') as 'power', value: parseInt(n, 10) }, duration: 'encounter', who } as Effect);
      }
      return ' ';
    });
  return { rest, effects };
}
