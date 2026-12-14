/**
 * 0.8.318 (monster heads) — a monster's triggered power calls itself by its name ("the harpy", "Rook", "it"), and the
 * heads that turn on that name are read in one grammar (`monsterNamedHead`, triggerText.ts):
 *
 *  - the monster ACTING ("The harpy hits with a melee or ranged attack") is its own hit / miss / crit / charge — it had
 *    read as the monster being hit or missed;
 *  - the attack that LEAVES THE MONSTER OUT ("An enemy marked by the guard makes an attack that doesn't include the
 *    guard") is `enemyAttacksOther` with the mark, range and adjacency kept — it had read as the monster attacked, or
 *    (pronoun spelling) dropped the mark;
 *  - an attack on the monster's ALLY, in either voice, is the ally's event;
 *  - a mount's rider, another creature's possessive ("the guardian's master") and every word no filter checks leave
 *    the head not automated.
 *
 * Heads are quoted verbatim from the prod statblocks (the review's cache of 3,409 entries, fetched 2026-09-24).
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.318-monster-heads.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, mba, pc, runner, type PowerDef, type TriggerDef } from './harness.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import type { EncounterEvent } from '../../src/combat/types.js';
import type { Monster, MonsterPower } from '../../src/monsterTypes.js';

/** The head as the monster compiler reads it: no actor name, the monster's own name for its subject phrases. */
const head = (owner: string, text: string) => parseTriggerText(text, undefined, owner);

/** A minimal Monster carrying the powers under test (compile-monster.test.ts's shape); powers default to standard. */
function monsterWith(name: string, powers: Array<Partial<MonsterPower> & { name: string }>): Monster {
  return {
    id: 'test', name, level: 5, role: 'soldier', groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
    abilities: { str: 16, con: 14, dex: 12, int: 10, wis: 12, cha: 10 },
    hp: 60, bloodiedValue: 30, ac: 21, fortitude: 18, reflex: 17, will: 16,
    speed: 6, speedModifiers: [], initiative: 4, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 2, senses: [], languages: [], skills: {},
    equipment: [], alignment: 'evil', xp: 200, tags: [],
    createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: powers.map((p, i) => ({ id: `p${i + 1}`, actionType: 'standard', usage: 'at-will', keywords: [], sortOrder: i, ...p })) as MonsterPower[],
    traits: [],
  } as Monster;
}
const triggersOf = (m: Monster, power: string): TriggerDef[] =>
  compileMonster(m).powers.filter(p => p.name === power && p.trigger).map(p => p.trigger!);
const notesOf = (m: Monster, power: string): string =>
  compileMonster(m).powers.filter(p => p.name === power).flatMap(p => p.notAutomated ?? []).join(' | ');
const firedCount = (events: EncounterEvent[], label: string): number => evs(events, 'TriggerFired').filter(e => e.label === label).length;

const claw = { name: 'Claw', range: 'Melee 1', attackType: 'melee', attackBonus: 30, defense: 'AC', hitDamage: '1d6 + 2 damage', targets: 'One creature' } as const;
const bite = { name: 'Bite', range: 'Melee 1', attackType: 'melee', attackBonus: 30, defense: 'AC', hitDamage: '1d6 + 2 damage', targets: 'One creature' } as const;

// ── the monster acting ──────────────────────────────────────────────────────────────────────────────────────────────

