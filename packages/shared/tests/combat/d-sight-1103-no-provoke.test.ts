/**
 * 0.8.348 (lane D-SIGHT, item 2) — the opportunity-attack exemptions owed since 0.8.331: Enmity's Eye and Menacing
 * Sorcery. Both were compiled as notes ("you do not provoke opportunity attacks from that target"), so nothing applied.
 *
 * RULES (texts as on prod, 2026-11-03)
 *   Enmity's Eye (Dragon 380, ID_FMP_FEAT_2028): "When you use evil eye of the Vistani against your oath of enmity
 *     target, you do not provoke opportunity attacks from that target. If no other enemy is adjacent to you when you do
 *     so, you make two attack rolls, taking either result. If you hit, you deal 1d6 radiant damage in addition to the
 *     power's normal hit effect."
 *   Menacing Sorcery (Dragon 385, ID_FMP_FEAT_2837): "Your ranged sorcerer attacks do not provoke opportunity attacks
 *     from a creature subject to your shroud."
 *   RC p.246: a ranged or an area attack provokes from every adjacent enemy; an exemption from one creature leaves the
 *     others theirs.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-sight-1103-no-provoke.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, mba, monster, pc, power, runner, type Runner } from './harness.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import type { NoProvokeAttack } from '../../src/combat/types.js';

const ENMITY = "When you use evil eye of the Vistani against your oath of enmity target, you do not provoke opportunity attacks from that target. If no other enemy is adjacent to you when you do so, you make two attack rolls, taking either result. If you hit, you deal 1d6 radiant damage in addition to the power's normal hit effect.";
const MENACING = 'Your ranged sorcerer attacks do not provoke opportunity attacks from a creature subject to your shroud.';

function feat(name: string, text: string): ReturnType<typeof compileFeature> {
  return compileFeature({ id: name, name, kind: 'feat', text, hasBuilderRules: false, level: 5, owner: null } as never,
    { level: 5, abilities: { str: 10, con: 12, dex: 14, int: 10, wis: 18, cha: 16 } } as never);
}

const EVIL_EYE = power({
  name: 'Evil Eye of the Vistani', action: 'minor', usage: { kind: 'encounter' }, keywords: ['charm'],
  area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'will', bonus: 7, kind: 'ranged' }, hit: [],
});
const BOLT = power({
  name: 'Chaos Bolt', className: 'Sorcerer', keywords: ['arcane', 'implement'],
  area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'will', bonus: 7, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { dice: '1d10+4', type: ['psychic'] } }],
});

/** The hero at (4,4) with two adjacent enemies: `oathed` east, `guard` south; a far `mark` to shoot at. */
function field(powers: ReturnType<typeof power>[], np: NoProvokeAttack[], className = 'avenger'): Runner {
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, className, powers: [...powers, mba(8)], noProvokeAttacks: np } as never),
      monster('oathed', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0 }),
      monster('guard', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0 }),
      monster('mark', { pos: { x: 9, y: 4, elev: 0 }, initiativeBonus: 0 }),
    ],
  }));
  r.start();
  return r;
}

const takersOf = (r: Runner, powerId: string, targetIds: string[]) => {
  const cmd = { type: 'Attack' as const, actorId: 'hero', powerId, targetIds };
  const preview = r.check(cmd).provokes.map(p => p.by).sort();
  r.d20(15, 3, 3, 3);
  const res = r.do(cmd);
  return { preview, takers: evs(res, 'OAProvoked').map(e => e.byId).sort(), notes: evs(res, 'Note').map(n => n.text) };
};

