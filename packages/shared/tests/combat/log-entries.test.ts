/**
 * Rules battery — the structured combat log (logEntries.ts): engine
 * events → the CombatLogEntry documents the session log panel already
 * renders. One `power` entry per attack (public, redacted for the reading
 * side) plus the DM-private roll math beside it.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, encounter, monster, pc, power, runner,
  type EncounterEvent, type PowerDef, type Runner,
} from './harness.js';
import { combatLogFromEvents, combatLogHeadline, type CombatLogDraft } from '../../src/combat/index.js';
import type { EncounterState, Side } from '../../src/combat/index.js';

// ── scenario helpers ─────────────────────────────────────────────────────

function crushingBlow(): PowerDef {
  return power({
    id: 'pw-crush', name: 'Crushing Blow', keywords: ['weapon'], usage: { kind: 'encounter' },
    area: { kind: 'melee', reach: 1, weapon: true },
    targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
    hit: [
      { kind: 'damage', damage: { flat: 8, type: ['fire'] } },
      { kind: 'condition', condition: 'dazed', duration: 'saveEnds' },
    ],
  });
}

function duel(powers: PowerDef[] = [crushingBlow()], heroOver: Parameters<typeof pc>[1] = {}, orcOver: Parameters<typeof monster>[1] = {}): Runner {
  const r = runner(encounter({
    combatants: [
      pc('borin', { name: 'Borin', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers, ...heroOver }),
      monster('cutter', { name: 'Goblin Cutter', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcOver }),
    ],
  }));
  r.start();
  return r;
}

const drafts = (state: EncounterState, events: EncounterEvent[], side: Side = 'party'): CombatLogDraft[] =>
  combatLogFromEvents(state, events, { side });

function onlyPower(list: CombatLogDraft[]): CombatLogDraft {
  const powers = list.filter(d => d.entry.kind === 'power');
  assert.equal(powers.length, 1, `expected exactly one power entry, saw ${powers.length}`);
  return powers[0];
}

// ── one attack, one entry ────────────────────────────────────────────────

describe('An attack folds into one power entry', () => {
  it('carries the actor, the power, the target outcome, damage and conditions', () => {
    // GIVEN
    const r = duel();
    // WHEN — 15 + 8 + 2 (combat advantage) = 25 vs AC 17
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'], options: { ca: true } });
    // THEN
    const { entry, dmPrivate } = onlyPower(drafts(r.state, events));
    assert.equal(entry.kind, 'power');
    assert.equal(entry.round, r.state.round);
    assert.deepEqual(entry.actor, { name: 'Borin', tokenId: 'borin', side: 'pc', hidden: false });
    assert.deepEqual(entry.power, { name: 'Crushing Blow', usage: 'encounter' });
    assert.equal(entry.targeting, null, 'a melee power has no area shape');
    assert.equal(entry.targets?.length, 1);
    const t = entry.targets![0];
    assert.equal(t.name, 'Goblin Cutter');
    assert.equal(t.tokenId, 'cutter');
    assert.equal(t.side, 'enemy');
    assert.equal(t.outcome, 'hit');
    assert.deepEqual(t.damage, { total: 8, type: 'fire' });
    assert.deepEqual(t.conditions, ['Dazed (save ends)']);
    assert.equal(t.intake, undefined, 'monster intake is DM math, not table math');
    // …and the DM math beside it
    assert.ok(dmPrivate, 'an attack writes a private doc');
    assert.equal(dmPrivate!.targets.length, 1);
    const roll = dmPrivate!.targets[0].attackRoll!;
    assert.equal(roll.d20, 15);
    assert.equal(roll.bonus, 10);
    assert.equal(roll.situational, 2, 'combat advantage is the situational term');
    assert.equal(roll.total, 25);
    assert.equal(roll.vsDefense, 'AC');
    assert.equal(roll.defenseValue, 17);
    assert.equal(roll.outcome, 'hit');
    assert.equal(dmPrivate!.targets[0].name, 'Goblin Cutter');
  });

  it('a miss records the outcome with no damage', () => {
    // GIVEN
    const r = duel();
    // WHEN — 2 + 8 = 10 vs AC 17
    r.d20(2);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'] });
    // THEN
    const { entry, dmPrivate } = onlyPower(drafts(r.state, events));
    assert.equal(entry.targets![0].outcome, 'miss');
    assert.equal(entry.targets![0].damage, null);
    assert.equal(entry.targets![0].conditions, undefined);
    assert.equal(dmPrivate!.targets[0].attackRoll!.situational, 0);
    assert.equal(dmPrivate!.targets[0].attackRoll!.outcome, 'miss');
  });

  it('a natural 20 records a crit', () => {
    // GIVEN
    const r = duel();
    // WHEN
    r.d20(20);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'] });
    // THEN
    const { entry, dmPrivate } = onlyPower(drafts(r.state, events));
    assert.equal(entry.targets![0].outcome, 'crit');
    assert.equal(dmPrivate!.targets[0].attackRoll!.d20, 20);
    assert.equal(dmPrivate!.targets[0].attackRoll!.outcome, 'crit');
  });

  it('an automatic miss on a natural 1 still logs the roll', () => {
    // GIVEN
    const r = duel();
    // WHEN
    r.d20(1);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'] });
    // THEN
    const { entry, dmPrivate } = onlyPower(drafts(r.state, events));
    assert.equal(entry.targets![0].outcome, 'miss', 'the table hears a miss');
    assert.equal(dmPrivate!.targets[0].attackRoll!.outcome, 'autoMiss', 'the DM sees why');
  });

  it('a burst against two creatures is ONE entry with two targets', () => {
    // GIVEN
    const burst = power({
      id: 'pw-ring', name: 'Thunder Ring', keywords: ['implement'], usage: { kind: 'daily' },
      area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'fort', bonus: 6, kind: 'close', implement: true },
      hit: [{ kind: 'damage', damage: { flat: 5, type: ['thunder'] } }],
    });
    const r = runner(encounter({
      combatants: [
        pc('borin', { name: 'Borin', pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 10, powers: [burst] }),
        monster('grunt-a', { name: 'Goblin A', pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0 }),
        monster('grunt-b', { name: 'Goblin B', pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN — both rolls beat Fortitude 15
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-ring' });
    // THEN
    const { entry, dmPrivate } = onlyPower(drafts(r.state, events));
    assert.deepEqual(entry.targeting, { form: 'burst', sizeText: 'burst 1' });
    assert.deepEqual(entry.power, { name: 'Thunder Ring', usage: 'daily' });
    assert.equal(entry.targets?.length, 2);
    assert.deepEqual(entry.targets!.map(t => t.name).sort(), ['Goblin A', 'Goblin B']);
    for (const t of entry.targets!) assert.deepEqual(t.damage, { total: 5, type: 'thunder' });
    assert.equal(dmPrivate!.targets.length, 2);
  });

  it('an area that catches nobody still logs the attempt', () => {
    // GIVEN
    const burst = power({
      id: 'pw-ring2', name: 'Thunder Ring', keywords: ['implement'],
      area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'fort', bonus: 6, kind: 'area', implement: true },
      hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
    });
    const r = runner(encounter({
      combatants: [
        pc('borin', { name: 'Borin', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [burst] }),
        monster('cutter', { name: 'Goblin Cutter', pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-ring2', origin: { x: 4, y: 2 } });
    // THEN
    const { entry, dmPrivate } = onlyPower(drafts(r.state, events));
    assert.deepEqual(entry.targets, []);
    assert.deepEqual(entry.targeting, { form: 'burst', sizeText: 'burst 1 within 10' });
    assert.equal(dmPrivate, null, 'no roll, no DM math');
  });
});

// ── redaction ────────────────────────────────────────────────────────────

describe('The public entry is redacted, the private one is not', () => {
  it('an unseen attacker is hidden in public and named for the DM', () => {
    // GIVEN — the goblin bites Borin, who resists fire
    const bite = power({
      id: 'pw-ember', name: 'Ember Bite',
      area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 6, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { flat: 9, type: ['fire'] } }],
    });
    const r = duel([], { resist: [{ type: 'fire', value: 5 }] }, { powers: [bite] });
    r.endTurn();
    // WHEN — 18 + 6 = 24 vs AC 18
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'cutter', powerId: 'pw-ember', targetIds: ['borin'] });
    // …and the party never saw what hit them
    const unseen = structuredClone(r.state);
    unseen.combatants.cutter.status.seenBy = ['enemy'];
    unseen.combatants.cutter.status.hidden = true;
    // THEN
    const { entry, dmPrivate } = onlyPower(drafts(unseen, events));
    assert.equal(entry.actor.name, 'Something in the dark');
    assert.equal(entry.actor.hidden, true);
    assert.equal(entry.actor.tokenId, null);
    assert.equal(entry.targets![0].name, 'Borin');
    assert.equal(entry.targets![0].side, 'pc');
    assert.deepEqual(entry.targets![0].damage, { total: 4, type: 'fire' });
    // PC intake is table-public
    // 0.8.367 (lane N, EEFq99od): the step names its reason, in the engine's words.
    assert.deepEqual(entry.targets![0].intake, [{ label: 'Resist 5 fire', kind: 'resist', delta: -5, after: 4 }]);
    // the DM doc still names the attacker
    assert.equal(dmPrivate!.actor?.name, 'Goblin Cutter');
    assert.equal(dmPrivate!.targets[0].attackRoll!.defenseValue, 18);
    // …and the enemy's own reader sees it plainly
    assert.equal(onlyPower(drafts(unseen, events, 'enemy')).entry.actor.name, 'Goblin Cutter');
  });

  it('monster intake rides in the private doc, never the public entry', () => {
    // GIVEN — the goblin resists 5 fire
    const r = duel([crushingBlow()], {}, { passives: { resist: [{ type: 'fire', value: 5 }] } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'] });
    // THEN
    const { entry, dmPrivate } = onlyPower(drafts(r.state, events));
    assert.deepEqual(entry.targets![0].damage, { total: 3, type: 'fire' });
    assert.equal(entry.targets![0].intake, undefined);
    assert.deepEqual(dmPrivate!.targets[0].intake, [{ label: 'Resist 5 fire', kind: 'resist', delta: -5, after: 3 }]);
    // 0.8.367 (lane N, EEFq99od): the steps stay DM math; WHY the hit did less is on the row everyone reads.
    assert.equal(entry.targets![0].reducedBy, '8 → 3: resist 5 fire');
  });
});

// ── everything that is not an attack ─────────────────────────────────────

describe('Non-attack events become their own entries', () => {
  it('a heal is a heal entry with the healed target', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'borin', hp: 10 });
    // WHEN
    const events = r.do({
      type: 'ApplyEffect', actorId: 'host', targetId: 'borin', sourceId: 'borin',
      effect: { kind: 'heal', surge: true }, label: 'Second Wind',
    });
    // THEN
    const heal = drafts(r.state, events).find(d => d.entry.kind === 'heal');
    assert.ok(heal, 'a heal entry was written');
    assert.equal(heal!.entry.actor.name, 'Borin');
    assert.equal(heal!.entry.note, 'regains 7 hp (surge spent)');
    assert.deepEqual(heal!.entry.power, { name: 'Second Wind', usage: null });
    assert.equal(heal!.entry.targets?.[0].name, 'Borin');
    assert.equal(heal!.entry.targets?.[0].outcome, 'effect');
  });

  it('a saving throw is a save entry with the check', () => {
    // GIVEN — Borin is dazed (save ends)
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'borin', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    // WHEN — the save comes at the end of his turn
    r.d20(14);
    const events = r.endTurn();
    // THEN
    const save = drafts(r.state, events).find(d => d.entry.kind === 'save');
    assert.ok(save, 'a save entry was written');
    assert.deepEqual(save!.entry.check, { skill: 'Saving throw', total: 14, dc: 10, success: true });
    assert.equal(save!.entry.note, 'Borin saves vs dazed: 14 — success');
    assert.equal(save!.dmPrivate, null);
  });

  it('a door is a note entry whose wording comes from the announcer', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: arena(12, 12, { doors: [{ id: 'door-a', cells: [{ x: 4, y: 2 }], state: 'closed' }] }),
      combatants: [
        pc('borin', { name: 'Borin', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('cutter', { name: 'Goblin Cutter', pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const events = r.do({ type: 'OpenDoor', actorId: 'borin', doorId: 'door-a' });
    // THEN
    const door = drafts(r.state, events).find(d => d.entry.note === 'Borin opens a door.');
    assert.ok(door, 'the door line became an entry');
    assert.equal(door!.entry.kind, 'note');
    assert.equal(door!.entry.actor.name, 'Borin');
    assert.equal(door!.entry.actor.side, 'pc');
  });

  it('events the announcer skips write no entry at all', () => {
    // GIVEN
    const r = duel();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'] });
    // THEN — the command bookkeeping never reaches the log
    const list = drafts(r.state, events);
    assert.ok(list.length < events.length, 'noise is dropped');
    assert.equal(list.some(d => (d.entry.note ?? '').includes('Command')), false);
    for (const d of list) {
      assert.ok(d.entry.kind, 'every entry has a kind');
      assert.ok(d.entry.actor.name, 'every entry names an actor');
    }
  });

  it('the reader side and the token mapping are configurable', () => {
    // GIVEN
    const r = duel();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'] });
    // WHEN — engine ids are mapped to VTT token ids
    const list = combatLogFromEvents(r.state, events, { side: 'party', tokenIdOf: id => `tok-${id}` });
    // THEN
    const { entry } = onlyPower(list);
    assert.equal(entry.actor.tokenId, 'tok-borin');
    assert.equal(entry.targets![0].tokenId, 'tok-cutter');
  });
});

// ── Update 1, S9 (Phase 9 — C5 ZZyFbmlO, C6 mvcMSbNp) ────────────────────

describe('The top line carries the outcome, and an attack outside its turn is named', () => {
  let seq = 7000;
  const mk = (body: EncounterEvent['body'], round = 1): EncounterEvent => ({ seq: ++seq, cmd: 1, round, turnId: null, body });

  it('a hit reads as a hit with its damage, a miss as a miss, a volley with its tally and total', () => {
    const r = duel();
    r.d20(15);
    const hit = onlyPower(drafts(r.state, r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'], options: { ca: true } })));
    assert.equal(combatLogHeadline(hit.entry), 'Borin hits Goblin Cutter with Crushing Blow — 8 fire damage');
    const miss = { ...hit.entry, targets: [{ ...hit.entry.targets![0], outcome: 'miss' as const, damage: null }] };
    assert.equal(combatLogHeadline(miss), 'Borin misses Goblin Cutter with Crushing Blow');
    const crit = { ...hit.entry, targets: [{ ...hit.entry.targets![0], outcome: 'crit' as const, damage: { total: 14, type: 'fire' } }] };
    assert.equal(combatLogHeadline(crit), 'Borin crits Goblin Cutter with Crushing Blow — 14 fire damage');
    const volley = {
      ...hit.entry, power: { name: 'Sweeping Blow', usage: 'encounter' }, targeting: { form: 'burst', sizeText: 'burst 1' },
      targets: [
        { name: 'Goblin Cutter', side: 'enemy' as const, outcome: 'hit' as const, damage: { total: 9, type: null } },
        { name: 'Goblin Sharpshooter', side: 'enemy' as const, outcome: 'miss' as const, damage: null },
      ],
    };
    assert.equal(combatLogHeadline(volley), 'Borin uses Sweeping Blow → burst 1 (1 hit, 1 miss) — 9 damage');
    // The reading side's name rule still applies.
    assert.equal(combatLogHeadline(hit.entry, { actorName: '???', targetName: () => '???' }), '??? hits ??? with Crushing Blow — 8 fire damage');
  });

  it('an opportunity attack is prefixed as one, from the OATaken in its own attack group', () => {
    const r = duel();
    const events: EncounterEvent[] = [
      mk({ type: 'AttackDeclared', attackId: 'oa-1', attackerId: 'cutter', powerId: 'mba', powerName: 'Short Sword', targetIds: ['borin'], kind: 'melee', vs: 'ac' }),
      mk({ type: 'OATaken', attackerId: 'cutter', targetId: 'borin', attackId: 'oa-1' }),
      mk({ type: 'AttackResolved', attackId: 'oa-1', attackerId: 'cutter', targetId: 'borin', powerId: 'mba', natural: 4, total: 9, vsDefense: 'ac', defenseValue: 18, outcome: 'miss', ca: false, terms: [], defenseTerms: [] }),
    ];
    const { entry } = onlyPower(drafts(r.state, events));
    assert.equal(entry.power?.name, 'Opportunity attack: Short Sword');
    assert.equal(combatLogHeadline(entry), 'Goblin Cutter misses Borin with Opportunity attack: Short Sword');
  });

  it("an immediate interrupt or reaction is prefixed from the card's action, never from its name", () => {
    const interrupt = power({ id: 'pw-riposte', name: 'Riposte', action: 'immediateInterrupt', attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }] });
    const reaction = power({ id: 'pw-payback', name: 'Payback', action: 'immediateReaction', attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }] });
    const r = duel([crushingBlow(), interrupt, reaction]);
    const swing = (powerId: string, id: string): EncounterEvent[] => [
      mk({ type: 'AttackDeclared', attackId: id, attackerId: 'borin', powerId, powerName: powerId === 'pw-riposte' ? 'Riposte' : 'Payback', targetIds: ['cutter'], kind: 'melee', vs: 'ac' }),
      mk({ type: 'AttackResolved', attackId: id, attackerId: 'borin', targetId: 'cutter', powerId, natural: 12, total: 20, vsDefense: 'ac', defenseValue: 17, outcome: 'hit', ca: false, terms: [], defenseTerms: [] }),
      mk({ type: 'DamageApplied', attackId: id, targetId: 'cutter', sourceId: 'borin', amount: 5, damageType: [], intake: { initial: 5, tempAbsorbed: 0, resisted: 0, vulnerable: 0, halved: 0 }, hpAfter: 10, tempAfter: 0, bloodied: false, dropped: false }),
    ];
    assert.equal(onlyPower(drafts(r.state, swing('pw-riposte', 'ri-1'))).entry.power?.name, 'Immediate interrupt: Riposte');
    assert.equal(onlyPower(drafts(r.state, swing('pw-payback', 'pb-1'))).entry.power?.name, 'Immediate reaction: Payback');
    // A standard-action attack on its own turn carries no prefix.
    r.d20(15);
    assert.equal(onlyPower(drafts(r.state, r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'] }))).entry.power?.name, 'Crushing Blow');
  });
});
