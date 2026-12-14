/**
 * 0.8.351 — lane O-GRAMMAR-B item 3: "must be active" windows. A parent card that opens a window for its child ("Until the
 * end of your next turn, you can use the Echoing Boom Attack power") and enters no stance and places nothing used to be
 * judged only "not used yet" (D-GRAMMAR 0.8.348); once spent, the child was the seat's call for the rest of the day. The
 * window is now kept on the user as a marker while it is open, and the child is refused once it has closed.
 *
 * Cards, read from prod 2026-11-05 (heroic4e.com/api/entries/<id>):
 *  - Wail of Anguish (ID_FMP_POWER_2977, Daily, Minor Action, Personal): Effect "Until the end of your next turn, you can use
 *    the Wail of Anguish Attack power." Sustain Minor "The effect persists."
 *    Wail of Anguish Attack (ID_FMP_POWER_7336): Requirement "The Wail of Anguish power must be active to use this power."
 *  - Rune of Judgment's Levy (ID_FMP_POWER_11413, Daily, Standard, Melee weapon): Effect "You mark the target until the end
 *    of the encounter. Until the mark ends, you can use the Judgment's Levy Attack power against the target."
 *    Judgment's Levy Attack (ID_FMP_POWER_11414): Requirement "The power Rune of Judgment's Levy must be active in order to
 *    use this power."
 *  - Infernal Transformation (ID_FMP_POWER_13685, Daily, Minor, Personal): Effect "Until the end of the encounter, you gain
 *    both immunity to fire and a +4 power bonus to the damage rolls of melee attacks. In addition, you can use the
 *    secondary power once per round."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-b-1105-windows.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner } from './harness.js';
import { evalPredicate } from '../../src/combat/modifiers.js';
import { childCardPointer, compilePcPower } from '../../src/combat/compilePcPower.js';
import type { PowerDef } from '../../src/combat/index.js';
import { ABILITIES, inputOf, type Printed } from './d-grammar-1103-kit.js';

/** The kit's input, with the Sustain line as the sheet builds it ("Sustain Minor: …", heroSetup.ts). */
function card(f: Printed, sustain?: string, level = 11): { def: PowerDef; notAutomated: string[] } {
  const cp = compilePcPower({ ...inputOf(f), sustainLine: sustain ?? null }, { level, abilities: ABILITIES, weaponDieExpr: '1d8', enduranceTrained: false });
  return { def: cp.def as PowerDef, notAutomated: cp.notAutomated ?? [] };
}

const WAIL = card({
  id: 'ID_FMP_POWER_2977', name: 'Wail of Anguish', usage: 'Daily', action: 'Minor Action', attackType: 'Personal', keywords: 'Arcane',
  Effect: 'Until the end of your next turn, you can use the Wail of Anguish Attack power.',
}, 'Sustain Minor: The effect persists.');
const WAIL_ATTACK = card({
  id: 'ID_FMP_POWER_7336', name: 'Wail of Anguish Attack', usage: 'At-Will', action: 'Opportunity Action', attackType: 'Close burst 3', keywords: 'Arcane',
  Trigger: 'An enemy starts its turn within 3 squares of you', Target: 'The triggering enemy in burst', Attack: 'Charisma vs. Will',
  Hit: 'Charisma modifier damage, and the target cannot shift until the end of your next turn.',
  Requirement: 'The Wail of Anguish power must be active to use this power.',
}).def;
const LEVY = card({
  id: 'ID_FMP_POWER_11413', name: "Rune of Judgment's Levy", usage: 'Daily', action: 'Standard action', attackType: 'Melee weapon', keywords: 'Divine, Weapon',
  Target: 'One creature', Attack: 'Strength vs. Reflex', Hit: '2[W] + Strength modifier damage.', Miss: 'Half damage.',
  Effect: "You mark the target until the end of the encounter. Until the mark ends, you can use the Judgment's Levy Attack power against the target.",
}).def;
const LEVY_ATTACK = card({
  id: 'ID_FMP_POWER_11414', name: "Judgment's Levy Attack", usage: 'Daily', action: 'Immediate Interrupt', attackType: 'Close burst 5', keywords: 'Divine, Weapon',
  Trigger: "The target makes an attack that doesn't include you as a target", Attack: 'Strength vs. Will', Hit: '1[W] damage.',
  Requirement: "The power Rune of Judgment's Levy must be active in order to use this power.",
}).def;

const judge = (r: ReturnType<typeof runner>, child: PowerDef, who = 'hero') => evalPredicate(child.requires!, { state: r.state, attacker: r.at(who), target: null } as never);
const markerOf = (r: ReturnType<typeof runner>, who = 'hero') => r.at(who).conditions.find(x => x.data?.powerWindow);