describe('monster heads — "the X hits …" is the monster\'s own attack', () => {
  it('hits / misses / crits / hits or misses, with the printed kind, basic, CA and turn', () => {
    assert.deepEqual(head('Cackling Harpy', 'The harpy hits with a melee or ranged attack.'), { when: 'hit', who: 'self', filter: { attackKind: ['melee', 'ranged'] } });
    assert.deepEqual(head('Rook', 'Rook hits an enemy granting combat advantage to him.'), { when: 'hit', who: 'self', filter: { requiresCA: true } });
    assert.deepEqual(head('Regina Tress', 'Regina hits with an attack against an enemy granting her combat advantage.'), { when: 'hit', who: 'self', filter: { requiresCA: true } });
    assert.deepEqual(head('Elder Eye Cult Berserker', 'The berserker hits with a melee basic attack.'), { when: 'hit', who: 'self', filter: { basic: 'melee' } });
    assert.deepEqual(head('Drow Shadowblade', 'The shadowblade misses an enemy with a melee attack.'), { when: 'missed', who: 'self', filter: { attackKind: ['melee'] } });
    assert.deepEqual(head('Keak, Gnome Scout', 'Keak hits or misses with a melee attack or ranged attack on his turn.'),
      { when: 'afterAttack', who: 'self', filter: { attackKind: ['melee', 'ranged'], ownTurn: true } });
    assert.deepEqual(head('Wilden Ancient', 'The ancient hits an enemy with a close or an area attack.'), { when: 'hit', who: 'self', filter: { attackKind: ['close', 'area'] } });
    assert.deepEqual(head('Broken Builder Defiler', 'The defiler misses with an attack roll.'), { when: 'missed', who: 'self' });
  });

  it('"deals damage", "damages" and the possessive "\'s attack" are its own hit', () => {
    assert.deepEqual(head('Half-Orc Hunter', 'The hunter deals damage with an attack.'), { when: 'hit', who: 'self' });
    assert.deepEqual(head('Marok, Half-Orc Death Mage', 'Marok damages an enemy with an attack'), { when: 'hit', who: 'self' });
    assert.deepEqual(head('Half-Orc Headsplitter', "The headsplitter's attack deals damage."), { when: 'hit', who: 'self' });
    assert.deepEqual(head('Thorsk, Half-Orc Enforcer', "Thorsk's attack damages an enemy."), { when: 'hit', who: 'self' });
  });

  it('a charge attack is its own charge that hit', () => {
    assert.deepEqual(head('Armanite Lancer', 'The lancer hits a creature with a charge attack.'), { when: 'charged', who: 'self', filter: { onlyOnHit: true } });
    // The goblin IS the stat block (a goblin riding a wolf): its own charge, not a rider's.
    assert.deepEqual(head('Goblin Wolf Rider', 'The goblin hits with a charge attack.'), { when: 'charged', who: 'self', filter: { onlyOnHit: true } });
  });

  it('a named power, a keyword or "a basic attack" is carried for the compiler to resolve (ownPowers)', () => {
    assert.deepEqual(head('Dragonborn Soldier', 'The dragonborn misses an enemy with longsword.'), { when: 'missed', who: 'self', ownPowers: { names: ['longsword'] } });
    assert.deepEqual(head('Su Sentinel', 'The sentinel hits with claw or flashing talons.'), { when: 'hit', who: 'self', ownPowers: { names: ['claw', 'flashing talons'] } });
    assert.deepEqual(head('Nibenay, Sorcerer-King', "Nibenay hits and deals damage to an enemy with dragon's talon or ego whip."),
      { when: 'hit', who: 'self', ownPowers: { names: ["dragon's talon", 'ego whip'] } });
    assert.deepEqual(head('Moghadam', 'Moghadam scores a critical hit with blade of vengeance.'), { when: 'crit', who: 'self', ownPowers: { names: ['blade of vengeance'] } });
    assert.deepEqual(head('Cerunnos, the Horned Lord', 'Cerunnos hits with a spear attack.'), { when: 'hit', who: 'self', ownPowers: { names: ['spear'] } });
    assert.deepEqual(head('Blue Arcanian', 'The arcanian hits an enemy with an implement attack.'), { when: 'hit', who: 'self', ownPowers: { keywords: ['implement'] } });
    assert.deepEqual(head('Kenzo Harima', 'Kenzo hits with a basic attack.'), { when: 'hit', who: 'self', ownPowers: { basicAny: true } });
    assert.deepEqual(head('Olaf, Dwarf Guard Leader', 'Olaf hits with maul during his turn.'), { when: 'hit', who: 'self', filter: { ownTurn: true }, ownPowers: { names: ['maul'] } });
    assert.deepEqual(head('Blightborn Thorndrake', 'when the blightborn hits a target with its poison bite'), { when: 'hit', who: 'self', ownPowers: { names: ['poison bite'] } });
  });

  it('what no filter checks is not automated: a bloodied or evil-eyed victim, an ally nearby (an opportunity attack is read since 0.8.353)', () => {
    // 0.8.353 (T-MONSTER-TRIG): the opportunity attack is a filter now (`filter.opportunity`, carried on the attack's payload
    // since 0.8.342) — Brutal Intercept answers the warrior's own opportunity-attack hit (readers/ownActHeads-1106.ts).
    assert.deepEqual(head('Banesworn Warrior', 'when the banesworn warrior hits with an opportunity attack'), { when: 'hit', who: 'self', filter: { opportunity: true } });
    assert.equal(head('Sword Guardian', 'The guardian hits a bloodied creature with slashing blade.'), null);
    assert.equal(head('Cyclops Rambler', 'The cyclops hits a creature affected by its evil eye.'), null);
    assert.equal(head('High Consort', 'The consort misses with shadow blast or cage of shadows while an ally is within 2 squares of her.'), null);
  });

  it('a mount\'s rider is another creature: not automated', () => {
    assert.equal(head('Thorny', "The thorny's rider hits an enemy with a melee attack."), null);
    assert.equal(head('Dire Boar', 'The dire boar has a friendly rider of 6th level or higher mounted on it, and the rider hits with a charge attack.'), null);
    assert.equal(head('Bone Crown Behemoth', 'The bone crown has a friendly rider of 6th level or higher mounted on it, and the rider hits with a charge attack.'), null);
    assert.equal(head('Lord Durven Graef', "when durven's mount is hit by a melee attack"), null);
  });

  it('the name\'s own words, possessive included, and a bare definite noun for the owner', () => {
    assert.deepEqual(head("Najala's Gate", "An enemy hits Najala's Gate with an attack."), { when: 'hit', who: 'enemy' });
    assert.deepEqual(head("Balcoth's Corpus", 'when an enemy hits balcoth with a melee attack'), { when: 'hit', who: 'enemy', filter: { attackKind: ['melee'] } });
    assert.deepEqual(head('Exalted Brain in a Jar', 'when an enemy hits the exalted brain in a jar with a melee attack'), { when: 'hit', who: 'enemy', filter: { attackKind: ['melee'] } });
    assert.deepEqual(head('Gold Hollow Wyrm', 'when an enemy hits the dragon with a melee or ranged attack'), { when: 'hit', who: 'enemy', filter: { attackKind: ['melee', 'ranged'] } });
    assert.deepEqual(head('Squamous Spewer', 'when an enemy attacks the spitter'), { when: 'attacked', who: 'enemy' });
  });

  it('a PC head is untouched (the monster grammar runs only for a monster\'s own name)', () => {
    assert.deepEqual(parseTriggerText('The harpy hits with a melee or ranged attack.', 'you'), parseTriggerText('The harpy hits with a melee or ranged attack.', 'you'));
    const pcHead = parseTriggerText('An enemy marked by you makes an attack that does not include you as a target', 'you');
    assert.ok(pcHead && !('ownMark' in pcHead) && !('ownPowers' in pcHead));
  });
});

