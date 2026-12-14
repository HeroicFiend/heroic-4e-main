/**
 * GAP HUNT (pass69 — compiler verdict audit): human-wizard-1.
 *
 * Fixture: `pass67-character-panel-fixtures.json`'s `human-wizard-1`
 * (Wizard, level 1) seats Acid Arrow (Daily:1, ID_FMP_POWER_464). Full
 * findings: rules-compiler/pass69-compile-audit-panel.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-compile-human-wizard-1.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileSourcePower, printed } from './gap-compile-source.js';
import { compilePcPower, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { arena, encounter, monster, pc, power, runner } from './harness.js';

/** human-wizard-1's derived ability spread (Int 16 base + the race's chosen +2 -> 18). */
const WIZARD = { str: 8, con: 13, dex: 12, int: 18, wis: 14, cha: 11 };
const ACID_ARROW = 'ID_FMP_POWER_464';
const ACID_ARROW_HASH = '3409f76a846dcfdecc64a4cbce012ac4c1c65ab0ed772db8d97e94f8a5683a6e';

describe('Acid Arrow (Wizard Attack 1, PHB) — the secondary attack is its OWN area burst, not the primary\'s Ranged 20', () => {
  it('[printed] " Secondary Attack Type": "Area burst 1 centered on the primary target"', () => {
    assert.equal(
      printed(ACID_ARROW, ACID_ARROW_HASH, ' Secondary Attack Type'),
      'Area burst 1 centered on the primary target',
    );
    assert.equal(printed(ACID_ARROW, ACID_ARROW_HASH, ' Secondary Target'), 'Each enemy other than the primary target');
  });

  // GAP-5: `PcPowerInput`/`stageLinesFrom()` (packages/shared/src/combat/compilePcPower.ts:37-104,
  // 120-157) read a secondary stage's Attack/Target/Hit/Miss/Effect lines but have NO field for a
  // secondary's own ATTACK TYPE / RANGE line — " Secondary Attack Type" is never picked up anywhere.
  // The `stage()` closure that builds the secondary/tertiary PowerDef (compilePcPower.ts:1502-1557)
  // hardcodes `area,` (line 1541) — the OUTER, PRIMARY stage's own compiled AreaSpec — onto the
  // secondary too. Acid Arrow's secondary therefore compiles as "Ranged 20" (copied from the primary)
  // and `attack.kind: 'ranged'`, instead of an area burst 1 centred on the primary target: the
  // secondary's TARGET FILTER ("each enemy other than the primary target") is correctly read, but
  // paired with the wrong area/origin, so it would resolve against "every enemy within 20 squares of
  // the caster" rather than "every enemy within 1 square of the primary target's square".
  it('compiles the secondary as an area burst 1 centered on the primary target, not Ranged 20', () => {
    const { def } = compileSourcePower(ACID_ARROW, ACID_ARROW_HASH, {
      level: 1, className: 'wizard', abilities: WIZARD, attackBonus: 6,
    });
    assert.ok(def.secondary, 'no secondary attack compiled at all');
    assert.equal(def.secondary?.area.kind, 'areaBurst');
    assert.equal(def.secondary?.attack?.kind, 'area');
  });

  it('the primary keeps its OWN Ranged 20 — each stage reads its own line', () => {
    const { def, notAutomated } = compileSourcePower(ACID_ARROW, ACID_ARROW_HASH, {
      level: 1, className: 'wizard', abilities: WIZARD, attackBonus: 6,
    });
    assert.deepEqual(def.area, { kind: 'ranged', range: 20 });
    assert.equal((def.secondary?.area as { size?: number }).size, 1);
    // pass69 residual 2: the ORIGIN is placed now, not noted — the square is known at resolution time.
    assert.equal((def.secondary?.area as { origin?: string }).origin, 'primaryTarget');
    assert.equal(notAutomated.some(n => /centered on the primary target/i.test(n)), false,
      `the origin is claimed, so it is no longer a note; got ${JSON.stringify(notAutomated)}`);
  });

  it('the burst is PLACED on the primary target: it hits what stands beside it, and not the caster or its ally', () => {
    const { def } = compileSourcePower(ACID_ARROW, ACID_ARROW_HASH, {
      level: 1, className: 'wizard', abilities: WIZARD, attackBonus: 60,
    });
    const card = power({ ...def, id: 'acid', attack: { ...def.attack!, bonus: 60 },
      secondary: { ...def.secondary!, attack: { ...def.secondary!.attack!, bonus: 60 } } });
    const r = runner(encounter({
      battlefield: arena(22, 12),
      combatants: [
        pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 40, powers: [card] }),
        pc('ally', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 1 }),
        monster('primary', { pos: { x: 12, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 200, hp: 200 }),
        monster('beside', { pos: { x: 13, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 200, hp: 200 }),
        monster('far', { pos: { x: 17, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
      ],
    }));
    r.start();
    for (let i = 0; i < 8; i++) r.d20(19);
    for (let i = 0; i < 8; i++) r.die(8, 3);
    const before: Record<string, number> = {};
    for (const id of ['primary', 'beside', 'far', 'ally']) before[id] = r.at(id).hp;
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'acid', targetIds: ['primary'] });
    assert.ok(r.at('beside').hp < before.beside, 'a creature beside the primary target is caught by the burst');
    assert.equal(r.at('far').hp, before.far, 'a creature five squares away is not');
    assert.equal(r.at('ally').hp, before.ally, 'and the burst is nowhere near the caster — this is not a Ranged 20 from the wizard');
    // The primary takes only its OWN attack: the secondary's printed filter excludes it.
    const secondaries = r.log.map(e => e.body as { type: string; targetId?: string })
      .filter(b => b.type === 'AttackResolved' && b.targetId === 'beside');
    assert.equal(secondaries.length, 1, 'exactly one secondary swing, at the creature beside the primary');
  });

  it('the anchor is the sentence, not the card: "centered on that creature" reads the same, and an unplaceable shape is still noted', () => {
    const probe = (typeLine: string, kind = 'Area burst 1') => compilePcPower({
      id: 'p', name: 'Probe', usage: 'Daily', usageRaw: 'Daily', actionType: 'Standard Action',
      attackType: 'Ranged 10', rangeLine: 'Ranged 10', keywords: ['arcane', 'implement'], className: 'wizard', level: 1,
      target: 'One creature', attackLine: 'Intelligence vs. Reflex', hitLine: '2d6 damage.', missLine: null,
      effectLine: 'Make a secondary attack.', triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
      ...stageLinesFrom({ ' Secondary Attack': 'Intelligence vs. Fortitude', ' Secondary Target': 'Each enemy other than the primary target',
        ' Secondary Attack Type': typeLine, ' Hit': '1d6 damage.' }),
      computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Attack',
    } as PcPowerInput, { level: 1, abilities: WIZARD, weaponDieExpr: null, primaryAbility: 'int' });
    const centred = probe('Area burst 2 centered on that creature');
    assert.equal((centred.def.secondary?.area as { origin?: string; size?: number }).origin, 'primaryTarget');
    assert.equal((centred.def.secondary?.area as { size?: number }).size, 2);
    // A shape with no origin to place (a ranged pick) keeps the phrase as an honest note rather than claiming it.
    const unplaceable = probe('Ranged 5 centered on the primary target');
    assert.equal((unplaceable.def.secondary?.area as { origin?: string }).origin, undefined);
    assert.ok(unplaceable.notAutomated.some(n => /centered on the primary target/i.test(n)),
      `expected the phrase noted; got ${JSON.stringify(unplaceable.notAutomated)}`);
  });

  it('guard — the secondary DOES correctly exclude the primary target from its own target filter', () => {
    const { def } = compileSourcePower(ACID_ARROW, ACID_ARROW_HASH, {
      level: 1, className: 'wizard', abilities: WIZARD, attackBonus: 6,
    });
    assert.equal(def.secondary?.targets.count, 'each');
    assert.equal(def.secondary?.targets.filter, 'enemy');
    assert.equal(def.secondary?.targets.exclude, 'primaryTarget', 'the "other than the primary target" clause is correctly read even though the area is not');
  });
});