describe('D-SIGHT 2 — Enmity\'s Eye: evil eye at the oath target provokes nothing from that target', () => {
  it('compiles to one exemption: the named power, the oath target, as the attack\'s target', () => {
    const np = feat("Enmity's Eye", ENMITY).noProvokeAttacks ?? [];
    assert.equal(np.length, 1);
    assert.equal(np[0].fromTargets, true);
    assert.equal(np[0].fromDesignated, 'oath');
    assert.deepEqual(np[0].powerNames, ['evil eye of the vistani']);
    // 0.8.351 (O-SIGHT-OA): the second and third sentences are read too (two rolls when no other enemy is adjacent; +1d6
    // radiant) — o-sight-oa-1105-enmitys-eye.test.ts. They had stayed notes.
    const lines = feat("Enmity's Eye", ENMITY).lines;
    assert.equal(lines.find(l => /do not provoke/.test(l.text))?.verdict, 'automated');
    assert.ok(lines.some(l => /two attack rolls/.test(l.text) && l.verdict === 'automated'));
  });

  it('evil eye at the oath target: only the other adjacent enemy swings, and the log says why', () => {
    const r = field([EVIL_EYE], feat("Enmity's Eye", ENMITY).noProvokeAttacks ?? []);
    r.state.combatants.oathed.designations.oathOf = 'hero';
    const out = takersOf(r, r.at('hero').powers[0].def.id, ['oathed']);
    assert.deepEqual(out.preview, ['guard']);
    assert.deepEqual(out.takers, ['guard']);
    assert.ok(out.notes.some(t => /Evil Eye of the Vistani provokes no opportunity attack from oathed \(your oath of enmity target — Enmity's Eye\)/.test(t)), out.notes.join(' | '));
  });

  it('evil eye at someone else: the oath target adjacent still swings (it is not the target)', () => {
    const r = field([EVIL_EYE], feat("Enmity's Eye", ENMITY).noProvokeAttacks ?? []);
    r.state.combatants.oathed.designations.oathOf = 'hero';
    assert.deepEqual(takersOf(r, r.at('hero').powers[0].def.id, ['mark']).takers, ['guard', 'oathed']);
  });

  it('evil eye at an adjacent enemy that is NOT the oath target: it swings', () => {
    const r = field([EVIL_EYE], feat("Enmity's Eye", ENMITY).noProvokeAttacks ?? []);
    assert.deepEqual(takersOf(r, r.at('hero').powers[0].def.id, ['oathed']).takers, ['guard', 'oathed']);
  });
});

describe('D-SIGHT 2 — Menacing Sorcery: ranged sorcerer attacks provoke nothing from a creature under your shroud', () => {
  it('compiles to an exemption for every shrouded creature, scoped to the sorcerer\'s ranged attacks', () => {
    const np = feat('Menacing Sorcery', MENACING).noProvokeAttacks ?? [];
    assert.equal(np.length, 1);
    assert.deepEqual(np[0].kinds, ['ranged']);
    assert.equal(np[0].fromDesignated, 'shroud');
    assert.equal(np[0].fromTargets, undefined);
    assert.deepEqual(np[0].predicate, { kind: 'power.class', any: ['sorcerer'] });
  });

  it('a sorcerer bolt at a far mark: the shrouded neighbour does not swing, the other one does', () => {
    const r = field([BOLT], feat('Menacing Sorcery', MENACING).noProvokeAttacks ?? [], 'sorcerer');
    r.state.combatants.oathed.designations.shroudsBy = [{ by: 'hero', stacks: 1 }];
    const out = takersOf(r, r.at('hero').powers[0].def.id, ['mark']);
    assert.deepEqual(out.preview, ['guard']);
    assert.deepEqual(out.takers, ['guard']);
    assert.ok(out.notes.some(t => /provokes no opportunity attack from oathed \(subject to your shroud — Menacing Sorcery\)/.test(t)), out.notes.join(' | '));
  });

  it('a shroud someone ELSE laid exempts nothing', () => {
    const r = field([BOLT], feat('Menacing Sorcery', MENACING).noProvokeAttacks ?? [], 'sorcerer');
    r.state.combatants.oathed.designations.shroudsBy = [{ by: 'guard', stacks: 1 }];
    assert.deepEqual(takersOf(r, r.at('hero').powers[0].def.id, ['mark']).takers, ['guard', 'oathed']);
  });

  it('a ranged attack that is not a sorcerer power keeps both opportunity attacks', () => {
    const plain = power({ name: 'Sling Shot', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 7, kind: 'ranged' }, hit: [] });
    const r = field([plain], feat('Menacing Sorcery', MENACING).noProvokeAttacks ?? [], 'sorcerer');
    r.state.combatants.oathed.designations.shroudsBy = [{ by: 'hero', stacks: 1 }];
    assert.deepEqual(takersOf(r, r.at('hero').powers[0].def.id, ['mark']).takers, ['guard', 'oathed']);
  });
});
