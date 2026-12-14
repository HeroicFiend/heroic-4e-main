/**
 * A functional template with a keyword prerequisite and two granted powers (the shape the Archangel template was
 * added in, tracker yewz3vtN9975eul1Xp0k). Since 0.8.369 the templates are site content; this tests our code —
 * the prerequisite check, the elite promotion and the granted powers — with a made-up template of the same shape.
 *
 * Run: node --import tsx --test tests/unit/archangel-template.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyFunctionalTemplate, isFunctionalTemplateList, meetsPrereq, type FunctionalTemplate,
} from '../../packages/client/src/data/monsterFunctionalTemplates.ts';
import { contentProblems } from '../../packages/client/src/data/monsterContentOps.ts';
import { createDefaultMonster, type Monster } from '../../packages/shared/src/monsterTypes.ts';

/** A made-up template: any "bright" creature, or an immortal humanoid, may take it. */
const GLOWING_WARDEN: FunctionalTemplate = {
  id: 'glowing-warden', name: 'Glowing Warden', group: 'Functional Templates (Stand-in Book)',
  summary: 'A made-up template for tests.', roleLine: 'Elite Controller', prerequisite: 'Bright',
  prereq: "has(keywords, 'bright') || (origin == 'immortal' && type == 'humanoid')",
  defenses: {}, hpPerLevel: 8,
  ops: [
    { op: 'power', power: {
      name: 'Rushing Step', actionType: 'triggered', usage: 'at-will', triggerAction: 'free',
      triggerCondition: 'when an ally within 5 squares drops to 0 hit points',
      effect: 'The warden shifts 2 squares and makes a melee basic attack.',
    } },
    { op: 'power', power: {
      name: 'Dazzling Ring', usage: 'encounter', keywords: ['radiant'], attackType: 'close', range: 'Close burst 5',
      targets: 'enemies', attackBonus: '{{ level + 4 }}', defense: 'Will',
      hitDamage: '1d8 + {{ mod(wis) }} radiant damage', hitEffect: 'The target is dazed until the end of the warden’s next turn.',
    } },
  ],
};

/** A level 8 immortal humanoid with the "bright" keyword, Wis 14, Con 18. */
function bright(): Monster {
  return {
    ...createDefaultMonster('test'),
    id: 'bright', name: 'Lantern Sentinel', level: 8, hp: 88, bloodiedValue: 44, xp: 350,
    role: 'soldier', groupRole: 'standard', type: 'humanoid', origin: 'immortal', keywords: ['bright'],
    abilities: { str: 23, con: 18, dex: 20, int: 12, wis: 14, cha: 15 },
    powers: [], traits: [], tags: [], resistances: [], immunities: [], vulnerabilities: [], senses: [],
  } as Monster;
}

test('the stand-in template passes the shape test and the full check', () => {
  assert.ok(isFunctionalTemplateList([GLOWING_WARDEN]));
  assert.deepEqual(contentProblems('monster-functional-templates', [GLOWING_WARDEN]), []);
});

test('the prerequisite: the keyword, or an immortal humanoid; anything else warns', () => {
  assert.equal(meetsPrereq(GLOWING_WARDEN, bright()), true);
  assert.equal(meetsPrereq(GLOWING_WARDEN, { ...bright(), keywords: [] } as Monster), true, 'immortal humanoid without the keyword');
  assert.equal(meetsPrereq(GLOWING_WARDEN, { ...bright(), keywords: [], origin: 'natural' } as Monster), false, 'a natural humanoid does not qualify');
  assert.equal(meetsPrereq({ ...GLOWING_WARDEN, prereq: undefined }, { ...bright(), keywords: [], origin: 'natural' } as Monster), true, 'no check: always met');
  assert.equal(meetsPrereq({ ...GLOWING_WARDEN, prereq: 'nonsense(' }, bright()), true, 'an unreadable check warns nobody');
});

test('applying it to a standard monster makes it elite with +8 HP per level + Con and the two powers in order', () => {
  const m = bright();
  applyFunctionalTemplate(m, GLOWING_WARDEN, { hp: 88, ac: 24, fortitude: 22, reflex: 20, will: 19 }, [GLOWING_WARDEN]);
  assert.equal(m.groupRole, 'elite');
  assert.equal(m.hpOverride, 88 + 8 * 8 + 18, 'base + 8/level + Constitution score');
  assert.equal(m.hp, m.hpOverride);
  assert.equal(m.bloodiedValue, Math.floor(m.hpOverride! / 2));
  assert.ok(m.tags.includes('Glowing Warden'));
  assert.equal(m.name, 'Lantern Sentinel Glowing Warden');
  assert.deepEqual(m.powers.map(p => p.name), ['Rushing Step', 'Dazzling Ring']);
  const step = m.powers[0];
  assert.equal(step.actionType, 'triggered');
  assert.equal(step.usage, 'at-will');
  assert.equal(step.triggerAction, 'free');
  const ring = m.powers[1];
  assert.equal(ring.usage, 'encounter');
  assert.deepEqual(ring.keywords, ['radiant']);
  assert.equal(ring.range, 'Close burst 5');
  assert.equal(ring.attackBonus, 8 + 4, 'a lone placeholder stays a number');
  assert.equal(ring.hitDamage, '1d8 + 2 radiant damage', 'Wisdom 14 is +2');
  assert.ok(ring.sortOrder > step.sortOrder, 'granted powers keep their order');
  assert.match(ring.id, /^tpl-dazzling-ring-/);
});

test('applying it twice does nothing the second time', () => {
  const m = bright();
  const base = { hp: 88, ac: 24, fortitude: 22, reflex: 20, will: 19 };
  applyFunctionalTemplate(m, GLOWING_WARDEN, base, [GLOWING_WARDEN]);
  const after = JSON.stringify(m);
  applyFunctionalTemplate(m, GLOWING_WARDEN, base, [GLOWING_WARDEN]);
  assert.equal(JSON.stringify(m), after);
});
