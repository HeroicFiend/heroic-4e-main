/**
 * S13b — what the class matrix at level 15 found in the monster compiler (Update 1, Phase 13).
 *
 * Two paragon-band statblocks read wrong through the one grammar, and each took seats off the matrix:
 *
 *  - Troll Healing ("if the troll is dropped to 0 hit points by an attack that does not deal acid or fire damage,
 *    it falls unconscious until the start of its next turn") had compiled as `attacked` → the ATTACKER falls
 *    unconscious. The wizard, the fighter and the cavalier "wiped" at full hit points the moment they hit a troll.
 *  - The Ghost Tentacle's Slam ("the target is grabbed. While grabbing a creature, the tentacle can use slam only
 *    against that creature.") had compiled a `usePower Slam` rider on its own Hit line: every hit slammed again,
 *    the hexblade went from 39 to -57 in one turn, and the rider then turned on the tentacle's own allies.
 *
 * The rules: a passive "is dropped/reduced to 0 hit points" and an attack-as-subject "reduces the <owner> to 0"
 * are the owner's own `drops`; a "use/make" clause under a modal or followed by "only" is a restriction, never a
 * rider; a power never uses itself from its own hit line. Records replay from their compiled setups, so no
 * ENGINE_SCHEMA bump.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { parseCompendiumMonster } from '../../../client/src/utils/compendiumMonster.js';
import { compileMonster } from '../../src/combat/compileMonster.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import type { Monster, MonsterPower } from '../../src/monsterTypes.js';

function base(): Monster {
  const html = readFileSync(new URL('./fixtures/kobold-dragonshield.html', import.meta.url), 'utf8');
  const m = parseCompendiumMonster({ id: 'kobold-dragonshield', name: 'kobold-dragonshield', level: null, fields: {}, description: html });
  assert.ok(m, 'fixture did not parse');
  return m;
}
const power = (over: Partial<MonsterPower> & { id: string; name: string }): MonsterPower => ({
  actionType: 'standard', usage: 'at-will', keywords: [], sortOrder: 0, ...over,
});

describe('S13b — Troll Healing is the troll\'s own drop, not the attacker\'s', () => {
  const SPELLINGS = [
    'If the orc troll shaman is dropped to 0 hit points by an attack that does not deal acid or fire damage, it falls prone and remains at 0 hit points until the start of its next turn, when it regains 5 hit points.',
    'Whenever an attack that doesn\'t deal acid or fire damage reduces the troll to 0 hit points, the troll does not die and instead falls unconscious until the start of its next turn, when it returns to life with 1 hit point.',
  ];
  for (const text of SPELLINGS) {
    // The trait compiler hands the parser the clause before the comma, without its "If" / "Whenever".
    const head = text.replace(/^(?:if|whenever)\s+/i, '').split(',')[0];
    it(`parseTriggerText: "${head.slice(0, 60)}…" is drops / self`, () => {
      const t = parseTriggerText(head, 'troll');
      assert.ok(t, 'a trigger');
      assert.equal(t.when, 'drops');
      assert.equal(t.who, 'self');
    });
    it(`compileMonster: "${text.slice(0, 40)}…" never puts a condition on the attacker`, () => {
      const m = base();
      const c = compileMonster({ ...m, name: 'Ice Troll', powers: [power({ id: 'p1', name: 'Maul', attackType: 'melee', range: 'Melee 2', targets: 'One creature', attackBonus: 20, defense: 'AC', hitDamage: '2d8 + 6 damage' })],
        traits: [{ id: 't1', name: 'Troll Healing', description: text, keywords: ['healing'] }] });
      const attacked = c.passives.triggers.filter(t => t.label === 'Troll Healing' && t.when === 'attacked');
      assert.equal(attacked.length, 0, `no attacked trigger: ${JSON.stringify(c.passives.triggers)}`);
      const own = c.passives.triggers.find(t => t.label === 'Troll Healing');
      if (own) {
        assert.equal(own.when, 'drops');
        for (const e of own.then.effects) assert.notEqual((e as { who?: string }).who, 'target', `an effect on the attacker: ${JSON.stringify(e)}`);
      }
    });
  }
  it('the S2b spellings keep their sides', () => {
    assert.equal(parseTriggerText('when an enemy marked by you drops to 0 hit points')?.when, 'enemyDrops');
    assert.equal(parseTriggerText('when an ally within 3 squares is reduced to 0 hit points')?.when, 'allyDrops');
    assert.equal(parseTriggerText('when you reduce an enemy to 0 hit points')?.when, 'selfKills');
    assert.equal(parseTriggerText('when you drop to 0 hit points')?.when, 'drops');
  });
  it('"you drop below 1 hit point from this damage" is the drop, not a hit; a companion\'s drop fails loud', () => {
    // Child of the Night (the seated vampires): the singular "hit point" had read as a hit the vampire lands.
    const t = parseTriggerText('you drop below 1 hit point from this damage');
    assert.equal(t?.when, 'drops');
    assert.equal(t?.who, 'self');
    // Fey Beast Tamer: the companion's drop has no event of its own.
    assert.equal(parseTriggerText('you die or your companion drops below 1 hit point'), null);
    // The Reaver's level 5 feature: the owner's own kill; an ally's kill (Gruumsh's Battle Fury) has no event.
    assert.equal(parseTriggerText('you reduce an enemy below 1 hit point')?.when, 'selfKills');
    assert.equal(parseTriggerText('an ally within 3 squares of you drops a creature below 1 hit point'), null);
  });
});

describe('S13b — "can use slam only against that creature" is a restriction, not a rider', () => {
  const tentacle = (hitEffect: string) => compileMonster({ ...base(), name: 'Ghost Tentacle', traits: [], powers: [
    power({ id: 'p1', name: 'Slam', attackType: 'melee', range: 'Melee 1', targets: 'One creature', attackBonus: 21, defense: 'AC', hitDamage: '12 damage', hitEffect }),
    power({ id: 'p2', name: 'Insubstantial Slithering', actionType: 'move', effect: 'The tentacle shifts 3 squares.', sortOrder: 1 }),
  ] });
  it('the Ghost Tentacle\'s Slam grabs and does not slam again', () => {
    const c = tentacle('the target is grabbed (escape DC 22). While grabbing a creature, the tentacle can use slam only against that creature.');
    const slam = c.powers.find(p => p.name === 'Slam');
    assert.ok(slam, 'Slam compiled');
    assert.ok(!slam.hit.some(e => e.kind === 'usePower'), `no usePower on the hit line: ${JSON.stringify(slam.hit)}`);
    assert.ok(slam.hit.some(e => e.kind === 'grab'), 'the grab stays');
    assert.match((slam.notAutomated ?? []).join(' | '), /only against that creature/i);
  });
  it('a real "uses slam twice" rider on another power still fires', () => {
    const c = compileMonster({ ...base(), name: 'Ghost Tentacle', traits: [], powers: [
      power({ id: 'p1', name: 'Slam', attackType: 'melee', range: 'Melee 1', targets: 'One creature', attackBonus: 21, defense: 'AC', hitDamage: '12 damage' }),
      power({ id: 'p2', name: 'Flurry', effect: 'The tentacle uses slam twice.', sortOrder: 1 }),
    ] });
    const flurry = c.powers.find(p => p.name === 'Flurry');
    assert.ok(flurry, 'Flurry compiled');
    assert.deepEqual(flurry.effect.filter(e => e.kind === 'usePower'), [{ kind: 'usePower', power: 'Slam', times: 2 }]);
  });
  it('"cannot use slam against…" is a restriction; "uses slam against the target" is the rider', () => {
    const c = compileMonster({ ...base(), name: 'Ghost Tentacle', traits: [], powers: [
      power({ id: 'p1', name: 'Slam', attackType: 'melee', range: 'Melee 1', targets: 'One creature', attackBonus: 21, defense: 'AC', hitDamage: '12 damage' }),
      power({ id: 'p2', name: 'Hold', effect: 'The tentacle cannot use slam against a creature it is not grabbing.', sortOrder: 1 }),
      power({ id: 'p3', name: 'Lash', effect: 'The tentacle uses slam against the target.', sortOrder: 2 }),
    ] });
    assert.ok(!c.powers.find(p => p.name === 'Hold')!.effect.some(e => e.kind === 'usePower'), 'the restriction is left to fail loud');
    assert.match((c.powers.find(p => p.name === 'Hold')!.notAutomated ?? []).join(' | '), /cannot use slam/i);
    assert.ok(c.powers.find(p => p.name === 'Lash')!.effect.some(e => e.kind === 'usePower' && e.power === 'Slam'), 'the plain rider still compiles');
  });
});
