/**
 * 0.8.330 — automations the target-riders lane found WRONG (wrong automation is worse than none): each block reads the
 * printed shape and proves the compiled card and the engine playing it. Card text as the local compendium mirror
 * prints it; monster text as the production API prints it.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.330-wrong-riders.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter, dualWeaponArea } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { applyLevelScaling } from '../../src/combat/effectText.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { compileMonster, parseTriggerText } from '../../src/combat/compileMonster.js';
import type { Monster } from '../../src/monsterTypes.js';
import type { Command, Effect, EncounterSetup, MonsterSetup, PcSetup, PowerDef } from '../../src/combat/types.js';
import { arena, evs, longbow, longsword, mba, monster, pc, power, rba, runner } from './harness.js';

interface Card { name: string; level?: number; usage?: string; attack?: string | null; target?: string; range?: string; hit?: string; miss?: string; effect?: string; keywords?: string[]; className?: string | null }
const ABILITIES = { str: 16, con: 18, dex: 18, int: 16, wis: 16, cha: 16 };
function compile(c: Card, level = c.level ?? 1): { def: PowerDef; notes: string[] } {
  const r = compilePcPower({
    id: `pw-${c.name.toLowerCase().replace(/[^a-z]+/g, '-')}`, name: c.name, level, usage: c.usage ?? 'At-Will', usageRaw: c.usage ?? 'At-Will',
    actionType: 'Standard action', attackType: c.range ?? 'Melee weapon', rangeLine: c.range ?? 'Melee weapon', keywords: c.keywords ?? ['Weapon'],
    className: c.className ?? null, target: c.target ?? 'One creature', attackLine: c.attack === undefined ? 'Strength vs. AC' : c.attack, hitLine: c.hit ?? null, missLine: c.miss ?? null,
    effectLine: c.effect ?? null, computedAttackBonus: c.attack === null ? null : 8, computedDamageExpression: null,
    targetDefense: c.attack === null ? null : (/vs\.?\s+(AC|Fortitude|Reflex|Will)/i.exec(c.attack ?? 'vs. AC')?.[1] ?? 'AC'),
  } as never, { level, abilities: ABILITIES, weaponDieExpr: '1d8' } as never);
  return { def: r.def, notes: r.notAutomated };
}
const grants = (list: Effect[]): Array<Extract<Effect, { kind: 'grantTrigger' }>> => list.filter((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger');
const autoDamage = (list: Effect[]): Effect[] => list.filter(e => e.kind === 'damage' && (e as Extract<Effect, { kind: 'damage' }>).damage.auto);
/** A scene the replay can rebuild: the setup is kept beside the runner. */
function scene(combatants: Array<PcSetup | MonsterSetup>, seed = 330) {
  const setup: EncounterSetup = {
    seed, battlefield: arena(), combatants,
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { setup, r, replay: () => assert.deepEqual(replayEvents(setup, r.log, r.state.rngLog).state, r.state) };
}
const tough = { maxHp: 200, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } };

// ── 1. The runepriest's runes: one power offered once per rune (heroSetup seats the cards; tests/unit has that half) ──