// ── another creature attacking the monster ─────────────────────────────────────────────────────────────────────────

describe('monster heads — an enemy attacking the monster keeps every qualifier it prints', () => {
  it('position, bloodied, kinds, weapon, the owner\'s turn, reach', () => {
    assert.deepEqual(head('Azer Blackguard', 'An adjacent enemy hits the bloodied azer with an attack.'), { when: 'hit', who: 'enemy', filter: { adjacent: true, whileBloodied: true } });
    assert.deepEqual(head('Karkothi Darkthane', 'An enemy adjacent to the darkthane hits the darkthane with an attack.'), { when: 'hit', who: 'enemy', filter: { adjacent: true } });
    assert.deepEqual(head('Tembo', 'An enemy hits the tembo with a melee or a ranged attack.'), { when: 'hit', who: 'enemy', filter: { attackKind: ['melee', 'ranged'] } });
    assert.deepEqual(head('Black Pudding', 'An enemy hits the pudding with a weapon attack.'), { when: 'hit', who: 'enemy', filter: { weaponOnly: true } });
    assert.deepEqual(head('Viktor Mazan', 'An adjacent enemy hits Viktor with a melee attack using a melee weapon.'),
      { when: 'hit', who: 'enemy', filter: { adjacent: true, attackKind: ['melee'], weaponOnly: true } });
    assert.deepEqual(head('Cerunnos, the Horned Lord', 'An enemy attacks Cerunnos during his turn.'), { when: 'attacked', who: 'enemy', filter: { ownTurn: true } });
    assert.deepEqual(head('Cobrul Uthgren, the Wrath of Turaglas', 'when an adjacent foe targets uthgren with a melee attack'),
      { when: 'attacked', who: 'enemy', filter: { adjacent: true, attackKind: ['melee'] } });
  });

  it('"hits or misses the X", either voice, is the attack on it whichever way it went (it was a miss alone)', () => {
    assert.deepEqual(head('Joplin the Sly', 'An adjacent enemy hits or misses Joplin with a melee attack.'), { when: 'afterAttack', who: 'enemy', filter: { adjacent: true, attackKind: ['melee'] } });
    assert.deepEqual(head('Geryon, the Broken Beast', 'when an enemy within reach hits or misses geryon'), { when: 'afterAttack', who: 'enemy', filter: { withinOwnerReach: true } });
    assert.deepEqual(head('Beholder Spawn', 'The spawn is hit or missed by a close or an area attack.'), { when: 'afterAttack', who: 'enemy', filter: { attackKind: ['close', 'area'] } });
    assert.deepEqual(head('Valsath', 'when hit or missed by a melee attack'), { when: 'afterAttack', who: 'enemy', filter: { attackKind: ['melee'] } });
  });

  it('a passive head about the monster itself is left to the rest of the grammar, as before', () => {
    assert.deepEqual(head('Chain Devil (Kyton)', 'The chain devil is the target of a melee attack.'), { when: 'attacked', who: 'enemy', filter: { attackKind: ['melee'] } });
  });

  it('flanking, an opportunity attack, a grab or a stance is not automated', () => {
    assert.equal(head('Bitterstrike', 'An enemy flanking Bitterstrike hits her.'), null);
    assert.equal(head('Adult Silver Dragon', 'when an enemy attacks the adult silver dragon while flanking it'), null);
    assert.equal(head('Krayd the Butcher', 'An enemy hits Krayd with an opportunity attack.'), null);
    assert.equal(head('Orc Pummeler', 'An enemy makes an opportunity attack against the orc.'), null);
    assert.equal(head('Fire Giant Lavamaster', 'An enemy grabbed by the lavamaster attacks it.'), null);
    assert.equal(head('Eidolon', 'when an enemy attacks the eidolon while hallowed stance is active'), null);
  });
});

