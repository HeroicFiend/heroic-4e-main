/**
 * 0.8.351 — lane O-GRAMMAR-B item 6: card text about stabilizing the dying, onto T-RULES' `Effect { kind: 'stabilize' }`
 * and the Heal check's own stabilize. The compendium audit (every power, feat, feature and item whose prod text says
 * "stabiliz", read 2026-11-05) found ONE card that stabilizes without a check — Ring of Dimensional Escape — and four that
 * hang on a Heal check:
 *  - Ring of Dimensional Escape (ID_FMP_MAGIC_ITEM_4487) Power: "No Action. Use this power when an attack drops you to 0 hit
 *    points or fewer. Teleport 20 squares. If you've reached at least one milestone today, you also stabilize. You don't
 *    make death saving throws unless you take more damage."                         → `stabilize` (self), on a milestone
 *  - Combat Medic (ID_FMP_FEAT_511): "You can administer first aid to stabilize a dying creature as a minor action, instead
 *    of a standard action. Also, you gain a +2 feat bonus to Heal checks."          → the Stabilize command at a minor action
 *  - River of Life Gloves (ID_FMP_MAGIC_ITEM_8403) Power: "Free Action. Trigger: You succeed on a Heal check to stabilize a
 *    dying creature. Effect: The dying creature regains 5 hit points and can spend a healing surge." → `stabilizedCreature`
 *  - Sanctified Touch (ID_FMP_CLASS_FEATURE_1859): "… When you use the Heal skill, any creature you grant a saving throw or
 *    stabilize with a successful Heal check can spend a healing surge."          → `stabilizedCreature` (the save half noted)
 *  - Summon Thought Servant (ID_FMP_POWER_13311) Augment 1: the servant makes a Heal check — not reached (see the report).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-b-1105-stabilize.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, monster, pc, runner } from './harness.js';
import type { Effect, PowerDef } from '../../src/combat/index.js';
import { compileItemPower } from '../../src/combat/compileItemPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';

const ICTX = { level: 20, abilities: { str: 16, con: 14, dex: 14, int: 18, wis: 12, cha: 16 }, className: null } as never;
const RING = compileItemPower("Power (Daily • Teleportation): No Action. Use this power when an attack drops you to 0 hit points or fewer. Teleport 20 squares. If you've reached at least one milestone today, you also stabilize. You don't make death saving throws unless you take more damage.", 'Ring of Dimensional Escape', 'Daily', ICTX, 20);
const GLOVES = compileItemPower('Power (Daily): Free Action. Trigger: You succeed on a Heal check to stabilize a dying creature. Effect: The dying creature regains 5 hit points and can spend a healing surge.', 'River of Life Gloves', 'Daily', ICTX, 7);
const AB = { str: 12, con: 14, dex: 12, int: 14, wis: 18, cha: 10 };
const MEDIC = compileFeature({ id: 'ID_FMP_FEAT_511', name: 'Combat Medic', kind: 'feat', text: 'You can administer first aid to stabilize a dying creature as a minor action, instead of a standard action.Also, you gain a +2 feat bonus to Heal checks.', hasBuilderRules: true, level: 5 }, { level: 5, abilities: AB, className: null });
const SANCTIFIED = compileFeature({ id: 'ID_FMP_CLASS_FEATURE_1859', name: 'Sanctified Touch', kind: 'classFeature', text: 'When you enable a creature adjacent to you to spend a healing surge, the recipient can also make a saving throw. When you grant a saving throw to a creature adjacent to you, that creature can also spend a healing surge. When you use the Heal skill, any creature you grant a saving throw or stabilize with a successful Heal check can spend a healing surge.', hasBuilderRules: false, level: 24 }, { level: 24, abilities: AB, className: 'cleric' });

const walk = (list: readonly Effect[] | undefined, kind: string, out: Effect[] = []): Effect[] => {
  for (const e of list ?? []) { if (e.kind === kind) out.push(e); const x = e as unknown as Record<string, unknown>; for (const k of ['then', 'else']) if (Array.isArray(x[k])) walk(x[k] as Effect[], kind, out); }
  return out;
};

/** A cleric beside a dying fighter (at −3), on the cleric's turn. */
function table(clericExtra: Record<string, unknown> = {}, fighterExtra: Record<string, unknown> = {}) {
  const r = runner(encounter({ battlefield: arena(12, 12), options: { mode: 'delve', autoPlayerReactions: true } as never, combatants: [
    pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 10, ...clericExtra } as never),
    pc('fighter', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 40, surges: 5, surgeValue: 10, ...fighterExtra } as never),
    monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start();
  const f = r.at('fighter');
  f.hp = -3; f.status.dying = true; f.conditions.push({ id: 'dy', kind: 'unconscious', sourceId: 'fighter', duration: { kind: 'permanent' }, appliedRound: 1, armed: true } as never);
  return r;
}

describe('O-GRAMMAR-B #6 — stabilizing, as the cards print it', () => {
  it('Ring of Dimensional Escape compiles its stabilize (on a milestone) and nothing is noted', () => {
    const body = RING.def.trigger?.then.effects ?? [];
    const gate = body.find(e => e.kind === 'when') as Extract<Effect, { kind: 'when' }>;
    assert.deepEqual(gate.predicate, { kind: 'self.resource', what: 'milestones', min: 1 });
    assert.deepEqual(gate.then, [{ kind: 'stabilize', who: 'self' }]);
    assert.deepEqual(RING.notAutomated ?? RING.def.notAutomated ?? [], []);
  });

  it('the ring\'s stabilize: with a milestone the dropped hero is stable; without one it still makes death saves', () => {
    for (const milestones of [1, 0]) {
      const r = table({}, { powers: [RING.def as PowerDef] });
      r.at('fighter').usage.milestones = milestones;
      const body = walk(RING.def.trigger?.then.effects, 'when');
      r.do({ type: 'ApplyEffect', actorId: 'fighter', targetId: 'fighter', effect: body[0] } as never);
      assert.equal(!!r.at('fighter').status.stable, milestones === 1, `milestones ${milestones}`);
    }
  });

  it('Combat Medic: the Stabilize command costs a minor action — with the standard action spent it is still legal', () => {
    assert.ok((MEDIC.traits ?? []).includes('stabilizeAsMinor'), JSON.stringify(MEDIC.traits));
    const r = table({ traits: ['stabilizeAsMinor'] });
    r.at('cleric').actions.standard = 0;
    const plain = table();
    plain.at('cleric').actions.standard = 0;
    assert.equal(plain.check({ type: 'Stabilize', actorId: 'cleric', targetId: 'fighter' }).legal, false, 'without it: a standard action');
    const legal = r.check({ type: 'Stabilize', actorId: 'cleric', targetId: 'fighter' });
    assert.equal(legal.legal, true, legal.reasons.join('; '));
    r.d20(18);
    r.do({ type: 'Stabilize', actorId: 'cleric', targetId: 'fighter' });
    assert.equal(r.at('cleric').actions.minor, 0, 'the minor action paid for it');
    assert.equal(r.at('fighter').status.stable, true);
  });

  it('River of Life Gloves: a Heal check that stabilizes sets off the gloves — the dying creature regains 5 and spends a surge', () => {
    assert.equal(GLOVES.def.trigger?.when, 'stabilizedCreature');
    assert.deepEqual((GLOVES.def.trigger?.then.effects ?? []).map(e => (e as { who?: string }).who), ['triggering', 'triggering']);
    const r = table({ powers: [GLOVES.def as PowerDef] });
    r.d20(18);
    r.do({ type: 'Stabilize', actorId: 'cleric', targetId: 'fighter' });
    const f = r.at('fighter');
    assert.equal(f.status.dying, false, 'healed from 0: awake');
    assert.equal(f.hp, 15, '0 + 5 + a surge of 10');
    assert.equal(f.surges, 4);
  });

  it('a failed Heal check sets off nothing', () => {
    const r = table({ powers: [GLOVES.def as PowerDef] });
    r.d20(1);
    r.do({ type: 'Stabilize', actorId: 'cleric', targetId: 'fighter' });
    assert.equal(r.at('fighter').status.dying, true);
    assert.equal(r.at('fighter').surges, 5);
  });

  it('Sanctified Touch: First Aid\'s stabilize lets the creature spend a healing surge; the save half is said', () => {
    const t = SANCTIFIED.triggers.find(x => x.when === 'stabilizedCreature');
    assert.ok(t, JSON.stringify(SANCTIFIED.triggers.map(x => x.when)));
    // 0.8.353 (O-GRAMMAR-E item 8) — moved by design: the save half rides the feature's "When you grant a saving throw to a
    // creature adjacent to you" trigger (`grantedSave`), so it is no longer said.
    assert.ok(!SANCTIFIED.lines.some(l => l.verdict === 'noted'), JSON.stringify(SANCTIFIED.lines.filter(l => l.verdict === 'noted')));
    assert.ok(SANCTIFIED.triggers.some(x => x.when === 'grantedSave'));
    const r = table({ triggers: [t] });
    r.d20(18);
    r.do({ type: 'FirstAid', actorId: 'cleric', targetId: 'fighter', mode: 'stabilize' });
    const f = r.at('fighter');
    assert.equal(f.hp, 10, 'a surge from 0');
    assert.equal(f.status.dying, false);
  });
});