describe('O-GRAMMAR-B #3 — the window a parent opens is kept, and closes', () => {
  it('compiles the window: Wail of Anguish keeps a sustained end-of-next-turn marker; with the child on the bar the sheet calls the line engine-judged', () => {
    const w = WAIL.def.effect.find(e => e.kind === 'affectedBy' && e.window) as Extract<PowerDef['effect'][number], { kind: 'affectedBy' }>;
    assert.ok(w, JSON.stringify(WAIL.def.effect));
    assert.equal(w.duration, 'eont');
    assert.equal(w.sustain, 'minor');
    assert.equal(w.window?.child, 'Wail of Anguish Attack');
    assert.equal(w.window?.qualifier, undefined);
    assert.equal(WAIL_ATTACK.requires?.kind, 'self.powerActive');
    // The note stays on the card (a child that is not on the bar keeps it); the sheet's pointer judges it with the child there.
    const note = WAIL.notAutomated.find(n => /can use the Wail of Anguish Attack/i.test(n));
    assert.ok(note, JSON.stringify(WAIL.notAutomated));
    assert.equal(childCardPointer(note!, WAIL.def, [WAIL.def, WAIL_ATTACK])?.judged, 'engine');
  });

  it('closed before the use, open after it, closed at the end of the next turn when not sustained', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [WAIL.def, WAIL_ATTACK], level: 11 }),
      monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    assert.match(judge(r, WAIL_ATTACK).reason, /has not been used/);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: WAIL.def.id });
    assert.ok(markerOf(r), 'the window is on the hero');
    assert.equal(judge(r, WAIL_ATTACK).applies, true);
    r.untilTurn('orc'); r.untilTurn('hero');
    assert.equal(judge(r, WAIL_ATTACK).applies, true, 'still open during the next turn');
    r.endTurn();
    assert.equal(markerOf(r), undefined, 'not sustained: closed at the end of the next turn');
    const v = judge(r, WAIL_ATTACK);
    assert.equal(v.applies, false);
    assert.match(v.reason, /window has closed/);
  });

  it('a Sustain keeps it open another turn (the marker is on the seat\'s sustain list)', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [WAIL.def, WAIL_ATTACK], level: 11 }),
      monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: WAIL.def.id });
    r.untilTurn('orc'); r.untilTurn('hero');
    r.do({ type: 'Sustain', actorId: 'hero', effectId: markerOf(r)!.id });
    r.endTurn();
    assert.ok(markerOf(r), 'sustained: still open');
    assert.equal(judge(r, WAIL_ATTACK).applies, true);
  });

  it('"Until the mark ends … against the target": open (the target is the seat\'s call) while the mark stands, closed when it ends', () => {
    const w = LEVY.effect.find(e => e.kind === 'affectedBy' && e.window) as Extract<PowerDef['effect'][number], { kind: 'affectedBy' }>;
    assert.deepEqual(w.window?.holds, ['marked']);
    assert.equal(w.window?.qualifier, 'against the target');
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [LEVY, LEVY_ATTACK], level: 11 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: LEVY.id, targetIds: ['orc'] } as never);
    const mark = r.at('orc').conditions.find(x => x.kind === 'marked' && x.sourceId === 'hero');
    assert.ok(mark, 'the orc is marked');
    assert.equal(judge(r, LEVY_ATTACK).applies, 'manual');
    r.at('orc').conditions = r.at('orc').conditions.filter(x => x.id !== mark!.id);
    const v = judge(r, LEVY_ATTACK);
    assert.equal(v.applies, false);
    assert.match(v.reason, /marked\) has ended/);
  });

  it('a line\'s own clock carries to "In addition, you can use the secondary power once per round"', () => {
    const def = card({
      id: 'ID_FMP_POWER_13685', name: 'Infernal Transformation', usage: 'Daily', action: 'Minor action', attackType: 'Personal', keywords: 'Arcane, Fire, Polymorph',
      Effect: 'Until the end of the encounter, you gain both immunity to fire and a +4 power bonus to the damage rolls of melee attacks. In addition, you can use the secondary power once per round.',
    }).def;
    const w = [...def.effect].find(e => e.kind === 'affectedBy' && e.window) as Extract<PowerDef['effect'][number], { kind: 'affectedBy' }>;
    assert.equal(w.duration, 'encounter');
    assert.equal(w.window?.child, 'secondary power');
    assert.equal(w.window?.qualifier, 'once per round');
  });

  it('a clause with a trigger of its own opens no window (Words of Chaos)', () => {
    const def = card({
      id: 'ID_FMP_POWER_WOC', name: 'Words of Chaos', usage: 'Daily', action: 'Standard action', attackType: 'Ranged 10', keywords: 'Arcane',
      Target: 'One creature', Attack: 'Charisma vs. Will', Hit: '2d8 + Charisma modifier psychic damage.',
      Effect: 'When the target makes an attack roll for a melee or a ranged attack, you can use the Words of Chaos Attack power against the target if it is within 10 squares of you (save ends).',
    }).def;
    assert.ok(![...def.effect, ...def.hit].some(e => e.kind === 'affectedBy' && e.window));
  });
});