describe('each attack stage parses its own Attack Type line — and inherits the primary when it prints none', () => {
  // pass69 finding 9, generalised. `PcPowerInput` had no field for a stage attack-type line at all, and the
  // stage builder hardcoded the OUTER area onto every stage.
  const WIZ = { str: 8, con: 13, dex: 12, int: 18, wis: 14, cha: 11 };
  const card = (fields: Record<string, string>): PcPowerInput => ({
    id: 'probe', name: 'Probe', usage: 'Daily', usageRaw: 'Daily', actionType: 'Standard Action',
    attackType: fields['Attack Type'] ?? null, rangeLine: fields['Attack Type'] ?? null,
    keywords: ['arcane', 'implement'], className: 'wizard', level: 1,
    target: fields['Target'] ?? null, attackLine: fields['Attack'] ?? null, hitLine: fields['Hit'] ?? null,
    missLine: null, effectLine: fields['Effect'] ?? null, triggerLine: null, specialLine: null,
    requirementLine: null, sustainLine: null, ...stageLinesFrom(fields),
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Attack',
  });
  const compile = (fields: Record<string, string>) =>
    compilePcPower(card(fields), { level: 1, abilities: WIZ, weaponDieExpr: null, primaryAbility: 'int' });

  it('a primary and a secondary with DIFFERENT areas each keep their own', () => {
    const { def } = compile({
      'Attack Type': 'Ranged 10', Attack: 'Intelligence vs. Reflex', Hit: '2d6 damage.',
      ' Secondary Attack Type': 'Close burst 2', ' Secondary Attack': 'Intelligence vs. Fortitude',
      ' Secondary Target': 'Each enemy in burst', ' Hit': '1d6 damage.',
    });
    assert.deepEqual(def.area, { kind: 'ranged', range: 10 });
    assert.deepEqual(def.secondary?.area, { kind: 'closeBurst', size: 2 });
    assert.equal(def.attack?.kind, 'ranged');
    assert.equal(def.secondary?.attack?.kind, 'close');
  });

  it('a secondary that prints NO attack-type line inherits the primary area, as it always did', () => {
    const { def } = compile({
      'Attack Type': 'Ranged 10', Attack: 'Intelligence vs. Reflex', Hit: '2d6 damage.',
      ' Secondary Attack': 'Intelligence vs. Fortitude', ' Secondary Target': 'The same target', ' Hit': '1d6 damage.',
    });
    assert.deepEqual(def.secondary?.area, def.area, 'the compendium silence means "the same delivery"');
    assert.equal(def.secondary?.attack?.kind, def.attack?.kind);
  });

  it('a TERTIARY stage reads its own line too', () => {
    const { def } = compile({
      'Attack Type': 'Ranged 10', Attack: 'Intelligence vs. Reflex', Hit: '2d6 damage.',
      ' Secondary Attack': 'Intelligence vs. Fortitude', ' Hit': '1d6 damage.',
      ' Tertiary Attack Type': 'Close blast 3', ' Tertiary Attack': 'Intelligence vs. Will', '  Hit': '1d8 damage.',
    });
    assert.deepEqual(def.secondary?.secondary?.area, { kind: 'closeBlast', size: 3 });
  });
});