// ── the attack that leaves the monster out ────────────────────────────────────────────────────────────────────────

describe('monster heads — "an attack that does not include the X" is enemyAttacksOther, the mark kept', () => {
  const OTHER = (filter: NonNullable<TriggerDef['filter']>) => ({ when: 'enemyAttacksOther', who: 'enemy', filter: { onlyIfNotIncludingMe: true, ...filter } });

  it('the mark, the range and the adjacency ride along', () => {
    assert.deepEqual(head('Iron Circle Guard', "An enemy marked by the guard makes an attack that doesn't include the guard as a target."), OTHER({ onlyIfMarkedByMe: true }));
    assert.deepEqual(head('Crag Roper', "An enemy marked by the roper makes an attack that doesn't include it as a target."), OTHER({ onlyIfMarkedByMe: true }));
    assert.deepEqual(head('Tarek Raider', 'An enemy marked by the raider makes an attack that does not target the raider.'), OTHER({ onlyIfMarkedByMe: true }));
    assert.deepEqual(head('Demos Magen Sentinel', "An enemy within 2 squares of and marked by the sentinel makes an attack that doesn't include the sentinel as a target."),
      OTHER({ onlyIfMarkedByMe: true, range: 2 }));
    assert.deepEqual(head('Bloodmonger Wolf', 'An adjacent enemy that is marked by the wolf makes an attack that does not include the wolf.'), OTHER({ adjacent: true, onlyIfMarkedByMe: true }));
    assert.deepEqual(head('Copper Guard', 'when a target marked by the copper guard makes an attack that does not include the copper guard'), OTHER({ onlyIfMarkedByMe: true }));
    assert.deepEqual(head('Trained Owlbear', 'An enemy adjacent to the trained owlbear makes an attack that does not include it.'), OTHER({ adjacent: true }));
    assert.deepEqual(head('Thoul Bodyguard', 'An enemy makes an attack that does not include the thoul as a target.'), OTHER({}));
  });

  it('"an attack roll", "uses an attack power", "hits with …" and "against a creature other than …" are the same attack', () => {
    assert.deepEqual(head('Tam', "An enemy marked by Tam makes an attack roll that doesn't include Tam as a target."), OTHER({ onlyIfMarkedByMe: true }));
    assert.deepEqual(head('Jorag, Hobgoblin Lieutenant', 'An enemy within 2 squares of Jorag uses an attack power that does not include Jorag as a target.'), OTHER({ range: 2 }));
    assert.deepEqual(head('Crushing Wave Initiate', 'when an enemy marked by the initiate and within 10 squares of it hits with an attack that does not include the initiate'),
      OTHER({ onlyIfMarkedByMe: true, range: 10, onlyOnHit: true }));
    assert.deepEqual(head('Efreet Karadjin', 'An enemy within 2 squares of the karadjin hits or misses with an attack against a creature other than the karadjin.'), OTHER({ range: 2 }));
  });

  it('"a marked enemy" names no marker: the monster\'s own mark, flagged for the compiler to confirm (ownMark)', () => {
    assert.deepEqual(head('Arctic Sahuagin Raider', "when a marked enemy makes an attack that doesn't include the arctic sahuagin raider"),
      { ...OTHER({ onlyIfMarkedByMe: true }), ownMark: true });
    assert.deepEqual(head('Hobgoblin Deathwatcher', 'when a marked target makes an attack that does not include the hobgoblin deathwatcher'),
      { ...OTHER({ onlyIfMarkedByMe: true }), ownMark: true });
  });

  it('another creature excluded, a second event, a size, an aura or a designation is not automated', () => {
    assert.equal(head('Angel of Valorous Death', 'when a creature marked by the angel makes an attack that does not include the ally'), null);
    assert.equal(head('Tanarukk Steel Warrior', 'An enemy marked by the steel warrior shifts or makes an attack that does not include the steel warrior as a target.'), null);
    assert.equal(head('Death Knight', "An enemy adjacent to and marked by the death knight shifts or makes an attack that doesn't include it as a target."), null);
    assert.equal(head('Banderhobb Warder', 'A Large or smaller enemy marked by the warder makes an attack that does not include the warder as a target.'), null);
    assert.equal(head('Cinder Zombie', "An enemy within the zombie's aura makes an attack that does not include the zombie as a target."), null);
    assert.equal(head('Elder Peryton', "The creature designated as the peryton's prey makes an attack that doesn't include the peryton as a target."), null);
  });
});