describe('0.8.330 — one power offered several ways is used once a round, whichever card', () => {
  // Rune of Mending, seated as "(Rune of Destruction)" and "(Rune of Protection)": two uses between them, and "only
  // once per round" across both. The round limit was read by card id alone, so the second rune's card was a second heal
  // in the same round.
  function scene() {
    const usage = { kind: 'encounter' as const, pool: 'option:mending', uses: 2 };
    const d: PowerDef = { ...power({ id: 'mending', name: 'Rune of Mending (Rune of Destruction)', action: 'minor', area: { kind: 'personal' }, usage }), oncePerRound: true, variantGroup: 'variant:mending' };
    const p: PowerDef = { ...power({ id: 'mending:option:rune-of-protection', name: 'Rune of Mending (Rune of Protection)', action: 'minor', area: { kind: 'personal' }, usage }), oncePerRound: true, variantGroup: 'variant:mending' };
    const other: PowerDef = { ...power({ id: 'word', name: 'Other word', action: 'minor', area: { kind: 'personal' }, usage: { kind: 'encounter', uses: 2 } }), oncePerRound: true };
    const setup: EncounterSetup = {
      seed: 330, battlefield: arena(),
      options: { mode: 'delve', exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: true },
      combatants: [
        pc('hero', { initiativeBonus: 30, powers: [d, p, other] }),
        monster('foe', { initiativeBonus: 0, pos: { x: 8, y: 8, elev: 0 }, maxHp: 100, powers: [] }),
      ],
    };
    const r = runner(createEncounter(structuredClone(setup)));
    r.start();
    return { setup, r };
  }
  const use = (r: ReturnType<typeof runner>, id: string) => r.do({ type: 'UsePower', actorId: 'hero', powerId: id });
  const why = (r: ReturnType<typeof runner>, id: string) => { const l = r.check({ type: 'UsePower', actorId: 'hero', powerId: id }); return l.legal ? null : l.reasons; };

  it('the second rune is refused the same round, allowed the next, and the two uses are shared', () => {
    const { setup, r } = scene();
    use(r, 'mending');
    assert.ok(why(r, 'mending:option:rune-of-protection')?.some(x => /once per round/.test(x)), JSON.stringify(why(r, 'mending:option:rune-of-protection')));
    assert.equal(why(r, 'word'), null, 'a power outside the group is untouched');
    r.do({ type: 'EndTurn', actorId: 'hero' });
    r.do({ type: 'EndTurn', actorId: 'foe' });
    assert.equal(why(r, 'mending:option:rune-of-protection'), null, 'the next round it may be used with the other rune');
    use(r, 'mending:option:rune-of-protection');
    r.do({ type: 'EndTurn', actorId: 'hero' });
    r.do({ type: 'EndTurn', actorId: 'foe' });
    assert.ok(why(r, 'mending')?.some(x => /no option:mending uses left/.test(x)), 'two uses between both runes');
    const rep = replayEvents(setup, r.log, r.state.rngLog);
    assert.deepEqual(rep.state, r.state);
  });
});

describe('0.8.330 — Rune of Mending\'s tiers add to the surge', () => {
  const EFFECT = 'The target can spend a healing surge.\rLevel 6: The target regains 1d6 additional hit points.\rLevel 11: The target regains 2d6 additional hit points.\rLevel 16: The target regains 3d6 additional hit points.\rLevel 21: The target regains 4d6 additional hit points.\rLevel 26: The target regains 5d6 additional hit points.';
  it('below 6th level the surge alone; from 6th the surge and the tier\'s dice (the tier had replaced the surge)', () => {
    assert.equal(applyLevelScaling(EFFECT, 5), 'The target can spend a healing surge.');
    assert.equal(applyLevelScaling(EFFECT, 6), 'The target can spend a healing surge and regain 1d6 additional hit points.');
    assert.equal(applyLevelScaling(EFFECT, 30), 'The target can spend a healing surge and regain 5d6 additional hit points.');
  });
});

// ── 2. Retaliation damage dealt on the hit ────────────────────────────────────────────────────────────────────────────

const STEEL: Card = { name: 'Steel Warrior Technique', level: 5, usage: 'Daily', attack: 'Dexterity vs. Reflex', range: 'Melee touch', keywords: ['Implement', 'Psionic'], className: 'Monk',
  hit: '3d10 + Dexterity modifier damage, and you mark the target (save ends).', miss: 'Half damage, and you mark the target until the end of your next turn.',
  effect: "Until this power's mark ends on the target, it takes damage equal to your Strength modifier whenever it hits you." };
const SERENITY: Card = { name: 'Forced Serenity', level: 15, usage: 'Daily', attack: 'Intelligence vs. Will', keywords: ['Charm', 'Implement', 'Psionic', 'Psychic'], className: 'Psion',
  range: 'Ranged 10', // the card's "Area burst 2 within 10 squares" is not what is tested; one target keeps the scene small
  hit: '1d10 + Intelligence modifier psychic damage, and the target takes 10 psychic damage whenever it hits with an attack (save ends).',
  miss: 'Half damage, and the target takes 5 psychic damage whenever it hits with an attack (save ends).' };
