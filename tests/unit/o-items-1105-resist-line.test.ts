/**
 * 0.8.351 (lane O-ITEMS — rIfnIlKMjK16hZ7r8Y0A): the compendium stat block's Resist line keeps a variable
 * resistance's uses and type list, so the engine can lift it to the Variable Resistance power
 * (packages/shared/src/combat/readers/monster-traits-1105.ts). Spellings from production stat blocks (2026-11-05).
 *
 * Run: node --import tsx --test tests/unit/o-items-1105-resist-line.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCompendiumMonster } from '../../packages/client/src/utils/compendiumMonster.ts';

const block = (name: string, resist: string) => ({
  id: name, name, category: 'monster', level: 10, fields: { Name: name, Level: '10' },
  description: `<h1 class=monster>${name}<br/><span class=type>Large elemental humanoid (demon)</span><br/><span class=level>Level 10 Brute</span></h1><p class=flavor><b>HP</b> 130; <b>Bloodied</b> 65<br><b>AC</b> 22; <b>Fortitude</b> 23, <b>Reflex</b> 20, <b>Will</b> 20<br><b>Resist</b> ${resist}<br><b>Speed</b> 6</p>`,
}) as never;

const resistOf = (resist: string) => parseCompendiumMonster(block('Probe Fiend', resist))!.resistances;

test('"15 variable (2/encounter)" keeps its two uses; the fire beside it is unchanged', () => {
  assert.deepEqual(resistOf('15 fire, 15 variable (2/encounter)'), [{ type: 'variable', value: 15, uses: 2 }, { type: 'fire', value: 15 }]);
});

test('"variable 10 (1/encounter)" after "psychic 10" (Ilyanma); no count; "see Monster Manual"', () => {
  assert.deepEqual(resistOf('psychic 10, variable 10 (1/encounter)'), [{ type: 'variable', value: 10, uses: 1 }, { type: 'psychic', value: 10 }]);
  assert.deepEqual(resistOf('10 variable'), [{ type: 'variable', value: 10 }]);
  assert.deepEqual(resistOf('20 variable (3/encounter; see Monster Manual)'), [{ type: 'variable', value: 20, uses: 3 }]);
});

test("its own type list (Angel of Tiamat's Vengeance); a growing resistance is left as its own row (Scathebeast)", () => {
  assert.deepEqual(resistOf('15 radiant; 15 variable (1/ encounter, acid, cold, fire, lightning, or poison only; see “Resist,” Monster Manual, page 282)'),
    [{ type: 'variable', value: 15, uses: 1, types: ['acid', 'cold', 'fire', 'lightning', 'poison'] }, { type: 'radiant', value: 15 }]);
  assert.deepEqual(resistOf('5 variable. Each time a scathebeast resists damage, its resistance to that damage type increases by 5 until the end of the encounter.'),
    [{ type: 'growing variable', value: 5 }]);
});
