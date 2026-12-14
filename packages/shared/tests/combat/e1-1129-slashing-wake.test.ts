/**
 * Lane E1 (after 0.8.361) — tracker s2PipAEZ (L15): "Slashing wake does nothing."
 *
 * Prod text (heroic4e.com/api/entries, read Nov 29): ID_FMP_CLASS_FEATURE_435 Slashing Wake — "Once per turn, when you leave
 * a square by teleporting, enemies adjacent to that square take damage equal to your Intelligence modifier."
 * Before: the head "when you leave a square by teleporting" was not read ("trigger not understood"), so the feature was a
 * note in the log and did nothing at the table. Now: the owner's own teleport (`moved`, teleport only, once per turn), and
 * "enemies adjacent to that square" are the neighbours of the square LEFT, not of the one arrived in.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/e1-1129-slashing-wake.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, mba, monster, pc, power, runner, type Runner } from './harness.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { parseTriggerText } from '../../src/combat/compileMonster.js';
import type { AbilityKey, PowerDef } from '../../src/combat/index.js';

const AB = { str: 12, con: 12, dex: 14, int: 20, wis: 10, cha: 12 } as Record<AbilityKey, number>;
const TEXT = 'Once per turn, when you leave a square by teleporting, enemies adjacent to that square take damage equal to your Intelligence modifier.';
const WAKE = compileFeature({ id: 'ID_FMP_CLASS_FEATURE_435', name: 'Slashing Wake', kind: 'class-feature', text: TEXT, hasBuilderRules: false, level: 11 } as never,
  { level: 15, abilities: AB, className: 'swordmage' } as never);

// Fey Step (PHB eladrin racial power): "Effect: Teleport up to 5 squares." — a move action.
const FEY_STEP: PowerDef = power({
  id: 'pw-fey-step', name: 'Fey Step', kind: 'utility', action: 'move', usage: { kind: 'encounter' }, keywords: ['teleportation'],
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'teleport', squares: 5, who: 'self' }],
});

function table(): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { name: 'Aelric', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, level: 15, abilities: AB, maxHp: 90,
      powers: [FEY_STEP, mba(20, '1d8+5', { id: 'mba-h' })], triggers: WAKE.triggers, speeds: { teleport: 5 } } as never),
    monster('west', { name: 'West', pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    monster('north', { name: 'North', pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    monster('far', { name: 'Far', pos: { x: 11, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
  ] }));
  r.start();
  assert.equal(r.turn(), 'hero');
  return r;
}

describe('E1 — Slashing Wake, as read', () => {
  it('the head is the owner\'s own teleport, once per turn', () => {
    assert.equal(WAKE.verdict, 'automated', JSON.stringify(WAKE.lines));
    assert.equal(WAKE.triggers.length, 1);
    const t = WAKE.triggers[0];
    assert.equal(t.when, 'moved');
    assert.equal(t.who, 'self');
    assert.deepEqual(t.filter?.moveMode, ['teleport']);
    assert.equal(t.filter?.oncePerTurn, true);
  });

  it('the body is Intelligence-modifier damage to the enemies beside the square left', () => {
    const fx = WAKE.triggers[0].then.effects!;
    assert.equal(fx.length, 1);
    assert.equal(fx[0].kind, 'damage');
    assert.equal((fx[0] as { who: string }).who, 'eachEnemyAdjacentToVacated');
    assert.equal((fx[0] as { damage: { ability: string } }).damage.ability, 'int');
  });

  it('Feywild Wake (same head): "invisible to all enemies adjacent to the square you left" is not read as invisible to everyone', () => {
    const fw = compileFeature({ id: 'ID_FMP_CLASS_FEATURE_817', name: 'Feywild Wake', kind: 'class-feature', hasBuilderRules: false, level: 11,
      text: 'When you leave a square by teleporting, you become invisible to all enemies adjacent to the square you left until the start of your next turn.' } as never,
    { level: 15, abilities: AB, className: 'swordmage' } as never);
    assert.equal(fw.triggers.length, 0, JSON.stringify(fw.triggers));
    assert.equal(fw.verdict, 'noted');
  });

  it('"when you shift" and "whenever you teleport" read as before', () => {
    assert.deepEqual(parseTriggerText('Whenever you teleport')?.filter?.moveMode, ['teleport']);
    assert.deepEqual(parseTriggerText('When you shift')?.filter?.moveMode, ['shift']);
  });
});

describe('E1 — Slashing Wake, in play', () => {
  it('a teleport away: the two enemies beside the square left take 5 (Int 20); the one beside the arrival square does not', () => {
    const r = table();
    const before = { west: r.at('west').hp, north: r.at('north').hp, far: r.at('far').hp };
    r.do({ type: 'Move', actorId: 'hero', path: [{ x: 10, y: 5 }], mode: 'teleport' });
    assert.equal(r.at('hero').pos.x, 10, `hero at ${JSON.stringify(r.at('hero').pos)}`);
    assert.equal(before.west - r.at('west').hp, 5);
    assert.equal(before.north - r.at('north').hp, 5);
    assert.equal(r.at('far').hp, before.far, 'adjacent to where the hero arrived, not where it left');
  });

  it('Fey Step (the card, engine-placed): the same two take it', () => {
    const r = table();
    const before = { west: r.at('west').hp, north: r.at('north').hp };
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-fey-step', targetIds: [] });
    assert.notDeepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 5, y: 5 });
    assert.equal(before.west - r.at('west').hp, 5);
    assert.equal(before.north - r.at('north').hp, 5);
  });

  it('a walk away from them deals nothing', () => {
    const r = table();
    const before = r.at('west').hp;
    r.do({ type: 'Move', actorId: 'hero', path: [{ x: 6, y: 5 }, { x: 7, y: 5 }], mode: 'walk' });
    assert.equal(r.at('west').hp, before);
  });
});
