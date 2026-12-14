/**
 * 0.8.318 (round 4) — heads about a creature being hit read every word they print, or are not automated.
 *
 *  - The monster hit with a word after the attack the grammar read past: "… that also includes one of its allies as a
 *    target" (Broken Builder: `targetsIncludeAlly`), "from a nonadjacent creature" (Kalryni), "from an enemy other than
 *    the grabbed creature" (the chokers), "An attack from an enemy other than the aleax's focus damages the aleax", and
 *    any "while …" condition (Myconid ×3, Dedrek, Kur) — read, or not automated (they had fired on every hit).
 *  - Still misread, now read or not automated: Dread Archer ("an enemy is hit by the archer's master"), Crocodile Cult
 *    Priest ("an ally … is killed by an enemy attack"), Laughing Shadow Groveler (an ally's own attack), Cyclops Hewer
 *    (an enemy missing the cyclops's ally), Durud Healer ("uses or is the target of"), Goblin Beast Rider ("the goblin
 *    or its mount"); Galewing ("an enemy is hit by Galewing's melee attack" is Galewing's own hit).
 *  - A ranger's "your beast companion is hit by an attack" (Defensive Posture) is the companion's hit, not the ranger's.
 *
 * Heads are quoted verbatim from the prod statblocks (the review's cache, fetched 2026-09-24) and prod cards.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.318-hit-qualifiers.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, mba, monster, pc, runner, type TriggerDef } from './harness.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';

const head = (owner: string, text: string) => parseTriggerText(text, undefined, owner);

describe('the monster hit — the word after the attack is read, or the head is not automated', () => {
  it('"that also includes one of its allies as a target" is the attack\'s own target list (Broken Builder)', () => {
    assert.deepEqual(head('Broken Builder Recruiter', 'The cultist is hit by a close or area attack that also includes one of its allies as a target.'),
      { when: 'hit', who: 'enemy', filter: { attackKind: ['close', 'area'], targetsIncludeAlly: true } });
  });

  it('an attacker that no filter can single out: not automated (Kalryni, the chokers, the aleax)', () => {
    assert.equal(head('Kalryni', 'when kalryni is hit by an attack from a nonadjacent creature'), null);
    assert.equal(head('Cavern Choker', 'The choker is hit by a melee or ranged attack from an enemy other than the grabbed creature.'), null);
    assert.equal(head('Aleax', 'An attack from an enemy other than the aleax\'s focus damages the aleax.'), null);
  });

  it('a "while …" condition no filter reads: not automated (Myconid, Dedrek, Kur, the succubi)', () => {
    assert.equal(head('Myconid Rotpriest', 'The rotpriest is hit by an attack while a myconid ally is within 5 squares of it.'), null);
    assert.equal(head('Dedrek Harskel, Lord of House Harskel', 'An enemy damages Dedrek with a melee or a ranged attack while at least one of Dedrek\'s allies is adjacent to him.'), null);
    assert.equal(head('Kur, Graveyard Grifter', 'An enemy\'s attack damages Kur while at least one undead ally is within 3 squares of him.'), null);
    assert.equal(head('Succubus', 'A melee or a ranged attack targets the succubus while it is adjacent to a creature affected by its charming kiss.'), null);
  });

  it('"while <the monster> is bloodied" is the bloodied filter (Antaegus — it had read as the monster becoming bloodied)', () => {
    assert.deepEqual(head('Antaegus', 'when an enemy damages antaegus while antaegus is bloodied'), { when: 'takesDamage', who: 'self', filter: { byEnemy: true, whileBloodied: true } });
    assert.deepEqual(head('Fortenk, Time Collector', 'An enemy damages Fortenk.'), { when: 'takesDamage', who: 'self', filter: { byEnemy: true } });
  });

  it('the attacker read on a miss, and an attack power\'s usage', () => {
    assert.deepEqual(head('Gremlin Deceiver', 'An enemy adjacent to the deceiver misses it with a melee attack.'), { when: 'enemyMissesMe', who: 'enemy', filter: { adjacent: true, attackKind: ['melee'] } });
    assert.deepEqual(head('Arstyvrax', 'when an enemy attack within 3 squares of arstyvrax misses him'), { when: 'enemyMissesMe', who: 'enemy', filter: { range: 3 } });
    assert.deepEqual(head('Beast Giant', 'An enemy damages the giant with an at-will or an encounter attack power.'), { when: 'hit', who: 'enemy', filter: { usage: ['atWill', 'encounter'] } });
  });
});

describe('still misread — now read, or not automated', () => {
  it('Dread Archer, Crocodile Cult Priest, Laughing Shadow Groveler, Cyclops Hewer, Durud Healer, Goblin Beast Rider', () => {
    assert.equal(head('Dread Archer', 'An enemy is hit by the archer\'s master.'), null);
    assert.equal(head('Crocodile Cult Priest', 'An ally within 5 squares of the priest is killed by an enemy attack.'), null);
    assert.equal(head('Laughing Shadow Groveler', 'when an ally attacks an enemy the ally has marked because of cringe'), null);
    assert.equal(head('Cyclops Hewer', 'An enemy the cyclops can see misses one of the cyclops\'s allies with a melee attack.'), null);
    assert.equal(head('Durud Healer', 'when an enemy within 3 squares of the durud healer uses or is the target of a healing power'), null);
    assert.equal(head('Goblin Beast Rider', 'The goblin or its mount is missed by a melee attack.'), null);
  });

  it('"An enemy is hit by Galewing\'s melee attack" is Galewing\'s own hit (it had read as Galewing hit)', () => {
    assert.deepEqual(head('Galewing, Fallen Angel', 'An enemy is hit by Galewing\'s melee attack.'), { when: 'hit', who: 'self', filter: { attackKind: ['melee'] } });
    assert.deepEqual(head('Helmed Horror Guard', 'An enemy is hit by the horror\'s attack.'), { when: 'hit', who: 'self' });
  });

  it('a head that ran its Effect into it ends at its period (Gravash)', () => {
    assert.deepEqual(head('Gravash, Dragonborn Swiftblade', 'Gravash is hit by a melee or ranged attack. Effect: Gravash shifts 1 square.')?.when, 'hit');
  });
});

describe('a ranger\'s beast companion hit — the companion\'s hit, not the ranger\'s', () => {
  // Prod: Defensive Posture — "Trigger: Your beast companion is hit by an attack within 20 squares of you" (Immediate
  // Interrupt); Wild Dash — "… or an enemy enters a square within 5 squares of you" (two events); Infectious Spark —
  // "Your spirit companion is hit by a melee attack" (the spirit is a conjuration: no hit event names it).
  it('reads as the companion\'s hit; a second event, or a spirit companion, is not automated', () => {
    assert.deepEqual(parseTriggerText('Your beast companion is hit by an attack within 20 squares of you', 'you'),
      { when: 'allyHit', who: 'ally', filter: { subjectCompanion: true, range: 20, rangeTo: 'ally' } });
    assert.equal(parseTriggerText('Your beast companion is hit by an attack or an enemy enters a square within 5 squares of you', 'you'), null);
    assert.equal(parseTriggerText('Your spirit companion is hit by a melee attack', 'you'), null);
  });

  it('at the table: the wolf is hit — it answers; the ranger or another ally is hit — it does not', () => {
    const posture = { ...parseTriggerText('Your beast companion is hit by an attack within 20 squares of you', 'you')!, then: { effects: [{ kind: 'heal', amount: { flat: 1 } }] }, actionCost: 'immediateInterrupt', label: 'Defensive Posture (probe)' } as TriggerDef;
    const run = (target: 'wolf' | 'hero' | 'ally'): number => {
      const r = runner(encounter({ combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 200, triggers: [posture] }),
        monster('wolf', { side: 'party', controller: 'host', ownerId: 'hero', companion: { kind: 'beast', acts: 'ownersTurn' } as never, pos: { x: 2, y: 3, elev: 0 }, maxHp: 200 }),
        pc('ally', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200, powers: [mba(40, '1d4', { id: 'orc-mba' })] }),
      ] }));
      r.start();
      r.d20(15);
      r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-mba', targetIds: [target] });
      return evs(r.log, 'TriggerFired').filter(e => e.label === 'Defensive Posture (probe)').length;
    };
    assert.equal(run('wolf'), 1);
    assert.equal(run('hero'), 0);
    assert.equal(run('ally'), 0);
  });
});
