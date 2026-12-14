/**
 * Update 2 — Track G, G-a: an attack's facts on the events it CAUSES after its swing.
 *
 * The swing's own events (hit, crit, miss) say what the attack was made with. The push it deals, the creature it
 * drops and the bloodying did not — they carried the attack's id and nothing else — so "you push an enemy WITH A PRIMAL
 * ATTACK POWER" or "you drop a non-minion enemy WITH AN INVOKER ATTACK POWER" had nothing to be judged against and
 * were refused by the reader. The facts are kept by attack id (engine/attackFacts.ts, a short ring in the state) and
 * laid under those events; the mover has its own event (`movesCreature`).
 *
 * Sentences are from the live compendium's trigger census (tests/fixtures/trigger-census-20261111.json).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/u2-track-g2-attack-facts.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { ATTACK_FACTS_KEPT, attackFactsOf, rememberAttackFacts } from '../../src/combat/engine/attackFacts.js';
import type { AttackFacts, Command, Effect, EncounterState, PowerDef } from '../../src/combat/index.js';
import { encounter, evs, mba, monster, pc, runner } from './harness.js';

const read = (head: string) => parseTriggerText(head, 'you');
const rider = (head: string, label: string) => {
  const t = read(head)!;
  assert.ok(t, `read: ${head}`);
  return { when: t.when, who: t.who, filter: t.filter, actionCost: 'none' as const, auto: true, label, then: { effects: [{ kind: 'heal', tempHp: 4, who: 'self' } as Effect] } };
};
const fired = (events: ReturnType<ReturnType<typeof runner>['do']>, label: string): number => evs(events, 'TriggerFired').filter(e => e.label === label).length;
const PUSH: Effect = { kind: 'forcedMove', move: 'push', squares: 1, who: 'target' } as Effect;
const strike = (id: string, extra: Partial<PowerDef> = {}): PowerDef => mba(40, '4', { id, name: id, basic: undefined, ...extra } as Partial<PowerDef>);
const attackWith = (r: ReturnType<typeof runner>, powerId: string, target = 'orc') => { r.d20(10); return r.do({ type: 'Attack', actorId: 'hero', powerId, targetIds: [target] } as Command); };

describe('G-a — the heads, as read', () => {
  const CASES: Array<[string, unknown]> = [
    ['when you pull, push, or slide an enemy with an attack', { when: 'movesCreature', who: 'self', filter: { forcedKind: ['pull', 'push', 'slide'], fromAttack: true } }],
    ['you push an enemy with a primal attack power.', { when: 'movesCreature', who: 'self', filter: { keyword: ['primal'], forcedKind: ['push'], fromAttack: true } }],
    ['when you push a creature with a primal attack power', { when: 'movesCreature', who: 'self', filter: { keyword: ['primal'], forcedKind: ['push'], fromAttack: true } }],
    ['when you push, pull, or slide an enemy with a melee attack', { when: 'movesCreature', who: 'self', filter: { attackKind: ['melee'], forcedKind: ['push', 'pull', 'slide'], fromAttack: true } }],
    ['whenever you push a foe with a polearm or spear attack', { when: 'movesCreature', who: 'self', filter: { weaponGroups: ['polearm', 'spear'], weaponOnly: true, forcedKind: ['push'], fromAttack: true } }],
    ['when you pull, push, or slide a target with an attack using a polearm or a spear', { when: 'movesCreature', who: 'self', filter: { weaponGroups: ['polearm', 'spear'], weaponOnly: true, forcedKind: ['pull', 'push', 'slide'], fromAttack: true } }],
    ['you push or slide an enemy with an attack using this weapon.', { when: 'movesCreature', who: 'self', filter: { weaponOnly: true, weaponName: ['$this'], forcedKind: ['push', 'slide'], fromAttack: true } }],
    ['if you push, pull, or slide a creature with a fear attack', { when: 'movesCreature', who: 'self', filter: { keyword: ['fear'], forcedKind: ['push', 'pull', 'slide'], fromAttack: true } }],
    ['when you pull, push, or slide an undead creature with an attack', { when: 'movesCreature', who: 'self', filter: { otherIs: { kind: 'target.creatureType', any: ['undead'] }, forcedKind: ['pull', 'push', 'slide'], fromAttack: true } }],
    ['whenever you pull, push, or slide a creature with an attack while you are using a shield', { when: 'movesCreature', who: 'self', filter: { ownerIs: { kind: 'self.wielding', what: 'shield' }, forcedKind: ['pull', 'push', 'slide'], fromAttack: true } }],
    ['you drop a non-minion enemy to 0 hit points with an invoker attack power', { when: 'selfKills', who: 'self', filter: { otherIs: { kind: 'not', p: { kind: 'target.isMinion' } }, powerClass: ['invoker'], fromAttack: true } }],
    ['you kill a living creature with an attack.', { when: 'selfKills', who: 'self', filter: { otherIs: { kind: 'not', p: { kind: 'target.creatureType', any: ['undead', 'construct'] } }, fromAttack: true } }],
    ['you slay a living creature with an attack using this weapon.', { when: 'selfKills', who: 'self', filter: { otherIs: { kind: 'not', p: { kind: 'target.creatureType', any: ['undead', 'construct'] } }, weaponOnly: true, weaponName: ['$this'], fromAttack: true } }],
    ['if your opportunity attack bloodies an enemy marked by you', { when: 'bloodiesEnemy', who: 'self', filter: { onlyIfMarkedByMe: true, opportunity: true, fromAttack: true } }],
    ['when you bloody an enemy with a melee attack', { when: 'bloodiesEnemy', who: 'self', filter: { attackKind: ['melee'], fromAttack: true } }],
  ];
  for (const [head, want] of CASES) it(head, () => assert.deepEqual(read(head), want));

  it('the plain heads are what they were (no attack named: any kill, any bloodying)', () => {
    assert.deepEqual(read('when you kill an enemy'), { when: 'selfKills', who: 'self' });
    assert.deepEqual(read('when you reduce an enemy to 0 hit points'), { when: 'selfKills', who: 'self' });
    assert.deepEqual(read('when you bloody an enemy'), { when: 'bloodiesEnemy', who: 'self' });
  });
  it('a distance or a clause no filter checks still refuses the head', () => {
    assert.equal(read('when you push an enemy 2 or more squares with an attack'), null);
    assert.equal(read('when you are wielding a heavy shield and push or slide a target with a melee attack'), null);
    assert.equal(read('you reduce an enemy marked by your aegis of ensnarement to 10 hit points or fewer with an attack.'), null);
  });
});

describe('G-a — the ring of attack facts', () => {
  const facts = (name: string): AttackFacts => ({ attackKind: 'melee', powerId: name, powerName: name, keywords: ['primal'], powerClass: 'warden', usage: 'atWill', weaponGroups: ['hammer'], weaponAttack: true, isBasic: null });
  it('an attack is remembered by its id; an unknown or absent id is null', () => {
    const s = {} as EncounterState;
    rememberAttackFacts(s, 'atk-1', facts('Thorn Strike'));
    assert.equal(attackFactsOf(s, 'atk-1')?.powerName, 'Thorn Strike');
    assert.equal('id' in (attackFactsOf(s, 'atk-1') as object), false, 'the facts, without the key');
    assert.equal(attackFactsOf(s, 'atk-2'), null);
    assert.equal(attackFactsOf(s, null), null);
    rememberAttackFacts(s, null, facts('x'));
    assert.equal(s.attackFacts?.length, 1);
  });
  it('the same attack again replaces its entry; the ring keeps the newest and drops the oldest', () => {
    const s = {} as EncounterState;
    for (let i = 1; i <= ATTACK_FACTS_KEPT + 3; i++) rememberAttackFacts(s, `atk-${i}`, facts(`p${i}`));
    assert.equal(s.attackFacts?.length, ATTACK_FACTS_KEPT);
    assert.equal(attackFactsOf(s, 'atk-1'), null);
    assert.equal(attackFactsOf(s, `atk-${ATTACK_FACTS_KEPT + 3}`)?.powerName, `p${ATTACK_FACTS_KEPT + 3}`);
    rememberAttackFacts(s, 'atk-10', facts('again'));
    assert.equal(s.attackFacts?.filter(x => x.id === 'atk-10').length, 1);
    assert.equal(attackFactsOf(s, 'atk-10')?.powerName, 'again');
  });
});

describe('G-a — in play', () => {
  const arena = (triggers: unknown[], orc: Record<string, unknown> = {}) => runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, triggers: triggers as never, powers: [
      strike('primal-shove', { keywords: ['weapon', 'primal'], hit: [{ kind: 'damage', damage: { dice: '4', type: [] } }, PUSH] }),
      strike('plain-shove', { keywords: ['weapon', 'martial'], hit: [{ kind: 'damage', damage: { dice: '4', type: [] } }, PUSH] }),
      strike('invoker-bolt', { keywords: ['implement', 'divine'], className: 'Invoker', area: { kind: 'ranged', range: 10 }, attack: { vs: 'ac', bonus: 40, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { dice: '60', type: [] } }] } as Partial<PowerDef>),
      strike('fighter-blow', { keywords: ['weapon', 'martial'], className: 'Fighter', hit: [{ kind: 'damage', damage: { dice: '60', type: [] } }] } as Partial<PowerDef>),
    ] }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 100, defenses: { ac: 5, fort: 5, ref: 5, will: 5 }, ...orc }),
  ] }));

  it('"you push an enemy with a primal attack power": the primal power\'s push sets it off; another power\'s push does not', () => {
    const r = arena([rider('you push an enemy with a primal attack power.', 'Earthshock')]);
    r.start();
    const a = attackWith(r, 'plain-shove');
    assert.equal(evs(a, 'ForcedMoved').length, 1, 'the push happened');
    assert.equal(fired(a, 'Earthshock'), 0, 'a martial power');
    r.endTurn(); r.endTurn();
    // The orc was pushed a square away: step up to it again, then the primal power.
    const orc = r.at('orc');
    r.state.combatants.hero.pos = { x: orc.pos.x - 1, y: orc.pos.y, elev: 0 };
    const b = attackWith(r, 'primal-shove');
    assert.equal(evs(b, 'ForcedMoved').length, 1);
    assert.equal(fired(b, 'Earthshock'), 1);
    assert.equal(r.state.attackFacts?.some(f => f.powerId === 'primal-shove' && f.keywords.includes('primal')), true, 'the attack is in the ring');
  });

  it('"when you pull, push, or slide an enemy with an attack": a push with no attack behind it does not set it off', () => {
    const r = arena([rider('when you pull, push, or slide an enemy with an attack', 'Follow Through')]);
    r.start();
    const byHand = r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'hero', targetId: 'orc', effect: { kind: 'forcedMove', move: 'push', squares: 1, who: 'target' } } as Command);
    assert.equal(evs(byHand, 'ForcedMoved').length, 1);
    assert.equal(fired(byHand, 'Follow Through'), 0);
    const orc = r.at('orc');
    r.state.combatants.hero.pos = { x: orc.pos.x - 1, y: orc.pos.y, elev: 0 };
    assert.equal(fired(attackWith(r, 'plain-shove'), 'Follow Through'), 1);
  });

  it('"you drop a non-minion enemy to 0 hit points with an invoker attack power": the class of the power that made the kill', () => {
    const fighter = arena([rider('you drop a non-minion enemy to 0 hit points with an invoker attack power', 'Armor of Wrath')], { maxHp: 50 });
    fighter.start();
    const a = attackWith(fighter, 'fighter-blow');
    assert.equal(fighter.at('orc').status.dead, true);
    assert.equal(fired(a, 'Armor of Wrath'), 0, 'a fighter power');
    const invoker = arena([rider('you drop a non-minion enemy to 0 hit points with an invoker attack power', 'Armor of Wrath')], { maxHp: 50 });
    invoker.start();
    invoker.state.combatants.hero.pos = { x: 0, y: 2, elev: 0 };   // out of the orc's reach: a ranged attack beside it would provoke
    const b = attackWith(invoker, 'invoker-bolt');
    assert.equal(invoker.at('orc').status.dead, true);
    assert.equal(fired(b, 'Armor of Wrath'), 1);
  });

  it('"when you bloody an enemy with a melee attack": the kind of the attack that bloodied it', () => {
    const melee = arena([rider('when you bloody an enemy with a melee attack', 'Bloodletter')]);
    melee.start();
    assert.equal(fired(attackWith(melee, 'fighter-blow'), 'Bloodletter'), 1, '60 of 100: bloodied, in melee');
    const ranged = arena([rider('when you bloody an enemy with a melee attack', 'Bloodletter')]);
    ranged.start();
    ranged.state.combatants.hero.pos = { x: 0, y: 2, elev: 0 };
    const b = attackWith(ranged, 'invoker-bolt');
    assert.ok(ranged.at('orc').hp <= ranged.at('orc').bloodiedValue);
    assert.equal(fired(b, 'Bloodletter'), 0, 'a ranged attack');
  });
});

// ── G-b: a striker's extra damage as an event ──────────────────────────────────────────────────────────────────

describe('G-b — a striker\'s extra damage: the heads, as read', () => {
  const CASES: Array<[string, unknown]> = [
    ['when you deal sneak attack damage', { when: 'strikerDamage', who: 'self', filter: { strikerFeature: ['sneakAttack'] } }],
    ['when you deal your sneak attack damage', { when: 'strikerDamage', who: 'self', filter: { strikerFeature: ['sneakAttack'] } }],
    ['each time you deal sneak attack damage', { when: 'strikerDamage', who: 'self', filter: { strikerFeature: ['sneakAttack'] } }],
    ['whenever you deal sneak attack damage', { when: 'strikerDamage', who: 'self', filter: { strikerFeature: ['sneakAttack'] } }],
    ['whenever you deal sneak attack damage to a target with a rogue daily attack power', { when: 'strikerDamage', who: 'self', filter: { powerClass: ['rogue'], usage: ['daily'], strikerFeature: ['sneakAttack'] } }],
    ['whenever you deal warlock\'s curse damage to a target and do so with a warlock daily attack power', { when: 'strikerDamage', who: 'self', filter: { powerClass: ['warlock'], usage: ['daily'], strikerFeature: ['curse'] } }],
    ['whenever you deal warlock\'s curse damage to a target with a warlock daily attack power', { when: 'strikerDamage', who: 'self', filter: { powerClass: ['warlock'], usage: ['daily'], strikerFeature: ['curse'] } }],
  ];
  for (const [head, want] of CASES) it(head, () => assert.deepEqual(read(head), want));
  it('"would deal" is a replacement, not the event; a target no filter checks refuses the head', () => {
    assert.equal(read('whenever you would deal sneak attack damage'), null);
    assert.equal(read('whenever you deal sneak attack or hunter\'s quarry damage to the target of your darkfire power'), null);
  });
});

describe('G-b — in play', () => {
  const warlock = (triggers: unknown[]) => runner(encounter({ combatants: [
    pc('hero', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, triggers: triggers as never, powers: [
      strike('hex-daily', { keywords: ['implement', 'arcane'], className: 'Warlock', usage: { kind: 'daily' } } as Partial<PowerDef>),
      strike('hex-at-will', { keywords: ['implement', 'arcane'], className: 'Warlock' } as Partial<PowerDef>),
    ] }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
    monster('elk', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
  ] }));

  it('"when you deal hunter\'s quarry damage": the hit on the quarry sets it off once; a hit on another creature does not', () => {
    const t = read('when you deal sneak attack damage')!;
    const quarry = { when: t.when, who: t.who, filter: { strikerFeature: ['quarry'] }, actionCost: 'none' as const, auto: true, label: 'Quarry Rider', then: { effects: [{ kind: 'heal', tempHp: 4, who: 'self' } as Effect] } };
    const r = warlock([quarry]);
    r.start();
    r.state.combatants.orc.designations.quarryOf = 'hero';
    const onElk = attackWith(r, 'hex-at-will', 'elk');
    assert.equal(evs(onElk, 'DesignationDice').length, 0);
    assert.equal(fired(onElk, 'Quarry Rider'), 0);
    r.endTurn(); r.endTurn(); r.endTurn();
    const onOrc = attackWith(r, 'hex-at-will', 'orc');
    assert.equal(evs(onOrc, 'DesignationDice').filter(e => e.which === 'quarry').length, 1, 'the quarry dice were rolled');
    assert.equal(fired(onOrc, 'Quarry Rider'), 1);
  });

  it('"whenever you deal warlock\'s curse damage to a target with a warlock daily attack power": the curse dice AND the daily', () => {
    const r = warlock([rider('whenever you deal warlock\'s curse damage to a target with a warlock daily attack power', 'Dark Reward')]);
    r.start();
    r.state.combatants.orc.designations.cursedBy = ['hero'];
    const atWill = attackWith(r, 'hex-at-will', 'orc');
    assert.equal(evs(atWill, 'DesignationDice').filter(e => e.which === 'curse').length, 1, 'cursed: the dice ride the at-will too');
    assert.equal(fired(atWill, 'Dark Reward'), 0, 'not a daily');
    r.endTurn(); r.endTurn(); r.endTurn();
    const daily = attackWith(r, 'hex-daily', 'orc');
    assert.equal(evs(daily, 'DesignationDice').filter(e => e.which === 'curse').length, 1);
    assert.equal(fired(daily, 'Dark Reward'), 1);
  });
});

// ── G-c: the kind of damage the owner's hit dealt ──────────────────────────────────────────────────────────────

describe('G-c — the kind of damage dealt: the heads, as read', () => {
  const CASES: Array<[string, unknown]> = [
    ['when you deal fire damage with an arcane attack power that uses this rod', { when: 'hit', who: 'self', filter: { keyword: ['arcane'], dealtDamage: true, damageType: ['fire'], weaponName: ['$this'] } }],
    ['when you deal necrotic damage or radiant damage to an enemy with an assassin attack, an avenger attack, or a covenant agent attack', { when: 'hit', who: 'self', filter: { powerClass: ['assassin', 'avenger', 'covenant agent'], dealtDamage: true, damageType: ['necrotic', 'radiant'] } }],
    ['when you deal cold damage to an enemy', { when: 'hit', who: 'self', filter: { dealtDamage: true, damageType: ['cold'] } }],
    ['when you deal fire or radiant damage with a divine attack power', { when: 'hit', who: 'self', filter: { keyword: ['divine'], dealtDamage: true, damageType: ['fire', 'radiant'] } }],
    ['when you deal thunder damage to a bloodied enemy with a melee attack', { when: 'hit', who: 'self', filter: { otherIs: { kind: 'target.isBloodied' }, attackKind: ['melee'], dealtDamage: true, damageType: ['thunder'] } }],
    // The list of whose attack it is, without a damage type in front of it.
    ['when you hit with a paladin attack or a cleric attack', { when: 'hit', who: 'self', filter: { powerClass: ['paladin', 'cleric'] } }],
  ];
  for (const [head, want] of CASES) it(head, () => assert.deepEqual(read(head), want));
  it('a second condition no filter checks refuses the head; a name beside no class is not a class', () => {
    assert.equal(read('when you deal necrotic damage with your dark reaping racial power with an attack that also deals sneak attack damage'), null);
    assert.equal(read('when you hit with a covenant agent attack or a moon dancer attack'), null);
  });
});

describe('G-c — in play', () => {
  const mage = (triggers: unknown[]) => runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, triggers: triggers as never, powers: [
      strike('scorch', { keywords: ['implement', 'arcane', 'fire'], hit: [{ kind: 'damage', damage: { dice: '4', type: ['fire'] } }] }),
      strike('chill', { keywords: ['implement', 'arcane', 'cold'], hit: [{ kind: 'damage', damage: { dice: '4', type: ['cold'] } }] }),
      strike('ember-blow', { keywords: ['weapon', 'martial'], hit: [{ kind: 'damage', damage: { dice: '4', type: ['fire'] } }] }),
      strike('agent-strike', { keywords: ['weapon', 'shadow'], className: 'Covenant Agent', hit: [{ kind: 'damage', damage: { dice: '4', type: ['necrotic'] } }] } as Partial<PowerDef>),
      strike('agent-plain', { keywords: ['weapon', 'shadow'], className: 'Covenant Agent', hit: [{ kind: 'damage', damage: { dice: '4', type: [] } }] } as Partial<PowerDef>),
    ] }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
  ] }));
  const next = (r: ReturnType<typeof runner>) => { r.endTurn(); r.endTurn(); };

  it('"when you deal fire damage with an arcane attack power": the type that landed AND the power\'s source', () => {
    const r = mage([rider('when you deal fire damage with an arcane attack power', 'Kindle')]);
    r.start();
    assert.equal(fired(attackWith(r, 'chill'), 'Kindle'), 0, 'arcane, cold');
    next(r);
    assert.equal(fired(attackWith(r, 'ember-blow'), 'Kindle'), 0, 'fire, martial');
    next(r);
    assert.equal(fired(attackWith(r, 'scorch'), 'Kindle'), 1, 'arcane and fire: once');
  });

  it('a weapon that makes its damage fire: the type judged is the one that landed, not the one printed', () => {
    const r = mage([rider('when you deal fire damage with an arcane attack power', 'Kindle')]);
    r.start();
    const hero = r.state.combatants.hero;
    hero.conditions.push({ id: 'retype-1', kind: 'custom', duration: 'encounter', sourceId: 'hero', data: { retype: { item: 'Flame Rod', to: 'fire', anyItem: true }, label: 'Flame Rod: damage is fire' } } as never);
    assert.equal(fired(attackWith(r, 'chill'), 'Kindle'), 1, 'the cold power\'s damage landed as fire');
  });

  it('"… with an assassin attack, an avenger attack, or a covenant agent attack": the path\'s own power, dealing necrotic', () => {
    const head = 'when you deal necrotic damage or radiant damage to an enemy with an assassin attack, an avenger attack, or a covenant agent attack';
    const r = mage([rider(head, 'Covenant')]);
    r.start();
    assert.equal(fired(attackWith(r, 'agent-plain'), 'Covenant'), 0, 'the path\'s power, untyped damage');
    next(r);
    assert.equal(fired(attackWith(r, 'scorch'), 'Covenant'), 0, 'another class, fire');
    next(r);
    assert.equal(fired(attackWith(r, 'agent-strike'), 'Covenant'), 1);
  });
});