const NETTLES: Card = { name: 'Stinging Nettles', level: 1, usage: 'Encounter', attack: 'Dexterity vs. Fortitude', range: 'Melee touch', keywords: ['Full Discipline', 'Implement', 'Psionic'], className: 'Monk',
  hit: '2d10 + Dexterity modifier damage. Until the start of your next turn, as a free action, you deal damage equal to your Constitution modifier to any enemy adjacent to you that hits you with a melee attack.' };

describe('0.8.330 — a retaliation is an answer the target carries, never damage on the hit', () => {
  it('Steel Warrior Technique: the hit answer is bound to the target and to this power\'s mark ("until this power\'s mark ends on the target")', () => {
    const { def, notes } = compile(STEEL, 5);
    assert.deepEqual(notes, []);
    assert.deepEqual(autoDamage(def.effect), [], 'no Strength damage when the power is used');
    const [g] = grants(def.effect);
    assert.equal(g.trigger.when, 'hit');
    assert.equal(g.trigger.who, 'enemy');
    assert.deepEqual(g.trigger.filter, { onlyActor: 'target' });
    assert.deepEqual(g.duration, { kind: 'while', state: 'markedBy', who: 'target' });
    assert.equal(g.who, 'self');
  });

  it('Forced Serenity: a save-ends answer the target holds on its own hit (10 on the hit line, 5 on the miss)', () => {
    const { def, notes } = compile(SERENITY, 15);
    assert.deepEqual(notes, []);
    for (const [list, n] of [[def.hit, '10'], [def.miss, '5']] as const) {
      assert.deepEqual(autoDamage(list), [], 'nothing on the use itself');
      const [g] = grants(list);
      assert.equal(g.who, 'target');
      assert.equal(g.duration, 'saveEnds');
      assert.equal(g.trigger.when, 'attackMade');
      assert.equal(g.trigger.who, 'self');
      assert.deepEqual(g.trigger.filter, { onlyOnHit: true });
      assert.deepEqual(g.trigger.then.effects, [{ kind: 'damage', damage: { dice: n, type: ['psychic'], auto: true }, who: 'self' }]);
    }
  });

  it('Stinging Nettles: the attacker in object position — a free-action answer to an adjacent enemy\'s melee hit, until the start of your next turn', () => {
    const { def, notes } = compile(NETTLES);
    assert.deepEqual(notes, []);
    assert.deepEqual(autoDamage(def.hit), [], 'the Constitution damage is not dealt to the target on the hit');
    const [g] = grants(def.hit);
    assert.equal(g.trigger.when, 'hit');
    assert.deepEqual(g.trigger.filter, { adjacent: true, attackKind: ['melee'] });
    assert.equal(g.trigger.actionCost, 'free');
    assert.equal(g.duration, 'sont');
    assert.deepEqual(g.trigger.then.effects, [{ kind: 'damage', damage: { ability: 'con', type: [], auto: true }, who: 'target' }]);
  });

  // Events no reader holds: reported whole, and the body is NOT applied on the use (it was, every one of these).
  const LOUD: Array<[Card, RegExp]> = [
    [{ name: 'Insidious Doubt', level: 7, attack: 'Intelligence vs. Will', range: 'Ranged 10', keywords: ['Fear', 'Implement', 'Psionic', 'Psychic'],
      hit: '1d8 + Intelligence modifier psychic damage. Until the end of your next turn, the target takes psychic damage equal to your Charisma modifier the first time it uses an opportunity or immediate action.' },
      /the first time it uses an opportunity or immediate action$/],
    [{ name: 'Taunting Phantoms', level: 9, usage: 'Daily', attack: 'Intelligence vs. Will', range: 'Ranged 10', keywords: ['Arcane', 'Illusion', 'Implement'],
      hit: 'The target makes a melee basic attack roll against a creature of your choice, including itself.', effect: 'The target takes 5 damage each time it misses with a melee attack (save ends).' },
      /^The target takes 5 damage each time it misses with a melee attack \(save ends\)$/],
    [{ name: 'Charm of Forbiddance', usage: 'Daily', attack: 'Intelligence vs. Will', range: 'Ranged 20', keywords: ['Arcane', 'Charm', 'Enchantment', 'Implement', 'Psychic'],
      hit: '3d8 + Intelligence modifier psychic damage.', miss: 'Half damage.', effect: 'The target takes psychic damage equal to 2 + your Wisdom modifier whenever it hits or misses you or one of your allies (save ends).' },
      /whenever it hits or misses you or one of your allies \(save ends\)$/],
    [{ name: 'Cloak of Doom', level: 26, usage: 'Daily', attack: null, range: 'Personal', target: '', keywords: [],
      effect: 'Until the end of the encounter, any enemy within 3 squares of you grants combat advantage to your allies, cannot teleport, and takes 5 damage whenever it misses with an attack.' },
      /takes 5 damage whenever it misses with an attack$/],
    [{ name: 'Entropic Whirlwind', level: 29, usage: 'Daily', attack: 'Charisma vs. Will', range: 'Ranged 10', keywords: ['Arcane', 'Implement', 'Teleportation'],
      hit: '3d8 + Charisma modifier damage, and you teleport the target a number of squares equal to your Dexterity modifier. The target again takes 3d8 + your Charisma modifier damage whenever it teleports (save ends).' },
      /whenever it teleports \(save ends\)$/],
    [{ name: 'Soulfire', usage: 'At-Will', attack: null, range: 'Close burst 10', target: 'The triggering creature', keywords: ['Fire', 'Primal'],
      effect: "Until the end of the target's next turn, the target gains a +2 power bonus to speed, a +2 power bonus to Reflex, and deals extra fire damage equal to your Wisdom modifier each time he or she hits with an attack." },
      /deals extra fire damage equal to your Wisdom modifier each time he or she hits with an attack$/],
    [{ name: 'Sundered Fortune', level: 5, usage: 'Daily', attack: 'Wisdom vs. Will', range: 'Ranged 5', keywords: ['Divine', 'Implement'],
      hit: 'The target is subjected to sundered fortune (save ends). While under the effect of a sundered fortune, the target takes a -2 penalty to attack rolls and takes damage equal to 5 + your Wisdom modifier each time it hits with an attack or succeeds at a saving throw (including the save against this power).' },
      /each time it hits with an attack or succeeds at a saving throw/],
  ];
  for (const [card, note] of LOUD) {
    it(`${card.name}: reported whole, and no damage lands when the power is used`, () => {
      const { def, notes } = compile(card);
      for (const list of [def.hit, def.miss, def.effect]) {
        assert.deepEqual(autoDamage(list), [], `${card.name}: ${JSON.stringify(list)}`);
        assert.ok(!list.some(e => e.kind === 'when'), 'no conditional body on the use either');
      }
      assert.ok(notes.some(n => note.test(n)), notes.join(' | '));
    });
  }

  it("Iron Redoubt's Rune of Destruction: no basic attack and no bonus on the use (\"…when it makes any attack that doesn't include you as a target\")", () => {
    const { def, notes } = compile({ name: 'Iron Redoubt', level: 13, usage: 'Encounter', attack: 'Strength vs. AC', keywords: ['Divine', 'Runic', 'Weapon'],
      hit: '1[W] + Strength modifier damage, and you mark the target until the end of your next turn.',
      effect: "Until the end of your next turn, you have resist 5 to all damage against the target's attacks. Until the mark ends, you can use an opportunity action to make a melee basic attack against the target when it makes any attack that doesn't include you as a target. You gain a power bonus to the attack roll and the damage roll against the target equal to your Wisdom modifier." }, 13);
    assert.ok(!def.effect.some(e => e.kind === 'usePower' || e.kind === 'modifier'), JSON.stringify(def.effect));
    assert.ok(notes.some(n => /when it makes any attack that doesn't include you as a target$/.test(n)), notes.join(' | '));
    assert.ok(notes.some(n => /^You gain a (?:\+\d+ )?power bonus to the attack roll and the damage roll/.test(n)), notes.join(' | '));
  });

  it('what was read right stays read: a zone that answers the event, a roll the head only scopes, a counted penalty, a move trigger, a grant before "and can"', () => {
    const deep = compile({ name: 'Deep Freeze', level: 5, usage: 'Daily', attack: 'Intelligence vs. Fortitude', keywords: ['Arcane', 'Cold', 'Weapon'], hit: '2[W] + Intelligence modifier damage.',
      effect: 'until the end of the encounter, any enemy takes 1d10 cold damage when it moves adjacent to or starts its turn adjacent to the target.' }, 5);
    assert.ok(deep.def.effect.some(e => e.kind === 'zone'), JSON.stringify(deep.def.effect));
    const stolen = compile({ name: 'Stolen Strength', attack: 'Constitution vs. Fortitude', hit: '1[W] damage. Until the start of your next turn, the target rolls twice when it makes a damage roll and must use the lower roll.' });
    assert.ok(stolen.def.hit.some(e => e.kind === 'rollTwice'), JSON.stringify(stolen.def.hit));
    const alliance = compile({ name: 'Word of Alliance', level: 3, usage: 'Encounter', hit: '2[W] + Strength modifier damage. Until the end of your next turn, the target takes a penalty to attack rolls equal to the number of your allies adjacent to it when it attacks.' }, 3);
    assert.ok(alliance.def.hit.some(e => e.kind === 'modifier' && e.modifier.applies === 'attack'), JSON.stringify(alliance.def.hit));
    const anchor = compile({ name: 'Telekinetic Anchor', usage: 'Daily', attack: 'Intelligence vs. Fortitude', range: 'Ranged 10', hit: '3d6 + Intelligence modifier force damage.', miss: 'Half damage.',
      effect: 'Each target takes 5 force damage the first time it moves on its next turn.' });
    assert.equal(grants(anchor.def.effect)[0]?.trigger.when, 'moved');
    const song = compile({ name: 'Song of Speed', attack: null, range: 'Ranged 10', effect: 'Until the end of your next turn, the target gains a +4 power bonus to speed and can shift 1 extra square whenever he or she shifts.' });
    assert.ok(song.def.effect.some(e => e.kind === 'modifier'), JSON.stringify(song.def.effect));
    assert.ok(song.notes.some(n => /^can shift 1 extra square whenever he or she shifts$/.test(n)), song.notes.join(' | '));
  });
});

describe('0.8.330 — the retaliations at the table (replayed)', () => {
  it('Steel Warrior Technique: the marked target that hits the monk takes Strength damage; its hit on an ally does not; nothing on the use', () => {
    const steel = { ...compile(STEEL, 5).def, id: 'pw-steel' };
    const s = scene([
      pc('monk', { level: 5, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 80, className: 'monk', abilities: ABILITIES, powers: [steel] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, ...tough, powers: [mba(20, '1d6', { id: 'orc-slam' })] }),
      pc('ally', { level: 1, pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ]);
    const { r } = s;
    r.d20(15);
    const hp0 = r.at('orc').hp;
    const use = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-steel', targetIds: ['orc'] } as Command);
    const dealt = evs(use, 'DamageApplied').filter(e => e.targetId === 'orc');
    assert.equal(dealt.length, 1, 'the power\'s own damage only — no Strength damage on the use');
    assert.ok(r.at('orc').marks.markedBy === 'monk');
    r.endTurn();                                            // the orc
    const before = r.at('orc').hp;
    assert.ok(before < hp0);
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ally'] } as Command);
    assert.equal(r.at('orc').hp, before, 'a hit on an ally is not "hits you"');
    r.d20(2);                                               // the orc fails its save against the mark
    r.endTurn();
    r.untilTurn('orc');
    assert.ok(r.at('orc').marks.markedBy === 'monk', 'still marked');
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['monk'] } as Command);
    assert.equal(before - r.at('orc').hp, 3, 'Strength 16: 3 damage');
    r.d20(15);                                              // now it saves: the mark, and the answer with it, end
    r.endTurn();
    r.untilTurn('orc');
    const after = r.at('orc').hp;
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['monk'] } as Command);
    assert.equal(r.at('orc').hp, after, 'the mark is gone, so is the answer');
    s.replay();
  });

  it('Forced Serenity: the target takes 10 each time it hits, nothing on a miss, and the answer ends when it saves', () => {
    const fs = { ...compile(SERENITY, 15).def, id: 'pw-fs' };
    const s = scene([
      pc('psion', { level: 15, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 120, className: 'psion', abilities: ABILITIES, powers: [fs] }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 10, ...tough, powers: [mba(20, '1d6', { id: 'orc-slam' })] }),
      pc('ally', { level: 1, pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ]);
    const { r } = s;
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'psion', powerId: 'pw-fs', targetIds: ['orc'] } as Command);
    r.endTurn();                                            // the orc
    let hp = r.at('orc').hp;
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ally'] } as Command);
    assert.equal(hp - r.at('orc').hp, 10, 'a hit costs it 10 psychic');
    r.d20(2);                                               // its end-of-turn save fails
    r.endTurn();
    r.untilTurn('orc');
    hp = r.at('orc').hp;
    r.d20(1);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ally'] } as Command);
    assert.equal(r.at('orc').hp, hp, 'a miss costs nothing');
    r.d20(15);                                              // its end-of-turn save succeeds
    r.endTurn();
    r.untilTurn('orc');
    hp = r.at('orc').hp;
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ally'] } as Command);
    assert.equal(r.at('orc').hp, hp, 'saved: the answer is gone');
    s.replay();
  });

  it('Stinging Nettles: an adjacent enemy\'s melee hit on the monk costs it Constitution damage; nothing on the use', () => {
    const sn = { ...compile(NETTLES).def, id: 'pw-sn' };
    const s = scene([
      pc('monk', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 80, className: 'monk', abilities: ABILITIES, powers: [sn] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, ...tough, powers: [mba(20, '1d6', { id: 'orc-slam' })] }),
    ]);
    const { r } = s;
    r.d20(15);
    const use = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-sn', targetIds: ['orc'] } as Command);
    assert.equal(evs(use, 'DamageApplied').filter(e => e.targetId === 'orc').length, 1, 'the hit\'s own damage only');
    r.endTurn();                                            // the orc
    const before = r.at('orc').hp;
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['monk'] } as Command);
    assert.equal(before - r.at('orc').hp, 4, 'Constitution 18: 4 damage, as a free action the seat takes');
    s.replay();
  });
});

