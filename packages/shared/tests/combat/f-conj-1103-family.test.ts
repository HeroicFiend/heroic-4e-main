/**
 * Lane F-CONJ (0.8.348): the rest of the "conjuration that acts" family the compendium sweep found, compiled from the
 * PRODUCTION text (heroic4e.com/api/entries/<id>, read 2026-11-03) — the same readers as Static Mote and Shaped
 * Consciousness, so each card here is the model's, not a named special case. Cards the model does NOT take (several
 * guardians placed at once) are pinned too, so the reader never half-applies to them.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/f-conj-1103-family.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, ev, evs, monster, pc, runner, arena, type PowerDef } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { followUpSummaryInput } from '../../src/combat/readers/conjurations-1103.js';
import { placementCells, originAdmits } from '../../src/combat/engine/conjurations.js';
import { buildTerrain } from '../../src/combat/geometry.js';
import type { Effect } from '../../src/combat/index.js';

const AB = { str: 10, con: 12, dex: 12, int: 20, wis: 10, cha: 14 };
const CTX = { level: 13, abilities: AB };
type Conjure = Extract<Effect, { kind: 'conjure' }>;
const conjureOf = (def: PowerDef): Conjure => def.effect.find((e): e is Conjure => e.kind === 'conjure')!;

const base = { usageRaw: null, missLine: null, hitLine: null, attackLine: null, target: null } as const;
/** 72100f54-354f-4ebd-8b90-4482ec6d30c4 */
const VOID_SHARD: PcPowerInput = { ...base, id: '72100f54-354f-4ebd-8b90-4482ec6d30c4', name: 'Void Shard', usage: 'At-Will', actionType: 'Standard action', attackType: 'Ranged', rangeLine: 'Ranged 10', keywords: ['Augmentable', 'Conjuration', 'Force', 'Implement', 'Psionic'], className: 'Psion', level: 13,
  effectLine: 'You conjure a void shard in an unoccupied square within range. Any creature that starts its turn adjacent to the shard is slowed until the end of its turn. At the start of your next turn, the shard disappears and you use the Void Shard Attack power.' };
/** 3fc0256b-2e1a-4aec-8b85-9115f7eef83c */
const VOID_SHARD_ATTACK: PcPowerInput = { ...base, id: '3fc0256b-2e1a-4aec-8b85-9115f7eef83c', name: 'Void Shard Attack', usage: 'At-Will', actionType: 'No Action', attackType: 'Close', rangeLine: 'Close burst 3 centered on the square the shard occupied', keywords: ['Augmentable', 'Conjuration', 'Force', 'Implement', 'Psionic'], className: null, level: null,
  requirementLine: 'The power Void Shard must be active in order to use this power.', target: 'Each creature in burst', attackLine: 'Intelligence vs. Fortitude', hitLine: '1d8 + Intelligence modifier force damage, and the target falls prone.', effectLine: null, computedAttackBonus: 14 } as PcPowerInput;
/** 6a032ecc-6486-4fb5-af5e-516dcce23e57 */
const INTELLECT_PRISM: PcPowerInput = { ...base, id: '6a032ecc-6486-4fb5-af5e-516dcce23e57', name: 'Intellect Prism', usage: 'Daily', actionType: 'Minor Action', attackType: 'Ranged', rangeLine: 'Ranged 5', keywords: ['Conjuration', 'Psionic'], className: 'Psion', level: 6,
  effectLine: "You conjure an intellect prism in an unoccupied square within range. The prism lasts until the end of the encounter or until you dismiss it as a minor action. You can use your attack powers as if you were in the prism's space. As a move action, you can move the prism a number of squares equal to your Intelligence modifier. While the prism is adjacent to you, you gain a +3 bonus to Perception checks.\r\tThe prism can be targeted by melee and ranged attacks. It has a +4 bonus to all defenses and hit points equal to your healing surge value. If the prism drops to 0 hit points, it is destroyed and you are dazed until the end of your next turn." };
/** 044f50b3-2d29-4131-98b5-a4cca45025ba */
const DREAM_FORM: PcPowerInput = { ...base, id: '044f50b3-2d29-4131-98b5-a4cca45025ba', name: 'Manifest Dream Form', usage: 'At-Will', actionType: 'Free Action', attackType: 'Close', rangeLine: 'Close burst 10', keywords: ['Conjuration', 'Psionic'], className: 'Dreamwalker', level: null,
  effectLine: "You conjure your dream form in an unoccupied square in the burst. It lasts until you fall unconscious, until you dismiss it as a minor action, or until you use this power again. Your dream form occupies its square, and you and your allies can move through it. When you take a move action, you can also move your dream form a number of squares equal to your speed. You can see and hear as if you were in your dream form's square, and you can use powers as if you were there. Your dream form can flank with your allies, and you gain combat advantage against any target your dream form is flanking. Your dream form can be attacked, although it lacks hit points. If it takes any damage, it disappears. It is immune to your attacks." };
/** 9261e96c-3ca7-4fc5-ab26-dced9d1df074 */
const GUARDIAN_ARCHONS: PcPowerInput = { ...base, id: '9261e96c-3ca7-4fc5-ab26-dced9d1df074', name: 'Guardian Archons', usage: 'Daily', actionType: 'Standard Action', attackType: 'Close', rangeLine: 'Close burst 5', keywords: ['Arcane', 'Conjuration', 'Elemental'], className: 'Primordial Adept', level: 10,
  effectLine: "You conjure three elemental guardians, each in an unoccupied square in the burst. They remain until the end of your next turn. Enemies cannot enter the guardians' spaces, but you and your allies can move through them. You can make opportunity attacks through each guardian as if you occupied its square." };