// ── an attack on the monster's ally ───────────────────────────────────────────────────────────────────────────────

describe('monster heads — an attack on the monster\'s ally is the ally\'s event, in either voice', () => {
  it('"attacks / hits one of the X\'s allies", "an ally adjacent to the X", "the X\'s ally"', () => {
    assert.deepEqual(head('Patriarch Kolegg', "An enemy adjacent to Kolegg makes an attack against one of Kolegg's allies."),
      { when: 'allyAttacked', who: 'ally', filter: { adjacent: true, byEnemy: true } });
    assert.deepEqual(head('Frost Hound', "when an adjacent enemy attacks the frost hound's ally without also targeting the frost hound with the attack"),
      { when: 'allyAttacked', who: 'ally', filter: { adjacent: true, byEnemy: true, onlyIfNotIncludingMe: true } });
    assert.deepEqual(head('Phantom Brigade Squire', 'An enemy hits an ally adjacent to the squire with a melee attack.'),
      { when: 'allyHit', who: 'ally', filter: { range: 1, rangeTo: 'ally', attackKind: ['melee'], byEnemy: true } });
    assert.deepEqual(head('Queen Msuga', 'An enemy that is marked by Msuga and within 5 squares of her makes an attack against one of her allies.'),
      { when: 'allyAttacked', who: 'ally', filter: { onlyIfMarkedByMe: true, range: 5, byEnemy: true } });
    assert.deepEqual(head('Embassy Guard', 'An enemy makes a melee attack or a ranged attack against an ally adjacent to the guard.'),
      { when: 'allyAttacked', who: 'ally', filter: { attackKind: ['melee', 'ranged'], range: 1, rangeTo: 'ally', byEnemy: true } });
  });

  it('the passive "an adjacent ally is hit by / is the target of …" and "an attack damages an ally"', () => {
    assert.deepEqual(head('Bullywug Guard', 'when an adjacent ally is hit by a melee or ranged attack'),
      { when: 'allyHit', who: 'ally', filter: { range: 1, rangeTo: 'ally', attackKind: ['melee', 'ranged'] } });
    assert.deepEqual(head('Kimach Taias', 'An ally adjacent to Kimach is hit by an attack.'), { when: 'allyHit', who: 'ally', filter: { range: 1, rangeTo: 'ally' } });
    assert.deepEqual(head('Infernal Ironguard', 'when an adjacent ally is the target of an attack that does not include the infernal ironguard'),
      { when: 'allyAttacked', who: 'ally', filter: { range: 1, rangeTo: 'ally', onlyIfNotIncludingMe: true } });
    assert.deepEqual(head('Querelian', 'An attack damages an ally.'), { when: 'allyHit', who: 'ally', filter: { dealtDamage: true } });
  });

  it('a master, a guarded creature, a patron, "in range" or a condition on the attack is not automated', () => {
    assert.equal(head('Dread Guardian', "An enemy marked by the guardian attacks the guardian's master."), null);
    assert.equal(head('Iron Defender', 'An adjacent enemy attacks a creature guarded by the iron defender.'), null);
    assert.equal(head('Champion of Tiamat, Dragonguard Dragonborn Champion', 'when an enemy adjacent to the dragonguard attacks its dragon patron'), null);
    assert.equal(head('Zombie Soldier', 'when an adjacent foe attacks a zombie rotter'), null);
    assert.equal(head('Bronze Warder (H2)', "when the bronze warder's master is within 2 squares of it and is hit by an attack"), null);
    assert.equal(head("Admiral Kada'ne, Githyanki Gish Overlord", 'when an ally in range is hit by an enemy attack'), null);
    assert.equal(head('Incomplete Forge Drake', 'when an ally within 5 squares is the target of an attack that could instead target the incomplete forge drake'), null);
    assert.equal(head('Hobgoblin Battle Guard', 'An adjacent ally is hit by an attack against AC or Reflex.'), null);
  });
});