// ── 4. The counterattack a "Melee or Ranged weapon" card's hit grants follows the weapon in hand ───────────────────────

describe('0.8.330 — Dragon Tail Strike\'s counterattack is made with the weapon in hand, not the one held at Start (replayed)', () => {
  const DTS: Card = { name: 'Dragon Tail Strike', level: 17, usage: 'Encounter', attack: 'Dexterity vs. Fortitude', keywords: ['Martial', 'Weapon'], className: 'Rogue',
    hit: '3[W] + Dexterity modifier damage. If the target attacks you before the start of your next turn, you can attack it again as an immediate interrupt and deal 2[W] + Dexterity modifier damage if you hit.' };
  /** The card as the seat binds it at Start (heroSetup `bindDualWeaponCard`): the card and its counter stage, to the hands. */
  function seated(weapon: typeof longbow): PowerDef {
    const def = { ...compile({ ...DTS, range: weapon.ranged ? 'Ranged' : 'Melee' }, 17).def, id: 'pw-dts' };
    def.dualWeapon = true;
    def.area = dualWeaponArea(weapon);
    const stage = (def.hit.find(e => e.kind === 'grantTrigger') as Extract<Effect, { kind: 'grantTrigger' }>).trigger.then.power!;
    stage.dualWeapon = true;
    stage.area = dualWeaponArea(weapon);
    return def;
  }
  const counterDeclared = (events: ReturnType<ReturnType<typeof runner>['do']>) => evs(events, 'AttackDeclared').filter(e => e.attackerId === 'rogue' && e.powerId !== 'pw-dts');

  it('bow at Start, sword drawn after the hit: an archer six squares away is not countered (out of the sword\'s reach)', () => {
    const s = scene([
      pc('rogue', { level: 17, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 120, className: 'rogue', abilities: ABILITIES, weapon: longbow, powers: [seated(longbow)] }),
      monster('archer', { pos: { x: 2, y: 8, elev: 0 }, initiativeBonus: 10, ...tough, powers: [rba(20, '1d6', { id: 'arch-shot', area: { kind: 'ranged', range: 10, long: 20 }, attack: { vs: 'ac', bonus: 20, kind: 'ranged' } })] }),
    ]);
    const { r } = s;
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'rogue', powerId: 'pw-dts', targetIds: ['archer'] } as Command);
    r.do({ type: 'SwapWeapon', actorId: 'rogue', weapon: longsword, offHand: null } as Command);
    r.endTurn();
    r.d20(15, 15);
    const shot = r.do({ type: 'Attack', actorId: 'archer', powerId: 'arch-shot', targetIds: ['rogue'] } as Command);
    assert.deepEqual(counterDeclared(shot), [], 'no counterattack at bow range with a sword in hand');
    s.replay();
  });

  it('sword at Start, bow drawn after the hit: the adjacent orc\'s attack is countered with the bow (a ranged attack)', () => {
    const s = scene([
      pc('rogue', { level: 17, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 120, className: 'rogue', abilities: ABILITIES, weapon: longsword, powers: [seated(longsword)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, ...tough, powers: [mba(20, '1d6', { id: 'orc-slam' })] }),
    ]);
    const { r } = s;
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'rogue', powerId: 'pw-dts', targetIds: ['orc'] } as Command);
    r.do({ type: 'SwapWeapon', actorId: 'rogue', weapon: longbow, offHand: null } as Command);
    r.endTurn();
    r.d20(15, 15, 15);
    const slam = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['rogue'] } as Command);
    const [counter] = counterDeclared(slam);
    assert.ok(counter, 'the counterattack is made');
    assert.equal(counter.kind, 'ranged', 'with the bow now in hand');
    s.replay();
  });
});

