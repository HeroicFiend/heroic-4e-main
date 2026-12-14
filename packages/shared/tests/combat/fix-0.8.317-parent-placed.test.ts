/**
 * 0.8.317 (round 2) — "The power X must be active in order to use this power", when X places a ZONE or a CONJURATION.
 *
 * 0.8.306 made the Requirement a predicate (`self.powerActive`) and judged it against stances only; a parent that
 * places something (Grease, Wicked Flames, Evard's Dreadful Mist — 21 zone parents; Wall of Blades, Force Cube,
 * Psychic Anomaly — 36 conjuration parents, local mirror 2026-09-23) failed OPEN: Grease Attack was usable with no
 * grease anywhere. The leaf now looks on the board for what the parent placed (`Zone`/`Conjuration.sourcePowerId`,
 * else the label) and refuses with the reason when it is gone. A parent that places nothing the engine can see still
 * answers `manual` (never blocks), as before.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.317-parent-placed.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { cell, encounter, monster, pc, runner } from './harness.js';
import type { AbilityKey, PowerDef } from '../../src/combat/types.js';

const WIZ = { str: 10, con: 12, dex: 14, int: 20, wis: 12, cha: 10 } as Record<AbilityKey, number>;
const card = (over: Partial<PcPowerInput> & { name: string }): PcPowerInput => ({
  id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, usage: 'encounter', usageRaw: null,
  actionType: 'Standard', attackType: null, rangeLine: null, keywords: [], className: 'Wizard', level: 1,
  target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null, triggerLine: null,
  specialLine: null, requirementLine: null, sustainLine: null, secondaryAttackLine: null,
  secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
  computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null, ...over,
});
const compile = (c: PcPowerInput): PowerDef => compilePcPower(c, { level: 1, abilities: WIZ, primaryAbility: 'int' }).def;

const grease = compile(card({
  name: 'Grease', usage: 'daily', attackType: 'Area', rangeLine: 'Area burst 1 within 10 squares', keywords: ['Arcane', 'Zone'],
  effectLine: 'The burst creates a zone of slippery grease that lasts until the end of the encounter. The zone is difficult terrain.',
}));
const greaseAttack = compile(card({
  name: 'Grease Attack', usage: 'at-will', actionType: 'Minor', attackType: 'Ranged', rangeLine: 'Ranged 10', keywords: ['Arcane'],
  requirementLine: 'The Grease power must be active to use this power.',
  target: 'One creature in the zone', attackLine: 'Intelligence vs. Reflex', hitLine: 'The target falls prone.',
}));
const wall = compile(card({
  name: 'Wall of Swords', usage: 'daily', attackType: 'Area', rangeLine: 'Area burst 1 within 10 squares', keywords: ['Arcane', 'Conjuration'],
  effectLine: 'You conjure a wall of whirling blades in the burst that lasts until the end of the encounter.',
}));
const wallAttack = compile(card({
  name: 'Wall of Swords Attack', usage: 'at-will', actionType: 'Minor', attackType: 'Ranged', rangeLine: 'Ranged 10', keywords: ['Arcane'],
  requirementLine: 'The Wall of Swords power must be active to use this power.',
  target: 'One creature', attackLine: 'Intelligence vs. Reflex', hitLine: '1d6 damage.',
}));

function table(powers: PowerDef[]) {
  return runner(encounter({ combatants: [
    pc('wiz', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, powers }),
    monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
  ] }));
}

describe('0.8.317 (round 2) — a zone or conjuration parent fails closed', () => {
  it('Grease compiles to a zone and Grease Attack names it', () => {
    assert.ok(grease.effect.some(e => e.kind === 'zone'), JSON.stringify(grease.effect));
    assert.deepEqual(greaseAttack.requires, { kind: 'self.powerActive', power: 'Grease' });
  });

  it('with no grease on the board Grease Attack is refused, and says why', () => {
    const r = table([grease, greaseAttack]);
    r.start();
    const leg = r.check({ type: 'Attack', actorId: 'wiz', powerId: greaseAttack.id, targetIds: ['orc'] });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /Grease is not active — its zone is not on the battlefield/.test(x)), leg.reasons.join(' | '));
  });

  it('once Grease is down the attack is allowed', () => {
    const r = table([grease, greaseAttack]);
    r.start();
    r.do({ type: 'UsePower', actorId: 'wiz', powerId: grease.id, origin: cell(6, 5) });
    assert.equal(r.state.zones.length, 1);
    const leg = r.check({ type: 'Attack', actorId: 'wiz', powerId: greaseAttack.id, targetIds: ['orc'] });
    assert.ok(!leg.reasons.some(x => /not active/.test(x)), leg.reasons.join(' | '));
  });

  it('a conjuration parent is judged by its conjuration', () => {
    assert.ok(wall.effect.some(e => e.kind === 'conjure'), JSON.stringify(wall.effect));
    const r = table([wall, wallAttack]);
    r.start();
    const before = r.check({ type: 'Attack', actorId: 'wiz', powerId: wallAttack.id, targetIds: ['orc'] });
    assert.ok(before.reasons.some(x => /Wall of Swords is not active — its conjuration is not on the battlefield/.test(x)), before.reasons.join(' | '));
    r.do({ type: 'UsePower', actorId: 'wiz', powerId: wall.id, origin: cell(6, 7) });
    assert.equal(r.state.conjurations.length, 1);
    const after = r.check({ type: 'Attack', actorId: 'wiz', powerId: wallAttack.id, targetIds: ['orc'] });
    assert.ok(!after.reasons.some(x => /not active/.test(x)), after.reasons.join(' | '));
  });

  // 0.8.348 (D-GRAMMAR item 10): contract moved by design — an ENCOUNTER parent that places nothing the engine can see
  // blocks until it has been used (unspent = never used = not active); once spent it never blocks (its window is unseen).
  it('a parent that places nothing the engine can see blocks only until it has been used', () => {
    const odd = compile(card({ name: 'Strange Chant', effectLine: 'You chant.' }));
    const child = compile(card({
      name: 'Strange Chant Attack', usage: 'at-will', actionType: 'Minor', attackType: 'Ranged', rangeLine: 'Ranged 10',
      requirementLine: 'The Strange Chant power must be active to use this power.', target: 'One creature',
      attackLine: 'Intelligence vs. Reflex', hitLine: '1d6 damage.',
    }));
    const r = table([odd, child]);
    r.start();
    const unused = r.check({ type: 'Attack', actorId: 'wiz', powerId: child.id, targetIds: ['orc'] });
    assert.ok(unused.reasons.some(x => /has not been used/.test(x)), unused.reasons.join(' | '));
    r.at('wiz').powers.find(p => p.def.id === odd.id)!.expended = true;
    const leg = r.check({ type: 'Attack', actorId: 'wiz', powerId: child.id, targetIds: ['orc'] });
    assert.ok(!leg.reasons.some(x => /not active/.test(x)), leg.reasons.join(' | '));
  });
});