// ── the monster compiler ──────────────────────────────────────────────────────────────────────────────────────────

describe('monster heads — the compiler resolves what the head names against the stat block', () => {
  it('named powers become the ids the attacks carry (filter.powerIds); a name the block lacks leaves no trigger', () => {
    const boost = { name: 'Psionic Boost', actionType: 'triggered', triggerAction: 'free', triggerCondition: 'The sentinel hits with claw or flashing talons.', effect: 'The target is dazed until the end of the sentinel\'s next turn.' } as const;
    const [t] = triggersOf(monsterWith('Su Sentinel', [claw, { ...claw, name: 'Flashing Talons' }, bite, boost]), 'Psionic Boost');
    assert.deepEqual(t.filter, { powerIds: ['p1', 'p2'] });
    assert.equal(t.who, 'self');
    const lost = monsterWith('Su Sentinel', [claw, bite, boost]);
    assert.equal(triggersOf(lost, 'Psionic Boost').length, 0, 'no "Flashing Talons" on the block: not automated');
    assert.match(notesOf(lost, 'Psionic Boost'), /trigger not understood/);
    // A keyword the block's powers carry, and "a basic attack".
    const arc = monsterWith('Blue Arcanian', [{ ...claw, name: 'Arcane Bolt', keywords: ['Arcane', 'Implement'] }, claw,
      { name: 'Arcane Surge', actionType: 'triggered', triggerAction: 'free', triggerCondition: 'The arcanian hits an enemy with an implement attack.', effect: 'The target is dazed until the end of the arcanian\'s next turn.' }]);
    assert.deepEqual(triggersOf(arc, 'Arcane Surge')[0].filter, { powerIds: ['p1'] });
    const kenzo = monsterWith('Kenzo Harima', [{ ...claw, name: 'Katana', isBasicAttack: true }, bite,
      { name: 'Share Agony', actionType: 'triggered', triggerAction: 'free', triggerCondition: 'Kenzo hits with a basic attack.', effect: 'The target is dazed until the end of Kenzo\'s next turn.' }]);
    assert.deepEqual(triggersOf(kenzo, 'Share Agony')[0].filter, { powerIds: ['p1'] });
  });

  it('"a marked enemy" is kept only when the stat block marks creatures itself', () => {
    const strike = { name: 'Sliding Strike', actionType: 'triggered', triggerResponse: 'interrupt', triggerCondition: "when a marked enemy makes an attack that doesn't include the arctic sahuagin raider", effect: 'The raider shifts 1 square.' } as const;
    const marks = monsterWith('Arctic Sahuagin Raider', [{ ...claw, name: 'Trident', hitDamage: '1d8 + 5 damage, and the target is marked until the end of the arctic sahuagin raider\'s next turn' }, strike]);
    assert.deepEqual(triggersOf(marks, 'Sliding Strike').map(t => [t.when, t.filter]), [['enemyAttacksOther', { onlyIfMarkedByMe: true, onlyIfNotIncludingMe: true }]]);
    const never = monsterWith('Arctic Sahuagin Raider', [{ ...claw, name: 'Trident' }, strike]);
    assert.equal(triggersOf(never, 'Sliding Strike').length, 0, 'a mark it never makes would never fire, silently');
  });

  it('one subject that moves or attacks is two triggers when both halves read — a marked subject too, each half carrying the mark', () => {
    const catcher = monsterWith('Midnight Catcher', [claw, { name: 'Staggering Retaliation', actionType: 'triggered', triggerResponse: 'reaction',
      triggerCondition: "An enemy adjacent to the catcher moves away from it or makes an attack that doesn't include the catcher as a target.", effect: 'The catcher shifts 1 square.' }]);
    assert.deepEqual(triggersOf(catcher, 'Staggering Retaliation').map(t => [t.when, t.filter]), [
      // 0.8.353 (O-MOVE-HEADS): "moves away from it" is the step that goes farther (readers/moveHeads-1106.ts).
      ['enemyLeavesAdjacent', { stepAway: 'farther' }],
      ['enemyAttacksOther', { adjacent: true, onlyIfNotIncludingMe: true }],
    ]);
    // Round 4: the move half reads the monster's mark (it had dropped it), so the soldier's challenge splits whole.
    const knight = monsterWith('Death Knight', [{ ...claw, hitDamage: '1d8 damage, and the target is marked' }, { name: 'Combat Challenge', actionType: 'triggered', triggerResponse: 'interrupt',
      triggerCondition: "An enemy adjacent to and marked by the death knight shifts or makes an attack that doesn't include it as a target.", effect: 'The death knight shifts 1 square.' }]);
    assert.deepEqual(triggersOf(knight, 'Combat Challenge').map(t => [t.when, t.filter]), [
      ['markedEnemyShifts', { adjacent: true, onlyIfMarkedByMe: true }],
      ['enemyAttacksOther', { adjacent: true, onlyIfMarkedByMe: true, onlyIfNotIncludingMe: true }],
    ]);
  });

  it('"a melee attack or a ranged attack" is one attack\'s kinds, never two events (the second had read as merely attacked)', () => {
    const guard = monsterWith('Embassy Guard', [claw, { name: 'Shield of Karrnath', actionType: 'triggered', triggerResponse: 'interrupt',
      triggerCondition: 'An enemy makes a melee attack or a ranged attack against an ally adjacent to the guard.', effect: 'The guard shifts 1 square.' }]);
    assert.deepEqual(triggersOf(guard, 'Shield of Karrnath').map(t => [t.when, t.who, t.filter]),
      [['allyAttacked', 'ally', { attackKind: ['melee', 'ranged'], range: 1, rangeTo: 'ally', byEnemy: true }]]);
    const golem = monsterWith('Bloodshard Golem', [claw, { name: 'Haze of Shards', actionType: 'triggered', triggerResponse: 'reaction',
      triggerCondition: 'The golem is hit by a melee or a close attack.', effect: 'The golem shifts 1 square.' }]);
    assert.deepEqual(triggersOf(golem, 'Haze of Shards').map(t => [t.when, t.who, t.filter]), [['hit', 'enemy', { attackKind: ['melee', 'close'] }]]);
  });

  it('the halves of a split head stand or fall together', () => {
    const text = 'The sentinel hits with bite or the sentinel is hit by an attack.';
    const both = monsterWith('Su Sentinel', [claw, bite, { name: 'Probe', actionType: 'triggered', triggerAction: 'free', triggerCondition: text, effect: 'The sentinel shifts 1 square.' }]);
    assert.deepEqual(triggersOf(both, 'Probe').map(t => [t.when, t.who, t.filter]), [['hit', 'self', { powerIds: ['p2'] }], ['hit', 'enemy', undefined]]);
    const half = monsterWith('Su Sentinel', [claw, { name: 'Probe', actionType: 'triggered', triggerAction: 'free', triggerCondition: text, effect: 'The sentinel shifts 1 square.' }]);
    assert.equal(triggersOf(half, 'Probe').length, 0, 'no Bite: the other half must not fire as if it were the whole card');
  });
});

