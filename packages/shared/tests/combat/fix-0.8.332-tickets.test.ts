/**
 * 0.8.332 — the Oct 3 tracker batch.
 *
 * Tickets: G1vB6fbptYeVr5tjodxO (Shimmering Armor), tkcI0L0puFQabJEx7g7t (Harrowing Swarm Stalker: Unbalancing Attack
 * through the crossbow), 5q7iSrscb83CUyYVhOXR #12 (Polearm Momentum under Savage Rend through the Alfsair Spear).
 *
 * PRINTED TEXT (prod compendium, 2026-10-03)
 *   Shimmering Armor (AV), Property: "You do not provoke opportunity attacks when you make ranged or area attacks."
 *   Harrowing Swarm Stalker (MP2): "When you are attacking with a bow or a crossbow and you have proficiency with that
 *     weapon, you gain the following two benefits. You do not provoke an opportunity attack from the target of your
 *     attack. You can use a power associated with this feat as a ranged power instead of a melee power and you can
 *     attack using a crossbow instead of a light blade." Associated Powers: Setup Strike, Dismaying Slash, Unbalancing
 *     Attack, Audacious Strike, Felling Gash, Skirmishing Strike.
 *   Unbalancing Attack (PHB rogue 13), Requirement: "You must be wielding a light blade."
 *   Polearm Momentum (MP): "Whenever you use a polearm or a spear attack to push or slide a target 2 or more squares,
 *     you can also knock that target prone at the end of the forced movement."
 *   Alfsair Spear (AV2), Property: "Classes that use totems can use this spear as an implement for class powers and
 *     paragon path powers."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.332-tickets.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, longbow, longsword, mba, monster, pc, power, rba, runner } from './harness.js';
import { compileFeature, forcedMovePronePassive } from '../../src/combat/compileFeature.js';
import { compileItem, type ItemInput } from '../../src/combat/compileItemPower.js';
import type { ForcedMoveProne, PowerDef, WeaponInfo } from '../../src/combat/types.js';

const AB = { Str: 16, Con: 14, Dex: 16, Int: 10, Wis: 16, Cha: 10 };
const feat = (name: string, text: string, level = 1, extra: Record<string, unknown> = {}) =>
  compileFeature({ id: name, name, kind: 'feat', text, level, ...extra } as never, { level, abilities: AB, className: 'rogue', weaponGroups: ['crossbow'] } as never);
const CTX = { level: 15, abilities: AB, weaponDieExpr: '1d8', className: 'wizard' };

// ── 1. Shimmering Armor: "You do not provoke opportunity attacks when you make ranged or area attacks." ───────────────
describe('0.8.332 #1 Shimmering Armor — the leave-first shape of the no-provoke sentence (G1vB6fbptYeVr5tjodxO)', () => {
  const SHIMMERING: ItemInput = { id: 'shimmering', name: 'Shimmering Armor +2', enhancement: 2, level: 9, hasBuilderRules: true,
    fields: { Armor: 'Cloth', Enhancement: '+2 AC', Property: 'You do not provoke opportunity attacks when you make ranged or area attacks.' } };
  it('compiles to the same unconditional exemption Shadowdance Armor has; the line is automated', () => {
    const c = compileItem(SHIMMERING, CTX);
    assert.deepEqual(c.property?.noProvokeAttacks, [{ source: 'Shimmering Armor +2', kinds: ['ranged', 'area'], predicate: { kind: 'always' } }]);
    assert.equal(c.lines.find(l => /do not provoke/.test(l.text))?.verdict, 'automated');
  });
  it('a scope inside the clause is read the same way ("when you use a ranged arcane attack power")', () => {
    const c = compileItem({ ...SHIMMERING, fields: { ...SHIMMERING.fields, Property: 'You do not provoke opportunity attacks when you use a ranged arcane attack power.' } }, CTX);
    assert.equal(c.property?.noProvokeAttacks?.length, 1);
    assert.deepEqual(c.property?.noProvokeAttacks?.[0].kinds, ['ranged']);
    assert.notDeepEqual(c.property?.noProvokeAttacks?.[0].predicate, { kind: 'always' });
  });
  it('the mage next to an ogre fires a ranged attack and nobody gets an opportunity attack', () => {
    const np = compileItem(SHIMMERING, CTX).property!.noProvokeAttacks!;
    const shoot = (armored: boolean) => {
      const r = runner(encounter({
        battlefield: arena(14, 12),
        combatants: [
          pc('hero', { name: 'Churn', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, weapon: longbow, powers: [rba(8, '1d10+4', { id: 'pw-rba' })], ...(armored ? { noProvokeAttacks: np } : {}) }),
          monster('orc', { name: 'Orc', pos: { x: 6, y: 5, elev: 0 }, maxHp: 200, defenses: { ac: 40, fort: 12, ref: 12, will: 12 } }),
        ],
      }));
      r.start();
      assert.equal(r.turn(), 'hero');
      r.d20(10, 10);
      const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-rba', targetIds: ['orc'] });
      return evs(events, 'RollMade').filter(e => e.kind === 'd20' && e.combatantId === 'orc').length;
    };
    assert.equal(shoot(false), 1);
    assert.equal(shoot(true), 0);
  });
});

// ── 2. Harrowing Swarm Stalker: Unbalancing Attack through the crossbow ──────────────────────────────────────────────
describe('0.8.332 #2 Harrowing Swarm Stalker — the rogue\'s sentence carries a weapon swap (tkcI0L0puFQabJEx7g7t)', () => {
  const TEXT = 'When you are attacking with a bow or a crossbow and you have proficiency with that weapon, you gain the following two benefits.\rYou do not provoke an opportunity attack from the target of your attack.\rYou can use a power associated with this feat as a ranged power instead of a melee power and you can attack using a crossbow instead of a light blade.';
  const POWERS = ['Setup Strike', 'Dismaying Slash', 'Unbalancing Attack', 'Audacious Strike', 'Felling Gash', 'Skirmishing Strike'];
  it('Unbalancing Attack is on the list; the conversion names the crossbow standing in for the light blade', () => {
    const c = feat('Harrowing Swarm Stalker', TEXT, 15, { associatedPowers: POWERS });
    assert.equal(c.rangedConversions?.length, 1);
    assert.ok(c.rangedConversions![0].powers.includes('Unbalancing Attack'));
    assert.deepEqual(c.rangedConversions![0].weaponGroups.sort(), ['bow', 'crossbow']);
    assert.deepEqual(c.rangedConversions![0].insteadOf, { weapon: 'crossbow', of: 'light blade' });
    assert.ok(c.lines.some(l => l.verdict === 'automated' && /crossbow stands in for the light blade/.test(l.note ?? '')));
  });
  it('the Captain\'s shorter sentence still reads, with no swap', () => {
    const c = feat('Harrowing Swarm Captain', TEXT.replace(' and you can attack using a crossbow instead of a light blade', ''), 15, { associatedPowers: ['Denying Smite'] });
    assert.equal(c.rangedConversions?.length, 1);
    assert.equal(c.rangedConversions![0].insteadOf, undefined);
  });
});

// ── 3. Polearm Momentum: prone at the end of a long enough push or slide ──────────────────────────────────────────────
describe('0.8.332 #3 Polearm Momentum — a polearm or spear attack that pushes or slides 2+ squares knocks the target prone (5q7i…#12)', () => {
  const TEXT = 'Whenever you use a polearm or a spear attack to push or slide a target 2 or more squares, you can also knock that target prone at the end of the forced movement.';
  it('the sentence reads to a standing rider: push or slide, 2 squares, a polearm or spear in the attack', () => {
    const fp = forcedMovePronePassive(TEXT, 'Polearm Momentum')!;
    assert.deepEqual(fp, { source: 'Polearm Momentum', moves: ['push', 'slide'], minSquares: 2, predicate: { kind: 'weaponGroup', any: ['polearm', 'spear'] } });
    const c = feat('Polearm Momentum', TEXT, 15);
    assert.deepEqual(c.forcedMoveProne, [fp]);
    assert.equal(c.lines[0]?.verdict, 'automated');
    assert.equal(forcedMovePronePassive('Whenever you push a target, it takes 2 damage.', 'x'), null);
  });

  const spear: WeaponInfo = { name: 'Short Spear', dieExpr: '1d8', groups: ['spear'], properties: [], reach: 1, ranged: null, enhancement: 3 };
  const RIDER: ForcedMoveProne[] = [{ source: 'Polearm Momentum', moves: ['push', 'slide'], minSquares: 2, predicate: { kind: 'weaponGroup', any: ['polearm', 'spear'] } }];
  const shove = (squares: number, extra: Partial<PowerDef> = {}): PowerDef => power({
    name: 'Shove', id: `pw-shove-${squares}`, keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true },
    targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }, { kind: 'forcedMove', move: 'push', squares }], ...extra,
  });
  const run = (hero: Partial<Parameters<typeof pc>[1]>, pw: PowerDef) => {
    const r = runner(encounter({
      battlefield: arena(14, 12),
      combatants: [
        pc('hero', { name: 'Vultryx', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, weapon: spear, powers: [pw, mba(8)], ...hero }),
        monster('orc', { name: 'Orc', pos: { x: 6, y: 5, elev: 0 }, maxHp: 200, defenses: { ac: 10, fort: 12, ref: 12, will: 12 } }),
      ],
    }));
    r.start();
    assert.equal(r.turn(), 'hero');
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: pw.id, targetIds: ['orc'] });
    return r;
  };
  it('a 2-square push with the spear in hand: prone where it lands; a 1-square push: not; no feat: not', () => {
    const r = run({ forcedMoveProne: RIDER }, shove(2));
    assert.equal(r.at('orc').pos.x, 8);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'prone'), 'prone at the end of the push');
    assert.ok(!run({ forcedMoveProne: RIDER }, shove(1)).at('orc').conditions.some(c => c.kind === 'prone'));
    assert.ok(!run({}, shove(2)).at('orc').conditions.some(c => c.kind === 'prone'));
  });
  it('a longsword push of 2 is not a spear attack', () => {
    assert.ok(!run({ weapon: longsword, forcedMoveProne: RIDER }, shove(2)).at('orc').conditions.some(c => c.kind === 'prone'));
  });
  it('an implement attack through the spear used as the implement (the Alfsair Spear under Savage Rend) is a spear attack', () => {
    // The card as Savage Rend compiles, less its beast-form gate (that requirement is its own test's).
    const rend = power({
      name: 'Rend', id: 'pw-rend', keywords: ['implement', 'primal'], area: { kind: 'melee', reach: 1 },
      targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ref', bonus: 20, kind: 'melee', implement: true },
      hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }, { kind: 'forcedMove', move: 'slide', squares: 2 }],
    });
    const implementSpear: WeaponInfo = { name: 'Short Spear', dieExpr: '', groups: ['spear'], properties: [], reach: 1, ranged: null, enhancement: 3 };
    const r = run({ weapon: longsword, implement: implementSpear, forcedMoveProne: RIDER }, rend);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'prone'), 'prone after the 2-square slide through the spear');
    // A wand as the implement names no group: nothing happens.
    const wand: WeaponInfo = { name: 'Wand', dieExpr: '', groups: [], properties: [], reach: 1, ranged: null, enhancement: 1 };
    assert.ok(!run({ weapon: spear, implement: wand, forcedMoveProne: RIDER }, rend).at('orc').conditions.some(c => c.kind === 'prone'));
  });
});
