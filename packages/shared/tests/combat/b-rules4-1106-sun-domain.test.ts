/**
 * 0.8.353 (B-RULES4 item 4; 2rUtimNyqVmzBRgUIc8G): Templar's Mastery's Level 10 Sun Domain Feature (prod
 * ID_FMP_CLASS_FEATURE_2985, read Nov 6): "Whenever you use a divine encounter attack power that has the radiant
 * keyword, you have combat advantage against the power's targets." The power's attacks are made only against its
 * targets, so this is a standing combat-advantage modifier on divine radiant encounter attacks (usedPowerStanding.ts).
 *
 * Of the nine level-10 features (prod text re-read Nov 6, identical to B-RULES2's), five now compile: Storm, Sun,
 * Corellon, Oghma, Torm. Earth (a trigger filtered on the defense attacked), Death (a pick of a BLOODIED adjacent enemy at
 * the start of the turn), Selûne (allies adjacent to the power's targets) and Domination (bloody-or-drop with a fear
 * power, push each enemy within 2) stay NOTED — the engine has no filter or pick for those parts.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/b-rules4-1106-sun-domain.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature, type CompiledFeature } from '../../src/combat/compileFeature.js';
import { predicateFromUseFilter, usedPowerCombatAdvantage } from '../../src/combat/usedPowerStanding.js';
import { encounter, monster, pc, power, runner, type PowerDef } from './harness.js';
import type { AbilityKey, Legality } from '../../src/combat/types.js';

const AB = { str: 10, con: 14, dex: 10, int: 10, wis: 18, cha: 12 } as Record<AbilityKey, number>;
const PROD: Record<string, string> = {
  storm: 'Whenever you use a divine encounter attack power that has the thunder keyword, you gain temporary hit points equal to 2 + your Constitution modifier.',
  sun: "Whenever you use a divine encounter attack power that has the radiant keyword, you have combat advantage against the power's targets.",
  earth: 'Whenever you use a melee divine encounter attack power that attacks Fortitude defense, any target you hit also grants combat advantage until the end of your next turn.',
  death: 'At the start of each of your turns, you can use a free action to deal necrotic damage to one adjacent bloodied enemy. The necrotic damage equals your Constitution modifier.',
  corellon: 'When you use a divine encounter attack power that has the force or the radiant keyword, you can teleport 1 square as a free action.',
  oghma: 'Whenever you use a divine encounter attack power that has the psychic keyword, each target of the power grants combat advantage until the end of your next turn.',
  selune: 'Whenever you use a divine encounter attack power that has the radiant keyword, each ally adjacent to any enemy targeted by the power gains temporary hit points equal to your Constitution modifier.',
  torm: 'Whenever you use a divine encounter attack power, each ally within 5 squares of you can shift 1 square as a free action.',
  domination: 'Whenever you use a divine attack power that has the fear keyword to bloody an enemy or reduce a non-minion enemy to 0 hit points, you can push each enemy within 2 squares of you up to 3 squares as a free action. Creatures that are immune to fear ignore this effect.',
};
const compile = (key: string): CompiledFeature => compileFeature(
  { id: key, name: `Level 10 ${key} Domain Feature`, kind: 'classFeature', text: PROD[key], hasBuilderRules: false, level: 10 } as never,
  { level: 10, abilities: AB, className: 'cleric' } as never);

describe('the nine level-10 domain features: five compile', () => {
  it('Storm, Sun, Corellon, Oghma and Torm automated; Earth, Death, Selûne, Domination noted', () => {
    const verdicts = Object.fromEntries(Object.keys(PROD).map(k => [k, compile(k).verdict]));
    assert.deepEqual(verdicts, {
      storm: 'automated', sun: 'automated', earth: 'noted', death: 'noted', corellon: 'automated',
      oghma: 'automated', selune: 'noted', torm: 'automated', domination: 'noted',
    });
    const sun = compile('sun');
    assert.equal(sun.triggers.length, 0, 'no trigger: a standing modifier');
    assert.deepEqual(sun.modifiers.map(m => [m.applies, m.value, m.predicate]), [['combatAdvantage', 1,
      { kind: 'and', all: [{ kind: 'keyword', any: ['radiant'] }, { kind: 'keyword', any: ['divine'] }, { kind: 'usage', any: ['encounter'] }] }]]);
  });
  it('the reader converts only a keyword/usage/kind/name head and only the "against the power\'s targets" body', () => {
    assert.equal(usedPowerCombatAdvantage({ when: 'usedPower', who: 'self', filter: { keyword: ['fire'] } }, 'you have combat advantage against the target', 'x'), null);
    assert.equal(usedPowerCombatAdvantage({ when: 'hit', who: 'self', filter: { keyword: ['fire'] } }, "you have combat advantage against the power's targets", 'x'), null);
    assert.equal(predicateFromUseFilter({ keyword: ['fire'], oncePerTurn: true }), null, 'a budget is not a scope — it stays a trigger');
    assert.deepEqual(predicateFromUseFilter({ attackKind: ['melee'] }), { kind: 'attackType', any: ['melee'] });
  });
});

describe('Sun Domain at the table: combat advantage on divine radiant encounter attacks only', () => {
  const strike = (id: string, keywords: string[], usage: PowerDef['usage']): PowerDef => power({
    id, name: id, keywords, usage, area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 5, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '1', type: [] } }],
  });
  const preview = (powerId: string): { ca: boolean; reasons: string[] } => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, modifiers: compile('sun').modifiers,
        powers: [strike('radiant-enc', ['divine', 'radiant', 'weapon'], { kind: 'encounter' }), strike('fire-enc', ['divine', 'fire', 'weapon'], { kind: 'encounter' }),
          strike('radiant-arcane', ['arcane', 'radiant', 'weapon'], { kind: 'encounter' }), strike('radiant-atwill', ['divine', 'radiant', 'weapon'], { kind: 'atWill' })] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    const l: Legality = r.check({ type: 'Attack', actorId: 'hero', powerId, targetIds: ['orc'] });
    const t = l.preview?.perTarget?.[0];
    assert.ok(t, `no preview: ${l.reasons.join('; ')}`);
    return { ca: t.ca, reasons: t.caReasons };
  };
  for (const [id, gets] of [['radiant-enc', true], ['fire-enc', false], ['radiant-arcane', false], ['radiant-atwill', false]] as const) {
    it(`${id}: ${gets ? 'combat advantage' : 'none'}`, () => {
      const p = preview(id);
      assert.equal(p.ca, gets, p.reasons.join(', '));
      if (gets) assert.ok(p.reasons.some(x => /Level 10 sun Domain Feature: combat advantage/.test(x)), p.reasons.join(', '));
    });
  }
});
