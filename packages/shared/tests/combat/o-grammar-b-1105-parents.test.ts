/**
 * 0.8.351 — lane O-GRAMMAR-B item 5 (owed list 1105 item 12): migration 090 rewrites five children's "must be active"
 * Requirement lines to their real parent's name. Before it, each named a power nobody has — the gate answered the seat's
 * switch forever. This test compiles the prod-shaped rows (the child's fields as migration 090 leaves them, the parent's
 * from prod, read 2026-11-05) and shows the compile now ties the child to its parent: refused before the parent is up,
 * allowed (or the seat's call) once it is.
 *
 *  Form of the Thunderstorm Attack (ID_FMP_POWER_9925)  "… Form of the Thundestorm …"        → Form of the Thunderstorm (ID_FMP_POWER_9921)
 *  Armor of the Land Attack (ID_FMP_POWER_12262_INTERRUPT) "… Armor of Land …"               → Armor of the Land (ID_FMP_POWER_12262)
 *  Form of Winter's Herald Attack (ID_FMP_POWER_7316) "The Form of the Winter's Herald power…" → Form of Winter's Herald (ID_FMP_POWER_5106)
 *  Fireburst Armor Attack (ID_FMP_POWER_10192)  "… Fireburst Armor …"                         → Flameburst Armor (ID_FMP_POWER_10191)
 *  Relentless Strike Attack (ID_FMP_POWER_10448) "The perfect storm stance from Relentless Strike…" → Relentless Strike (ID_FMP_POWER_10447)
 * Fiery Lash (ID_FMP_POWER_13399) names "The feature Fiery Nimbus" — a class feature, not a typo; not patched.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-b-1105-parents.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner } from './harness.js';
import { evalPredicate } from '../../src/combat/modifiers.js';
import type { PowerDef } from '../../src/combat/index.js';
import { compileCard } from './d-grammar-1103-kit.js';

const THUNDERSTORM = compileCard({
  id: 'ID_FMP_POWER_9921', name: 'Form of the Thunderstorm', usage: 'Daily', action: 'Minor Action', attackType: 'Personal', keywords: 'Polymorph, Primal, Teleportation, Thunder',
  Effect: 'You assume the guardian form of the thunderstorm until the end of the encounter. While you are in this form, you gain resist 20 lightning and resist 20 thunder, and you can teleport your speed as a move action. In addition, whenever you teleport using this power, each enemy adjacent to your destination space takes 10 thunder damage.Once during this encounter, you can use the Form of the Thunderstorm Attack power while you are in this form.',
}, 25).def;
const childOf = (id: string, name: string, requirement: string): PowerDef => compileCard({
  id, name, usage: 'Encounter', action: 'Standard Action', attackType: 'Close burst 1', keywords: 'Primal, Weapon',
  Target: 'Each enemy in burst', Attack: 'Strength vs. Fortitude', Hit: '2[W] + Strength modifier thunder damage.', Requirement: requirement,
}, 25).def;
const PATCHED = childOf('ID_FMP_POWER_9925', 'Form of the Thunderstorm Attack', 'The power Form of the Thunderstorm must be active in order to use this power.');
const TYPO = childOf('ID_FMP_POWER_9925', 'Form of the Thunderstorm Attack', 'The power Form of the Thundestorm must be active in order to use this power.');

const FLAMEBURST = compileCard({
  id: 'ID_FMP_POWER_10191', name: 'Flameburst Armor', usage: 'Daily', action: 'Minor Action', attackType: 'Melee touch', keywords: 'Arcane, Fire, Implement',
  'Primary Target': 'You or one ally',
  Effect: "You infuse the target's armor with an elemental fire spirit. Until the end of the encounter, the target gains resist 5 fire. In addition, you can use the Fireburst Armor Attack power once per round until the end of the encounter if the primary target is within 5 squares of you.",
}, 15).def;
const FIREBURST = childOf('ID_FMP_POWER_10192', 'Fireburst Armor Attack', 'The power Flameburst Armor must be active in order to use this power.');

const judge = (r: ReturnType<typeof runner>, child: PowerDef) => evalPredicate(child.requires!, { state: r.state, attacker: r.at('hero'), target: null } as never);

describe('O-GRAMMAR-B #5 — migration 090: the five children name a parent that exists', () => {
  it('each patched Requirement compiles to self.powerActive naming the real parent', () => {
    const rows: Array<[string, string, string]> = [
      ['ID_FMP_POWER_9925', 'Form of the Thunderstorm Attack', 'Form of the Thunderstorm'],
      ['ID_FMP_POWER_12262_INTERRUPT', 'Armor of the Land Attack', 'Armor of the Land'],
      ['ID_FMP_POWER_7316', "Form of Winter's Herald Attack", "Form of Winter's Herald"],
      ['ID_FMP_POWER_10192', 'Fireburst Armor Attack', 'Flameburst Armor'],
      ['ID_FMP_POWER_10448', 'Relentless Strike Attack', 'Relentless Strike'],
    ];
    for (const [id, name, parent] of rows) {
      const c = childOf(id, name, `The power ${parent} must be active in order to use this power.`);
      assert.deepEqual(c.requires, { kind: 'self.powerActive', power: parent }, name);
    }
  });

  it('Form of the Thunderstorm: with the typo the gate never closes (manual); patched, refused until the form is up, then allowed', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [THUNDERSTORM, PATCHED], level: 25 }),
      monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    assert.equal(judge(r, TYPO).applies, 'manual', 'the typo names a power nobody has: the seat\'s call, form or no form');
    assert.equal(judge(r, PATCHED).applies, false, 'patched: no form yet, refused');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: THUNDERSTORM.id });
    const v = judge(r, PATCHED);
    assert.equal(v.applies, true, v.reason);
  });

  it('Fireburst Armor Attack under Flameburst Armor: closed until used, then the seat\'s call (once per round, within 5 squares)', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [FLAMEBURST, FIREBURST], level: 15 }),
      pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 1, level: 15 }),
      monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    assert.equal(judge(r, FIREBURST).applies, false);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: FLAMEBURST.id, targetIds: ['ally'] } as never);
    const v = judge(r, FIREBURST);
    // 0.8.353 (O-GRAMMAR-E item 7) — moved by design: "once per round if the primary target is within 5 squares of you" is judged
    // now (unused this round; the ally the armor went on stands 1 square away), so the window allows.
    assert.equal(v.applies, true, v.reason);
    r.state.combatants.ally.pos = { x: 9, y: 9, elev: 0 } as never;
    const far = judge(r, FIREBURST);
    assert.equal(far.applies, false, far.reason);
    assert.match(far.reason, /more than 5/);
  });
});
