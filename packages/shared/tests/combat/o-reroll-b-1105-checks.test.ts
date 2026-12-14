/**
 * 0.8.351 (lane O-REROLL-B) — skill-check and initiative rerolls (`engine/checkReroll.ts`), compiled from prod text
 * (heroic4e.com/api/entries, read 2026-11-05): Master of Deceit, Arcane Insight, Empathic Read, Historical Revelation,
 * Master Diplomat, Fated Action's skill-check half; Spur to Action, Primal Instinct, Time Link Armor, Orb of Temporal
 * Dissonance.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-reroll-b-1105-checks.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, mba, monster, pc, runner, type Runner } from './harness.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { readCheckHead } from '../../src/combat/rerollDiceText.js';
import type { Effect, PowerDef } from '../../src/combat/types.js';
import { ABIL, FATED, card, feature } from './o-reroll-a-1105-fixtures.js';

const PROD = {
  deceit: { trigger: 'You roll a Bluff check and dislike the result', effect: 'You reroll the Bluff check and must use the second result.' },
  arcane: { trigger: 'You make an Arcana check and dislike the result.', effect: 'Reroll the Arcana check, keeping the better of the two results.' },
  empathic: { trigger: 'An ally fails a Bluff, a Diplomacy, or an Intimidate check', effect: 'The target rerolls the skill check and uses either result.' },
  historical: { trigger: 'An ally within 5 squares of you makes a knowledge check and dislikes the result', effect: 'The target rerolls the knowledge check and uses either result.' },
  diplomat: { trigger: 'You make a Diplomacy check and dislike the result', effect: 'Reroll the Diplomacy check. You decide whether to make the reroll before the DM announces the result. You can use whichever result you prefer.' },
  spur: { trigger: 'You roll initiative', effect: 'Each target can reroll his or her initiative but must use the second result.' },
  primal: 'When you roll initiative at the start of any encounter, one ally within 5 squares of you can reroll his or her initiative.',
  timeLink: 'Power (Daily): No Action. Trigger: You roll initiative and dislike the result. Effect: You reroll initiative but must use the second result.',
  orb: 'Power (Daily): No Action, Close burst 10. Trigger: You roll initiative. Effect: You and each ally in the burst can reroll initiative and choose either result.',
};

const utility = (name: string, t: { trigger: string; effect: string }, action = 'Free Action', extra: Record<string, unknown> = {}): PowerDef =>
  card({ name, actionType: action, triggerLine: t.trigger, effectLine: t.effect, usage: 'Encounter', type: 'Utility', ...extra } as never, 10).def;

function party(opts: { hero?: Parameters<typeof pc>[1]; ally?: Parameters<typeof pc>[1]; dice?: number[]; start?: boolean } = {}): Runner {
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 2, powers: [mba(7, '1d8+4')], ...opts.hero }),
      pc('ally', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 1, powers: [mba(7, '1d8+2')], ...opts.ally }),
      monster('orc', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ],
    options: { autoPlayerReactions: true, autoRolls: { initiative: true } } as never,
  }));
  if (opts.dice) r.d20(...opts.dice);
  if (opts.start !== false) r.start();
  return r;
}
const check = (r: Runner, actorId: string, skill: string, dc: number) => r.do({ type: 'SkillCheck', actorId, skill, dc });

describe('O-REROLL-B — skill-check heads', () => {
  it('reads the prod heads to the failed check with its skills; a check with a purpose stays unread', () => {
    assert.deepEqual(parseTriggerText(PROD.deceit.trigger), { when: 'skillCheckFailed', who: 'self', filter: { skill: ['bluff'] } });
    assert.deepEqual(parseTriggerText(PROD.empathic.trigger), { when: 'skillCheckFailed', who: 'ally', filter: { skill: ['bluff', 'diplomacy', 'intimidate'] } });
    assert.deepEqual(parseTriggerText(PROD.historical.trigger), { when: 'skillCheckFailed', who: 'ally', filter: { skill: ['arcana', 'dungeoneering', 'history', 'nature', 'religion'], range: 5 } });
    assert.deepEqual(readCheckHead('you make a skill check and dislike the result.'), { when: 'skillCheckFailed', who: 'self' });
    assert.deepEqual(readCheckHead('you make a diplomacy check or an intimidate check and dislike the result.')?.filter, { skill: ['diplomacy', 'intimidate'] });
    assert.equal(readCheckHead('you roll an acrobatics check to balance or hop down, and you dislike the result.'), null);
    assert.equal(readCheckHead('you make a skill check to perform a ritual and dislike the result.'), null);
  });
});

describe('O-REROLL-B — a failed check is rerolled at once', () => {
  it('Master of Deceit: a failed Bluff is rerolled, the second result kept; the card is spent', () => {
    const p = utility('Master of Deceit', PROD.deceit);
    assert.deepEqual(p.trigger?.then.effects, [{ kind: 'rerollCheck', keep: 'second' }]);
    const r = party({ hero: { powers: [mba(7, '1d8+4'), p] } });
    r.d20(3, 17);
    const events = check(r, 'hero', 'Bluff', 15);
    const done = ev(events, 'SkillChecked');
    assert.equal(done.natural, 17);
    assert.equal(done.success, true);
    assert.ok(r.at('hero').powers.find(x => x.def.id === p.id)?.expended || r.at('hero').powers.find(x => x.def.id === p.id)?.usedThisEncounter, 'spent');
  });
  it('a success is not answered, and neither is a failure no die could turn', () => {
    const p = utility('Master of Deceit', PROD.deceit);
    const r = party({ hero: { powers: [mba(7, '1d8+4'), p] } });
    r.d20(18);
    assert.equal(evs(check(r, 'hero', 'Bluff', 15), 'TriggerFired').length, 0, 'a success');
    r.d20(3);
    assert.equal(evs(check(r, 'hero', 'Bluff', 40), 'TriggerFired').length, 0, 'DC 40 is out of reach');
  });
  it('Arcane Insight keeps the better; Master Diplomat\'s "whichever result you prefer" too', () => {
    assert.deepEqual(utility('Arcane Insight', PROD.arcane).trigger?.then.effects, [{ kind: 'rerollCheck', keep: 'higher' }]);
    const md = utility('Master Diplomat', PROD.diplomat);
    assert.deepEqual(md.trigger?.then.effects, [{ kind: 'rerollCheck', keep: 'higher' }]);
    const r = party({ hero: { powers: [mba(7, '1d8+4'), md] } });
    r.d20(9, 4);
    assert.equal(ev(check(r, 'hero', 'Diplomacy', 15), 'SkillChecked').natural, 9, 'the better of 9 and 4');
  });
  it('Empathic Read: the ally\'s interrupt rerolls the hero\'s failed Diplomacy, either result', () => {
    const p = utility('Empathic Read', PROD.empathic, 'Immediate Interrupt', { attackType: 'Close burst 5', rangeLine: 'Close burst 5', target: 'The triggering ally in burst' });
    assert.equal(p.trigger?.when, 'skillCheckFailed');
    const r = party({ ally: { powers: [mba(7, '1d8+2'), p] } });
    r.d20(2, 16);
    assert.equal(ev(check(r, 'hero', 'Diplomacy', 15), 'SkillChecked').success, true);
  });
  it('Fated Action: the action point\'s "any single d20 roll" answers a failed check this turn', () => {
    const f = feature('Fated Action', FATED);
    assert.deepEqual(f.notes, [], 'no skill-check note now');
    const r = party({ hero: { triggers: f.triggers }, dice: [19, 5, 2] });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    r.d20(2, 19);
    assert.equal(ev(check(r, 'hero', 'Athletics', 15), 'SkillChecked').success, true);
  });
});

describe('O-REROLL-B — "roll twice and use either result" on a check', () => {
  it('Savage Effort: for the encounter, a failed Athletics check gets a second die, the better kept', () => {
    const p = card({ name: 'Savage Effort', actionType: 'Minor Action', effectLine: 'Until the end of the encounter, whenever you make an Athletics check or an Endurance check, you can roll twice and use either result.', usage: 'Daily', type: 'Utility' } as never, 10).def;
    const r = party({ hero: { powers: [mba(7, '1d8+4'), p] }, dice: [19, 5, 2] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: p.id });
    r.d20(3, 16);
    assert.equal(ev(check(r, 'hero', 'Athletics', 15), 'SkillChecked').natural, 16);
    r.d20(2, 18);
    assert.equal(ev(check(r, 'hero', 'Stealth', 15), 'SkillChecked').natural, 2, 'another skill: one die');
  });
  it("Child of All Races: the feature's check head is read and made the same way", () => {
    const f = feature('Child of All Races', 'You speak Supernal, and you can speak and understand all languages. Whenever you make a Diplomacy check or an Insight check, you roll twice and use either result. In addition, you no longer age.');
    const t = f.triggers.find(x => x.when === 'skillCheckFailed');
    assert.deepEqual(t?.filter, { skill: ['diplomacy', 'insight'] });
    assert.deepEqual(t?.then.effects, [{ kind: 'rerollCheck', keep: 'higher' }]);
  });
});

describe('O-REROLL-B — initiative rerolls before the first turn', () => {
  it('Spur to Action: a die under 10 is rolled again for each target, and the order is sorted again', () => {
    const p = card({ name: 'Spur to Action', actionType: 'No Action', attackType: 'Close burst 10', rangeLine: 'Close burst 10', target: 'You and each ally in burst', triggerLine: PROD.spur.trigger, effectLine: PROD.spur.effect, usage: 'Daily', type: 'Utility' }, 10).def;
    assert.equal(p.trigger?.when, 'startOfEncounter');
    // Initiative: hero 15 + 2, ally 3 + 1, orc 12 + 0; the ally's 3 is rerolled → 18 + 1 = 19, first in the order.
    const r = party({ hero: { powers: [mba(7, '1d8+4'), p] }, dice: [15, 3, 12, 18] });
    assert.equal(r.state.initiative.ally, 19);
    assert.equal(r.state.initiative.hero, 17, 'a 15 is kept');
    assert.equal(r.state.order[0], 'ally');
  });
  it('Primal Instinct: one ally within 5 — the lowest die', () => {
    const f = feature('Primal Instinct', PROD.primal, 'feat');
    assert.equal(f.verdict, 'automated');
    const r = party({ hero: { triggers: f.triggers }, dice: [15, 2, 12, 11] });
    assert.equal(r.state.initiative.ally, 12, "the ally's 2 → 11 + 1");
  });
  it('Time Link Armor: "dislike the result" is the start of the fight; the user\'s low die is rerolled', () => {
    const c = compileItem({ id: 'tla', name: 'Time Link Armor', fields: { Power: PROD.timeLink }, enhancement: 1, level: 5, slot: 'Armor', category: 'item', hasBuilderRules: false } as never, { level: 5, abilities: ABIL, weaponDieExpr: '1d8' } as never);
    const p = c.powers.map(x => (x as { def?: PowerDef }).def ?? (x as unknown as PowerDef))[0];
    assert.equal(p.trigger?.when, 'startOfEncounter');
    const r = party({ hero: { powers: [mba(7, '1d8+4'), p] }, dice: [4, 9, 12, 16] });
    assert.equal(r.state.initiative.hero, 18);
  });
  // 0.8.353 (O-LEADERS2, moved on purpose): the usage line's "No Action, Close burst 10" is read now (leaderGrammar1106
  // `rewriteLeaderItemInput`), so the allies' half is made too — it was by hand.
  it("Orb of Temporal Dissonance: the user's own reroll is made, and now the allies' in the burst (10) too", () => {
    const c = compileItem({ id: 'otd', name: 'Orb of Temporal Dissonance', fields: { Power: PROD.orb }, enhancement: 3, level: 13, slot: 'Off-hand', category: 'item', hasBuilderRules: false } as never, { level: 13, abilities: ABIL, weaponDieExpr: '1d8' } as never);
    const p = c.powers.map(x => (x as { def?: PowerDef }).def ?? (x as unknown as PowerDef))[0];
    const fx = (p.effect?.length ? p.effect : p.trigger?.then.effects ?? []).filter((e): e is Extract<Effect, { kind: 'rerollInitiative' }> => e.kind === 'rerollInitiative');
    assert.deepEqual(fx.map(e => [e.who, e.keep]), [['self', 'higher'], ['eachAllyInArea', 'higher']]);
    assert.ok(!c.lines.some(l => l.verdict === 'noted' && /allies' initiative reroll is not automated/.test(l.note ?? l.text)));
    const r = party({ hero: { powers: [mba(7, '1d8+4'), p] }, dice: [5, 6, 2, 14, 11] });
    assert.equal(r.state.initiative.hero, 16, 'hero 5 → 14 kept');
    assert.equal(r.state.initiative.ally, 12, 'the ally 6 → 11 kept');
  });
});