describe('F-CONJ family — compile', () => {
  it('Void Shard ends into Void Shard Attack; the child (a "must be active" requirement with a burst centered on the square the shard occupied) is fired, not pressed', () => {
    const cj = conjureOf(compilePcPower(VOID_SHARD, CTX).def);
    assert.deepEqual(cj.thenUse, { power: 'Void Shard Attack' });
    assert.equal(cj.duration, 'sont');
    const child = compilePcPower(VOID_SHARD_ATTACK, CTX).def;
    assert.equal(child.firedBy, 'Void Shard');
    assert.equal(child.requires, undefined);
  });
  it('Intellect Prism is an origin for its owner\'s ATTACK powers', () => {
    const cj = conjureOf(compilePcPower(INTELLECT_PRISM, CTX).def);
    assert.deepEqual(cj.originFor, { powerKind: 'attack', label: 'prism' });
    assert.deepEqual(cj.placement, { range: 5, unoccupied: true });
  });
  it('Manifest Dream Form: placed in its burst, enemies blocked, an origin for every power, immune to its owner', () => {
    const { def, notAutomated } = compilePcPower(DREAM_FORM, CTX);
    const cj = conjureOf(def);
    assert.deepEqual(cj.placement, { range: 10, unoccupied: true });
    assert.equal(cj.blocks, 'enemies');
    assert.deepEqual(cj.originFor, { all: true, label: 'dream form' });
    assert.equal(cj.immuneToOwner, true);
    assert.ok(!notAutomated.some(n => /use powers as if you were there/.test(n)));
    // 0.8.351 (O-CONJ-B): was "flanking through the dream form stays a note" — it flanks now (`flanks`).
    assert.ok(!notAutomated.some(n => /flank/.test(n)), 'flanking through the dream form is the engine one now');
  });
  // 0.8.351 (O-CONJ-A): was "is NOT given one placed square" — the three guardians are now three picked squares.
  it('Guardian Archons (three guardians "each in an unoccupied square") is given three picked squares in its burst', () => {
    const cj = conjureOf(compilePcPower(GUARDIAN_ARCHONS, CTX).def);
    assert.deepEqual(cj.placement, { range: 5, unoccupied: true });
    assert.equal(cj.count, 3);
  });
  it('originAdmits reads the class, the kind and "every power"', () => {
    const atk = { kind: 'attack', className: 'psion', keywords: [] } as unknown as PowerDef;
    const util = { kind: 'utility', className: 'wizard', keywords: [] } as unknown as PowerDef;
    assert.equal(originAdmits({ className: 'psion', label: 'x' }, atk), true);
    assert.equal(originAdmits({ className: 'psion', label: 'x' }, util), false);
    assert.equal(originAdmits({ powerKind: 'attack', label: 'x' }, util), false);
    assert.equal(originAdmits({ all: true, label: 'x' }, util), true);
  });
});

describe('F-CONJ family — the parent\'s own summary when the bar has no child', () => {
  it('reads Static Mote\'s "Static Mote Attack" field into a compilable card', () => {
    const input = followUpSummaryInput(
      { id: 'sm', keywords: ['Psionic', 'Implement', 'Lightning'], className: 'Psion', level: 1, usage: 'At-Will', usageRaw: 'At-Will' },
      'Static Mote Attack',
      'No Action · Close burst 3 centered on the square the mote occupied — Target: Each creature in burst. Attack: Intelligence vs. Reflex. Hit: 1d6 + Intelligence modifier lightning damage.',
    );
    assert.ok(input);
    assert.equal(input.actionType, 'No Action');
    assert.equal(input.rangeLine, 'Close burst 3 centered on the square the mote occupied');
    assert.equal(input.target, 'Each creature in burst.');
    assert.equal(input.attackLine, 'Intelligence vs. Reflex.');
    const def = compilePcPower({ ...input, computedAttackBonus: 5 } as PcPowerInput, { level: 1, abilities: AB }).def;
    assert.equal(def.area.kind, 'closeBurst');
    assert.equal(def.attack?.vs, 'ref');
    assert.ok(def.hit.some(e => e.kind === 'damage'));
  });
  it('returns null for a summary with no attack', () => {
    assert.equal(followUpSummaryInput({ id: 'x', keywords: [], className: null, level: 1, usage: null }, 'X', 'Minor Action · Personal — Effect: You glow.'), null);
  });
});

describe('F-CONJ family — the seat\'s placement squares agree with the engine', () => {
  it('every lit square is one the engine accepts; an occupied or walled square is not lit', () => {
    const shard = compilePcPower(VOID_SHARD, CTX).def;
    const r = runner(encounter({ battlefield: arena(14, 10, { blocked: ['6,3', '6,4', '6,5', '6,6'] }), combatants: [
      pc('hero', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [shard], maxHp: 40 }),
      monster('orc', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 50, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    const t = buildTerrain(r.state.battlefield);
    const occupied = new Set(['2,4', '4,4']);
    const cells = placementCells(t, { id: 'hero', pos: { x: 2, y: 4 }, sizeCells: 1 }, 10, occupied);
    assert.ok(cells.length > 10);
    assert.ok(!cells.some(c => c.x === 4 && c.y === 4), 'the orc\'s square is not lit');
    assert.ok(!cells.some(c => c.x === 6 && c.y === 4), 'the wall is not lit');
    for (const c of cells.slice(0, 25)) {
      assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: shard.id, targetIds: [], origin: c, cells: [c] }).legal, true, `${c.x},${c.y}`);
    }
    const used = r.do({ type: 'UsePower', actorId: 'hero', powerId: shard.id, targetIds: [], origin: cell(3, 2), cells: [cell(3, 2)] });
    assert.deepEqual(ev(used, 'Conjured').cells, ['3,2']);
    assert.equal(evs(used, 'NotAutomated').length, 0);
  });
});