// ── the engine ────────────────────────────────────────────────────────────────────────────────────────────────────

describe('monster heads — at the table', () => {
  const table = (m: Monster, monsterPos = { x: 5, y: 5 }) => {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      { ...monsterSetupFrom(m, { id: 'mon', pos: { ...monsterPos, elev: 0 }, alerted: true }), initiativeBonus: 20 } as never,
      pc('hero', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 200, powers: [mba(30, '1d8+4', { id: 'pw-mba' })] }),
      pc('ally', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 5, maxHp: 200 }),
    ] }));
    r.start();
    return r;
  };
  const idOf = (r: ReturnType<typeof table>, name: string): string => r.at('mon').powers.find(p => p.def.name === name)!.def.id;
  const swing = (r: ReturnType<typeof table>, name: string, d20: number): EncounterEvent[] => {
    r.d20(d20, d20, d20);
    return r.do({ type: 'Attack', actorId: 'mon', powerId: idOf(r, name), targetIds: ['hero'] });
  };

  it('"The sentinel hits with claw" answers a claw hit and not a bite hit', () => {
    const m = monsterWith('Su Sentinel', [claw, bite, { name: 'Psionic Boost', actionType: 'triggered', triggerAction: 'free',
      triggerCondition: 'The sentinel hits with claw.', effect: 'The sentinel shifts 1 square.' }]);
    assert.equal(firedCount(swing(table(m), 'Claw', 15), 'Psionic Boost'), 1);
    assert.equal(firedCount(swing(table(m), 'Bite', 15), 'Psionic Boost'), 0);
  });

  it('"The dragonborn misses an enemy with longsword" answers a longsword miss only (the miss carries its power now)', () => {
    const m = monsterWith('Dragonborn Soldier', [{ ...claw, name: 'Longsword', attackBonus: -20 }, { ...bite, attackBonus: -20 },
      { name: 'Martial Recovery', actionType: 'triggered', triggerAction: 'free', triggerCondition: 'The dragonborn misses an enemy with longsword.', effect: 'The dragonborn shifts 1 square.' }]);
    assert.equal(firedCount(swing(table(m), 'Longsword', 2), 'Martial Recovery'), 1);
    assert.equal(firedCount(swing(table(m), 'Bite', 2), 'Martial Recovery'), 0);
  });

  it('"hits or misses with claw" answers either result of a claw attack, and not a bite', () => {
    const m = monsterWith('Su Sentinel', [claw, bite, { name: 'Afterglow', actionType: 'triggered', triggerAction: 'free',
      triggerCondition: 'The sentinel hits or misses with claw.', effect: 'The sentinel shifts 1 square.' }]);
    assert.equal(firedCount(swing(table(m), 'Claw', 15), 'Afterglow'), 1, 'claw hit');
    assert.equal(firedCount(swing(table(m), 'Claw', 1), 'Afterglow'), 1, 'claw miss (a natural 1)');
    assert.equal(firedCount(swing(table(m), 'Bite', 15), 'Afterglow'), 0);
  });

  it('the bullywug guard answers a hit on its adjacent ally, not a hit on itself (it was the other way round)', () => {
    const guard = monsterWith('Bullywug Guard', [claw, { name: 'Protecting Hop', actionType: 'triggered', triggerResponse: 'interrupt',
      triggerCondition: 'when an adjacent ally is hit by a melee or ranged attack', effect: 'The bullywug guard shifts 1 square.' }]);
    const frog = monsterWith('Bullywug', [claw]);
    const setup = (id: string, m: Monster, x: number, y: number, init: number) => ({ ...monsterSetupFrom(m, { id, pos: { x, y, elev: 0 }, alerted: true }), initiativeBonus: init }) as never;
    const run = (target: 'guard' | 'frog'): EncounterEvent[] => {
      const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
        pc('hero', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 200, powers: [mba(30, '1d8+4', { id: 'pw-mba' })] }),
        setup('guard', guard, 5, 5, 5), setup('frog', frog, 6, 4, 4),
      ] }));
      r.start();
      r.d20(15, 15, 15);
      return r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mba', targetIds: [target] });
    };
    assert.equal(firedCount(run('frog'), 'Protecting Hop'), 1, 'the frog beside the guard is hit');
    assert.equal(firedCount(run('guard'), 'Protecting Hop'), 0, 'the guard itself is hit');
  });

  it('the guard answers its marked enemy attacking someone else, and not an unmarked one (the pronoun spelling dropped the mark)', () => {
    const guard = monsterWith('Iron Circle Guard', [{ ...claw, hitDamage: '1d6 + 2 damage, and the target is marked until the end of the guard\'s next turn' },
      { name: "I'm Still Here", actionType: 'triggered', triggerResponse: 'interrupt',
        triggerCondition: "An enemy marked by the guard makes an attack that doesn't include the guard as a target.", effect: 'The guard shifts 1 square.' }]);
    const run = (marked: boolean): EncounterEvent[] => {
      const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
        pc('hero', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 200, powers: [mba(30, '1d8+4', { id: 'pw-mba' })] }),
        { ...monsterSetupFrom(guard, { id: 'guard', pos: { x: 3, y: 3, elev: 0 }, alerted: true }), initiativeBonus: 5 } as never,
        { ...monsterSetupFrom(monsterWith('Orc', [claw]), { id: 'orc', pos: { x: 7, y: 5, elev: 0 }, alerted: true }), initiativeBonus: 4 } as never,
      ] }));
      if (marked) r.state.combatants.hero.marks.markedBy = 'guard';
      r.start();
      r.d20(15, 15, 15);
      return r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    };
    assert.equal(firedCount(run(true), "I'm Still Here"), 1);
    assert.equal(firedCount(run(false), "I'm Still Here"), 0);
  });
});

// Keep the harness import honest for the PowerDef type in helpers above.
export type _PowerDef = PowerDef;