// ── 3. Monster trigger heads: an ally half is never dropped, a past opportunity attack is not an attack ─────────────────

describe('0.8.330 — monster heads with an ally half, and "has made an opportunity attack"', () => {
  it('a trait head (read with the monster\'s name as the actor) whose victim is "it or one of its allies" is not read half', () => {
    for (const head of [
      'an enemy adjacent to Brandel misses him or one of his allies with an attack', // Brandel's Flailing Defense
      'an enemy hits or misses the guardian or one of its allies',
      'an enemy attacks the guardian or an ally within 2 squares of it',
    ]) assert.equal(parseTriggerText(head, /brandel/i.test(head) ? 'Brandel' : 'guardian'), null, head);
    // The monster's own half alone still reads.
    assert.deepEqual(parseTriggerText('an enemy hits the guardian', 'guardian'), { when: 'hit', who: 'enemy' });
  });

  it('a power head (the monster\'s name as the owner) with an ally half is not read half either', () => {
    assert.equal(parseTriggerText('An enemy hits or misses the guardian or one of its allies', undefined, 'guardian'), null);
    assert.equal(parseTriggerText('An enemy attacks the guardian or an ally adjacent to it', undefined, 'guardian'), null);
  });

  it('"has made an opportunity attack against" is a state, not the `attacked` event', () => {
    for (const [head, actor, owner] of [
      ['an enemy has made an opportunity attack against the guardian', 'guardian', undefined],
      ['An enemy that has made an opportunity attack against the guardian this turn', undefined, 'guardian'],
      ['an enemy has made an opportunity attack against you', 'you', undefined],
    ] as Array<[string, string | undefined, string | undefined]>) assert.equal(parseTriggerText(head, actor, owner), null, head);
  });

  it("a hero's own head answers both halves (Kinetic Shield) — 0.8.330 lane pn-wrong-auto-3: the ally's half rides `also`", () => {
    // It had kept the user's half alone by the retaliation reader's documented choice — silently; the ally's half is a
    // head of its own now (fix-0.8.330-wrong-auto-3.test.ts W3 plays it).
    assert.deepEqual(parseTriggerText('An enemy hits you or an ally with an attack', 'you'), { when: 'hit', who: 'enemy', also: [{ when: 'allyHit', who: 'ally', filter: { byEnemy: true } }] });
  });

  it('"An enemy hits your spirit companion" is not the owner being hit (Spirit Companion\'s Shelter, Totem of Thunder\'s Keeper)', () => {
    assert.equal(parseTriggerText('An enemy hits your spirit companion', 'you'), null);
    assert.equal(parseTriggerText('An enemy hits your spirit companion or an ally within 5 squares of you with a melee attack', 'you'), null);
    // The passive beast-companion reading stays (Defensive Posture).
    assert.equal(parseTriggerText('Your beast companion is hit by an attack within 20 squares of you')?.when, 'allyHit');
  });

  it("compiled: Brandel-shaped trait with no answer of its own is reported, not a miss trigger that drops the ally and the adjacency", () => {
    const m = {
      id: 'test', name: 'Brandel', level: 5, role: 'soldier', groupRole: 'standard', origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
      abilities: { str: 16, con: 14, dex: 12, int: 10, wis: 12, cha: 10 }, hp: 60, bloodiedValue: 30, ac: 21, fortitude: 18, reflex: 17, will: 16,
      speed: 6, speedModifiers: [], initiative: 4, actionPoints: 0, savingThrows: 0, resistances: [], immunities: [], vulnerabilities: [],
      perception: 2, senses: [], languages: [], skills: {}, equipment: [], alignment: 'evil', xp: 200, tags: [], createdBy: 'test', createdAt: 0, updatedAt: 0,
      powers: [],
      traits: [{ id: 't1', name: 'Flailing Defense', description: 'Whenever an enemy adjacent to Brandel misses him or one of his allies with an attack, it takes 4 damage.' }],
    } as unknown as Monster;
    const c = compileMonster(m);
    assert.deepEqual(c.passives.triggers ?? [], [], JSON.stringify(c.passives.triggers));
    assert.ok(c.coverage.misses.some(x => /misses him or one of his allies/.test(x.text)), JSON.stringify(c.coverage.misses));
  });

  it('an AURA sentence led by an attack event is reported, never start-of-turn damage to every enemy in the aura (Quaking Earth, Flailing Defense)', () => {
    const base = {
      id: 'test', level: 5, role: 'soldier', groupRole: 'standard', origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
      abilities: { str: 16, con: 14, dex: 12, int: 10, wis: 12, cha: 10 }, hp: 60, bloodiedValue: 30, ac: 21, fortitude: 18, reflex: 17, will: 16,
      speed: 6, speedModifiers: [], initiative: 4, actionPoints: 0, savingThrows: 0, resistances: [], immunities: [], vulnerabilities: [],
      perception: 2, senses: [], languages: [], skills: {}, equipment: [], alignment: 'evil', xp: 200, tags: [], createdBy: 'test', createdAt: 0, updatedAt: 0, powers: [],
    };
    const aura = (name: string, trait: string, description: string) => compileMonster({ ...base, name, traits: [{ id: 't1', name: trait, description }] } as unknown as Monster);
    for (const [name, trait, text] of [
      ['Earthquake Dragon Wyrmling', 'Quaking Earth', '☼ ✦ Aura 1 When any enemy within the aura makes an attack that does not include the dragon as a target, that enemy falls prone and takes 5 damage.'],
      ['Brandel', 'Flailing Defense', '☼ ✦ Aura 1 When an enemy adjacent to Brandel misses him or one of his allies with an attack, it takes 4 damage and Brandel is dazed until the start of his next turn.'],
    ]) {
      const c = aura(name, trait, text);
      const a = c.passives.auras.find(x => x.label === trait);
      assert.ok(a, 'the aura itself is still seated');
      assert.equal(a!.effects.onStartTurn, undefined, `${name}: ${JSON.stringify(a!.effects)}`);
      assert.ok(c.coverage.misses.some(x => x.power === trait && /^When /.test(x.text)), JSON.stringify(c.coverage.misses));
    }
    // What the aura does answer is read as before.
    const fire = aura('Fire Beetle Swarm', 'Burning Aura', '☼ ✦ Aura 1 Any enemy that starts its turn in the aura takes 5 fire damage.');
    assert.ok(fire.passives.auras[0]?.effects.onStartTurn?.length, JSON.stringify(fire.passives.auras));
  });
});
