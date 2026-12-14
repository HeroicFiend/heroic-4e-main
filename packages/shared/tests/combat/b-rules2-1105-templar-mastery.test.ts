/**
 * 0.8.351 (B-RULES2, owed 28 — 2rUtimNyqVmzBRgUIc8G): Templar's Mastery's level-10 domain features, from
 * their prod text (ID_FMP_CLASS_FEATURE_2971/2985/3444/3719/3974/3989/4004/4019, ID_TIV_CLASS_FEATURE_DRAGON_409-6 —
 * text-only rows, no rules). Migration 088 made the feat grant the right one; nothing read it.
 *
 * The trigger grammar's "a divine encounter attack power that has the X keyword" was failing loud (a keyword in the head
 * AND in the clause is an AND the OR-list could not hold). The head's keywords now go to `keywordAll` and the clause's
 * to `keyword`, which the matcher requires together. Storm, Corellon, Oghma (every target) and Torm compile; Sun, Earth,
 * Death, Selûne and Domination stay NOTED — with Selûne's "each ally adjacent to any enemy targeted by the power" kept
 * a note rather than read as the allies adjacent to the user.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/b-rules2-1105-templar-mastery.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature, type CompiledFeature } from '../../src/combat/compileFeature.js';
import { powerUseFilterFrom } from '../../src/combat/triggerText.js';
import { encounter, evs, monster, pc, power, runner, type PowerDef } from './harness.js';
import type { AbilityKey } from '../../src/combat/types.js';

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

describe('the trigger filter: head keywords AND the clause\'s keywords', () => {
  it('"a divine encounter attack power that has the force or the radiant keyword" is divine AND (force OR radiant)', () => {
    assert.deepEqual(powerUseFilterFrom('you use a divine encounter attack power that has the force or the radiant keyword'),
      { keyword: ['force', 'radiant'], keywordAll: ['divine'], usage: ['encounter'] });
    assert.deepEqual(powerUseFilterFrom('you use a power that has the fire keyword'), { keyword: ['fire'] }, 'a clause alone is as before');
    assert.equal(powerUseFilterFrom('you use a fire or cold power that has the radiant keyword'), null, 'an either-or head beside a clause still fails loud');
  });
});

describe('the nine level-10 domain features, compiled from their prod text', () => {
  it('Storm, Corellon, Oghma and Torm compile (Sun too since 0.8.353); the other four stay noted', () => {
    const verdicts = Object.fromEntries(Object.keys(PROD).map(k => [k, compile(k).verdict]));
    assert.deepEqual(verdicts, {
      // 0.8.353 (B-RULES4): Sun compiles now — a standing combat-advantage modifier (b-rules4-1106-sun-domain.test.ts).
      storm: 'automated', sun: 'automated', earth: 'noted', death: 'noted', corellon: 'automated',
      oghma: 'automated', selune: 'noted', torm: 'automated', domination: 'noted',
    });
    const storm = compile('storm').triggers[0];
    assert.deepEqual(storm.filter, { keyword: ['thunder'], keywordAll: ['divine'], usage: ['encounter'] });
    assert.deepEqual(storm.then.effects, [{ kind: 'heal', tempHp: 4, who: 'self' }], '2 + Con modifier (+2)');
    assert.equal((compile('oghma').triggers[0].then.effects[0] as { who: string }).who, 'eachTargetEnemy', 'every target of the power');
    assert.match(compile('selune').notAutomated.join(' | '), /each ally adjacent to any enemy targeted by the power/);
  });
});

describe('Storm Domain in a fight: temporary hit points only for a divine thunder encounter attack', () => {
  const strike = (id: string, keywords: string[], usage: PowerDef['usage']): PowerDef => power({
    id, name: id, keywords, usage, area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '1', type: [] } }],
  });
  const fight = () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, triggers: compile('storm').triggers,
        powers: [strike('thunder-enc', ['divine', 'thunder', 'weapon'], { kind: 'encounter' }), strike('fire-enc', ['divine', 'fire', 'weapon'], { kind: 'encounter' }),
          strike('thunder-arcane', ['arcane', 'thunder', 'weapon'], { kind: 'encounter' }), strike('thunder-atwill', ['divine', 'thunder', 'weapon'], { kind: 'atWill' })] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    return r;
  };
  for (const [id, gets] of [['thunder-enc', 4], ['fire-enc', 0], ['thunder-arcane', 0], ['thunder-atwill', 0]] as const) {
    it(`${id}: ${gets} temporary hit points`, () => {
      const r = fight();
      const events = r.do({ type: 'Attack', actorId: 'hero', powerId: id, targetIds: ['orc'] });
      assert.equal(evs(events, 'TriggerFired').filter(t => t.label === 'Level 10 storm Domain Feature').length, gets ? 1 : 0);
      assert.equal(r.at('hero').tempHp, gets);
    });
  }
});
