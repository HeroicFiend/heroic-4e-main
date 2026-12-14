/**
 * 0.8.351 (lane O-REROLL-A) — shared fixtures of the O-REROLL-A engine tests (prod card text, read 2026-11-05 from
 * heroic4e.com/api/entries; a table of a hero, an ally and an orc). Not a test file itself.
 */
import { encounter, evs, mba, monster, pc, power, runner, type Runner } from './harness.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { Effect, EncounterEvent, GrantUse, Modifier, PowerDef, TriggerDef } from '../../src/combat/types.js';

// ── Prod text ─────────────────────────────────────────────────────────────

export const ABIL = { str: 16, con: 14, dex: 18, int: 12, wis: 16, cha: 10 };
export function feature(name: string, text: string, kind: 'classFeature' | 'feat' | 'itemProperty' = 'classFeature'): { triggers: TriggerDef[]; modifiers: Modifier[]; verdict: string; notes: string[] } {
  const c = compileFeature({ id: name, name, kind, text }, { level: 20, abilities: ABIL } as never);
  return { triggers: c.triggers, modifiers: c.modifiers, verdict: c.verdict, notes: c.notAutomated };
}
export function card(over: Partial<PcPowerInput> & { name: string }, level = 20): { def: PowerDef; notes: string[] } {
  const input = {
    id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, usage: over.usage ?? 'Encounter', usageRaw: over.usage ?? 'Encounter',
    actionType: over.actionType ?? 'Standard Action', attackType: over.attackType ?? 'Personal', rangeLine: over.rangeLine ?? over.attackType ?? 'Personal',
    keywords: over.keywords ?? [], className: over.className ?? null, level: over.level ?? level, target: over.target ?? null,
    attackLine: over.attackLine ?? null, hitLine: over.hitLine ?? null, missLine: null, effectLine: over.effectLine ?? null, triggerLine: over.triggerLine ?? null,
    specialLine: null, requirementLine: null, sustainLine: null, computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: over.type ?? 'Attack',
  } as PcPowerInput;
  const c = compilePcPower(input, { level, abilities: ABIL, weaponDieExpr: '1d8' } as never);
  return { def: c.def, notes: c.notAutomated };
}
export const grantsOf = (list: readonly Effect[] | undefined): Array<Extract<Effect, { kind: 'grantTrigger' }>> => (list ?? []).filter((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger');

export const GUIDED = "When you spend an action point to take an extra action, you can reroll your next attack roll that misses before the end of your turn.";
export const KEEPERS = "When you spend an action point to take an extra action, you can also reroll the next attack you make that misses before the end of your turn, and you must use the second roll.";
export const EDUCATED = "When you spend an action point to take an extra action, you can also reroll the next attack roll you make that misses before the end of your next turn.";
export const HUNTERS = "When you spend an action point to make an attack, you can reroll each attack roll you make before the end of yoru turn, and you must use the second roll each time.";
export const PRECISE = "When you spend an action point to make an attack, you can reroll one or two attack rolls (but must use the new result).";
export const EXCELLENCE = "Whenever you spend an action point to make an attack, you can reroll one attack roll of that attack that misses. You must use the second result.";
export const FATED = "When you spend an action point to take an extra action, you can reroll any single d20 roll you make this turn.";
export const FELLING = "You can spend an action point as a free action to allow an ally who can see and hear you to reroll an attack roll.";
export const RUTHLESS = "You can spend an action point to reroll any attack roll against a humanoid target designated as your quarry, instead of taking an extra action.";
export const SERENE_WILL = "If you miss with an attack roll for an attack that targets Will, you can reroll the attack roll and must use the second result. If this attack does not deal damage, you gain a +2 power bonus to the reroll.";
export const WILD_ELF_LUCK = "When you use your elven accuracy power, you gain a +1d4 bonus to the reroll.";
export const BOWSTRING = "When you use your elven accuracy racial power while you have a drow or eladrin ally within 10 squares of you, you gain a +2 bonus to the reroll.";
export const KUKULKAN = "Whenever you reroll an attack roll, a skill check, or an ability check, you gain a +2 power bonus to the reroll.";
export const SERPENT = "Any creature that scores a critical hit against you must make the attack roll again with a –5 penalty. If the second attack roll would hit, the attack is indeed a critical hit. Otherwise, the critical hit becomes a normal hit, and you can spend a healing surge as a free action.";
export const ALLIED_ACCURACY_EFFECT = 'Choose an ally within 5 squares of you. That ally can reroll his or her next attack roll against the target before the end of your next turn but must use the second roll.';
export const SECOND_CHANCES_HIT = '2d8 + Charisma modifier psychic damage. Each ally within 3 squares of the target can reroll one attack roll before the start of your next turn.';
export const FERAL_ACCURACY = 'Until the end of your next turn, you can reroll any melee or close attack that misses, and you must use the second roll.';
export const ACCURSED_SHROUD = "You place your Warlock's Curse upon the target. In addition, it must reroll any successful attack it makes while affected by your curse and take the new result.";
export const EYE_OF_IOUN = 'At any one time until the end of the encounter, you can force the target you hit to reroll an attack roll made against you. It must use the new result.';
export const SIX_FINGERS = 'Reroll the triggering roll and use the second result. Once before the end of the encounter, you can use a free action to force an enemy within 10 squares of you that you can see to reroll an attack roll (before damage is rolled) and use the second result.';

// ── Fixtures ──────────────────────────────────────────────────────────────

/** A hero (+7 vs AC 17) beside an orc; `ally` beside both. */
export function table(opts: { hero?: Parameters<typeof pc>[1]; ally?: Parameters<typeof pc>[1]; orc?: Parameters<typeof monster>[1]; seats?: boolean } = {}): Runner {
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(7, '1d8+4')], ...(opts.seats ? { controller: 'player:u1' } : {}), ...opts.hero }),
      pc('ally', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 10, powers: [mba(7, '1d8+2')], ...(opts.seats ? { controller: 'player:u2' } : {}), ...opts.ally }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, ...opts.orc }),
    ],
    options: { autoPlayerReactions: !opts.seats },
  }));
  r.start();
  return r;
}
export const swing = (r: Runner, actorId = 'hero', powerId?: string): EncounterEvent[] => r.do({ type: 'Attack', actorId, powerId: powerId ?? r.at(actorId).powers[0].def.id, targetIds: ['orc'] });
export const rerolled = (events: EncounterEvent[]): boolean => evs(events, 'AttackResolved').some(a => a.rerolled === true);
export const grantConds = (r: Runner, id: string) => r.at(id).conditions.filter(c => !!c.data?.grant);

/** A power whose use grants the holder a reroll trigger with the given spend rule (the generic shape). */
export function granting(use: GrantUse, duration: Extract<Effect, { kind: 'grantTrigger' }>['duration'] = 'thisTurn', trig: Partial<TriggerDef> = {}): PowerDef {
  return power({
    id: 'pw-grant', name: 'Test Grant', action: 'minor', usage: { kind: 'atWill' }, kind: 'utility', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: [{ kind: 'grantTrigger', who: 'self', duration, grant: use, trigger: { when: 'missed', who: 'self', then: { effects: [{ kind: 'rerollAttack' }] }, actionCost: 'none', auto: true, label: 'Test Grant', feature: 'testGrant', ...trig } }],
  });
}

