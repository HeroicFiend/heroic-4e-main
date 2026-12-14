/**
 * Rules battery — the announcer (describe.ts): engine events → table
 * lines, with the spoiler rules of view.ts. Hand-authored templates, no
 * narration: every assertion here pins wording the table will read.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, monster, pc, power, runner,
  type EncounterEvent, type PowerDef, type Runner,
} from './harness.js';
import { describeEvent, describeEvents, type LogLine } from '../../src/combat/index.js';
import type { EncounterEventBody, EncounterState, Side } from '../../src/combat/index.js';

// ── scenario helpers ─────────────────────────────────────────────────────

/** Crushing Blow: +8 vs AC, 8 fire damage and dazed (save ends). */
function crushingBlow(extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id: 'pw-crush', name: 'Crushing Blow', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true },
    targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
    hit: [
      { kind: 'damage', damage: { flat: 8, type: ['fire'] } },
      { kind: 'condition', condition: 'dazed', duration: 'saveEnds' },
    ],
    ...extra,
  });
}

/** Borin (party) at (2,2) vs Goblin Cutter (enemy) at (3,2); Borin first. */
function duel(powers: PowerDef[] = [crushingBlow()], orcOver: Parameters<typeof monster>[1] = {}): Runner {
  const r = runner(encounter({
    combatants: [
      pc('borin', { name: 'Borin', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers }),
      monster('cutter', { name: 'Goblin Cutter', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcOver }),
    ],
  }));
  r.start();
  return r;
}

const lines = (state: EncounterState, events: EncounterEvent[], side: Side = 'party'): LogLine[] =>
  describeEvents(state, events, { side });

const textsOf = (ls: LogLine[]): string[] => ls.map(l => l.text);

function pick(ls: LogLine[], needle: string): LogLine {
  const found = ls.find(l => l.text.includes(needle));
  if (!found) throw new assert.AssertionError({ message: `no line containing "${needle}"; saw:\n  ${textsOf(ls).join('\n  ')}` });
  return found;
}

let seq = 9000;
/** A hand-made event, for the paths the harness cannot cheaply reach. */
function mkEvent(body: EncounterEventBody, round = 1): EncounterEvent {
  seq += 1;
  return { seq, cmd: 1, round, turnId: null, body };
}

// ── attacks ──────────────────────────────────────────────────────────────

describe('Attack lines', () => {
  it('a hit reads attacker — power vs target: total vs defence — HIT', () => {
    // GIVEN
    const r = duel();
    // WHEN — 15 + 8 = 23 vs AC 17
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'] });
    // THEN
    const ls = lines(r.state, events);
    const atk = pick(ls, 'Crushing Blow');
    assert.equal(atk.text, 'Borin — Crushing Blow vs Goblin Cutter: 23 vs AC — HIT');
    assert.equal(atk.tone, 'hit');
    assert.equal(atk.kind, 'attack');
    assert.equal(atk.actorId, 'borin');
    assert.equal(atk.targetId, 'cutter');
  });

  it('the damage and the condition each get their own line', () => {
    // GIVEN
    const r = duel();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'] });
    // THEN
    const ls = lines(r.state, events);
    assert.equal(pick(ls, 'takes 8').text, 'Goblin Cutter takes 8 fire damage');
    assert.equal(pick(ls, 'takes 8').kind, 'damage');
    assert.equal(pick(ls, 'dazed').text, 'Goblin Cutter is dazed (save ends)');
    assert.equal(pick(ls, 'dazed').kind, 'condition');
  });

  it('a miss says MISS in the miss tone', () => {
    // GIVEN
    const r = duel();
    // WHEN — 2 + 8 = 10 vs AC 17
    r.d20(2);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'] });
    // THEN
    const ls = lines(r.state, events);
    const atk = pick(ls, 'Crushing Blow');
    assert.equal(atk.text, 'Borin — Crushing Blow vs Goblin Cutter: 10 vs AC — MISS');
    assert.equal(atk.tone, 'miss');
    assert.equal(ls.some(l => l.text.includes('takes')), false, 'a miss deals no damage line');
  });

  it('a natural 20 reads CRIT! in the crit tone', () => {
    // GIVEN
    const r = duel();
    // WHEN
    r.d20(20);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'] });
    // THEN
    const atk = pick(lines(r.state, events), 'Crushing Blow');
    assert.equal(atk.text, 'Borin — Crushing Blow vs Goblin Cutter: 28 vs AC — CRIT!');
    assert.equal(atk.tone, 'crit');
  });

  it('a natural 1 says so instead of quoting a total', () => {
    // GIVEN
    const r = duel();
    // WHEN
    r.d20(1);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'] });
    // THEN
    const atk = pick(lines(r.state, events), 'Crushing Blow');
    assert.equal(atk.text, 'Borin — Crushing Blow vs Goblin Cutter: natural 1 — automatic miss');
    assert.equal(atk.tone, 'miss');
  });

  it('combat advantage is called out on the attack line', () => {
    // GIVEN
    const r = duel();
    // WHEN — 15 + 8 + 2 (CA) = 25
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'], options: { ca: true } });
    // THEN
    assert.equal(pick(lines(r.state, events), 'Crushing Blow').text,
      'Borin — Crushing Blow vs Goblin Cutter: 25 vs AC — HIT (combat advantage)');
  });

  it('an area attack that catches nobody still says so', () => {
    // GIVEN — a burst with no enemy inside it
    const burst = power({
      id: 'pw-ring', name: 'Thunder Ring', keywords: ['implement'],
      area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'fort', bonus: 6, kind: 'close', implement: true },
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
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-ring' });
    // THEN
    assert.equal(pick(lines(r.state, events), 'Thunder Ring').text, 'Borin uses Thunder Ring — nobody in the area');
  });
});

// ── damage, wounds and spoilers ──────────────────────────────────────────

describe('Damage lines and the spoiler rules', () => {
  it('crossing the bloodied line is announced without any hit points', () => {
    // GIVEN — 20 damage takes a 30 hp monster to 10 (bloodied at 15)
    const big = crushingBlow({ id: 'pw-big', name: 'Cleave', hit: [{ kind: 'damage', damage: { flat: 20, type: [] } }] });
    const r = duel([big]);
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-big', targetIds: ['cutter'] });
    // THEN
    const ls = lines(r.state, events);
    const dmg = pick(ls, 'takes 20');
    assert.equal(dmg.text, 'Goblin Cutter takes 20 damage — bloodied');
    assert.equal(pick(ls, 'is bloodied').text, 'Goblin Cutter is bloodied!');
    // …and nothing in the batch leaks the monster's hit points.
    const cutter = r.at('cutter');
    assert.equal(cutter.hp, 10);
    for (const l of ls) {
      assert.equal(l.text.includes(`${cutter.hp}/`), false, `hp total leaked: ${l.text}`);
      assert.equal(/\b10\b/.test(l.text), false, `hpAfter leaked: ${l.text}`);
      assert.equal(l.text.includes('vs AC 17'), false, `defence value leaked: ${l.text}`);
    }
  });

  it('own-side damage is told in the bad tone, enemy damage in the hit tone', () => {
    // GIVEN
    const r = duel();
    r.d20(15);
    const mine = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'] });
    // THEN
    assert.equal(pick(lines(r.state, mine), 'takes 8').tone, 'hit');
    assert.equal(pick(lines(r.state, mine, 'enemy'), 'takes 8').tone, 'bad');
  });

  it('resisted damage shows the intake note', () => {
    // GIVEN — the target resists 5 fire
    const r = duel([crushingBlow()], { passives: { resist: [{ type: 'fire', value: 5 }] } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'] });
    // THEN
    assert.equal(pick(lines(r.state, events), 'takes 3').text, 'Goblin Cutter takes 3 fire damage (5 resisted)');
  });

  it('a party member taking a hit reads in the bad tone', () => {
    // GIVEN — the goblin swings back
    const r = duel();
    r.endTurn();
    // WHEN
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'cutter', powerId: r.at('cutter').powers[0].def.id, targetIds: ['borin'] });
    // THEN
    const ls = lines(r.state, events);
    const atk = pick(ls, 'Slam');
    assert.match(atk.text, /^Goblin Cutter — Slam vs Borin: \d+ vs AC — (HIT|MISS)/);
    assert.equal(atk.tone, 'bad');
    assert.equal(atk.text.includes('AC 18'), false, 'the party AC value is not quoted either');
  });
});

// ── unseen creatures ─────────────────────────────────────────────────────

describe('Creatures the side has not seen', () => {
  it('an unseen attacker is "Something in the dark", and its own moves are silent', () => {
    // GIVEN — the goblin attacks Borin…
    const r = duel();
    r.endTurn();
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'cutter', powerId: r.at('cutter').powers[0].def.id, targetIds: ['borin'] });
    // …and the party never actually saw it
    const unseen = structuredClone(r.state);
    unseen.combatants.cutter.status.seenBy = ['enemy'];
    unseen.combatants.cutter.status.hidden = true;
    // WHEN
    const ls = lines(unseen, events);
    // THEN
    const atk = pick(ls, 'vs Borin');
    assert.match(atk.text, /^Something in the dark — Slam vs Borin: /);
    assert.equal(ls.some(l => l.text.includes('Goblin Cutter')), false, 'the name never appears');
    // its own turn and its own movement say nothing at all
    assert.equal(describeEvent(unseen, mkEvent({ type: 'TurnStarted', combatantId: 'cutter', round: 2 })), null);
    assert.equal(describeEvent(unseen, mkEvent({
      type: 'Moved', combatantId: 'cutter', from: { x: 3, y: 2, elev: 0 }, to: { x: 5, y: 2, elev: 0 },
      path: [cell(4, 2), cell(5, 2)], mode: 'walk', provoked: [], squares: 2,
    })), null);
    // …but the DM's own side hears everything
    assert.match(pick(lines(unseen, events, 'enemy'), 'vs Borin').text, /^Goblin Cutter — Slam/);
  });

  it('own-side hit points are fine to print', () => {
    // GIVEN — Borin is hurt and healed
    const r = duel();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'borin', hp: 10 });
    // WHEN
    const events = r.do({
      type: 'ApplyEffect', actorId: 'host', targetId: 'borin', sourceId: 'borin',
      effect: { kind: 'heal', surge: true }, label: 'Second Wind',
    });
    // THEN
    assert.equal(pick(lines(r.state, events), 'regains').text, 'Second Wind: Borin regains 7 hp (surge spent) → 17/31');
  });
});

// ── turns, the dungeon, and the fail-loud channel ────────────────────────

describe('Turns, doors and the dungeon', () => {
  it('a turn line names the round and the creature', () => {
    // GIVEN
    const r = duel();
    // WHEN
    const events = r.endTurn();
    // THEN
    assert.equal(pick(lines(r.state, events), 'turn').text, "Round 1 — Goblin Cutter's turn.");
  });

  it('opening a door reads as a door line', () => {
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
    const door = pick(lines(r.state, events), 'door');
    assert.equal(door.text, 'Borin opens a door.');
    assert.equal(door.kind, 'door');
    // …and with no opener the door speaks for itself
    assert.equal(describeEvent(r.state, mkEvent({ type: 'DoorOpened', doorId: 'door-a', byId: null }))?.text, 'A door opens.');
  });

  it('room clears, victory and death saves have their own wording', () => {
    // GIVEN
    const r = duel();
    const st = r.state;
    // THEN
    assert.equal(describeEvent(st, mkEvent({ type: 'RoomCleared', roomId: 'r1', xp: 150, combatantIds: ['cutter'] }))?.text, 'Room cleared! +150 XP');
    assert.equal(describeEvent(st, mkEvent({ type: 'DeathSave', combatantId: 'borin', natural: 7, total: 7, result: 'fail', failures: 2 }))?.text, "Borin's death save: 7 — failure (2 of 3)");
    assert.equal(describeEvent(st, mkEvent({ type: 'DeathSave', combatantId: 'borin', natural: 20, total: 20, result: 'surge', failures: 0 }))?.text, "Borin's death save: 20 — surges back!");
    const end = r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'victory' });
    const ls = lines(r.state, end);
    assert.equal(pick(ls, 'Victory').text, 'Victory!');
    assert.equal(pick(ls, 'Victory').tone, 'good');
  });

  it('the not-automated channel is loud and warns', () => {
    // GIVEN — a power the compiler could not express
    const odd = crushingBlow({ id: 'pw-odd', name: 'Odd Strike', notAutomated: ['the target is polymorphed'] });
    const r = duel([odd]);
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-odd', targetIds: ['cutter'] });
    // THEN
    const warn = pick(lines(r.state, events), 'Not automated');
    assert.equal(warn.text, 'Not automated for Borin: the target is polymorphed');
    assert.equal(warn.tone, 'warn');
  });
});

// ── totality ─────────────────────────────────────────────────────────────

describe('The describer is total', () => {
  it('noise produces no line and an unknown event never throws', () => {
    // GIVEN
    const r = duel();
    const st = r.state;
    // THEN
    assert.equal(describeEvent(st, mkEvent({ type: 'ActionSpent', combatantId: 'borin', action: 'standard' })), null);
    assert.equal(describeEvent(st, mkEvent({ type: 'MoveStep', combatantId: 'borin', from: cell(2, 2), to: cell(3, 2), step: 1 })), null);
    assert.equal(describeEvent(st, mkEvent({ type: 'ExplorationTick', ticks: 1, combatantId: 'borin' })), null);
    assert.equal(describeEvent(st, mkEvent({ type: 'AuraTicked', ownerId: 'cutter', auraId: 'a1', combatantId: 'borin', when: 'start' })), null);
    assert.equal(describeEvent(st, mkEvent({ type: 'OrderSet', order: ['borin', 'cutter'] })), null);
    assert.equal(describeEvent(st, { seq: 1, cmd: 1, round: 1, turnId: null, body: { type: 'NoSuchEvent' } as unknown as EncounterEventBody }), null);
  });

  it('a note passes through with its own tone', () => {
    // GIVEN
    const r = duel();
    // THEN
    const note = describeEvent(r.state, mkEvent({ type: 'Note', text: 'the torch gutters', tone: 'warn' }));
    assert.equal(note?.text, 'the torch gutters');
    assert.equal(note?.tone, 'warn');
    assert.equal(note?.kind, 'note');
  });

  it('every line carries the sequence and round of its event', () => {
    // GIVEN
    const r = duel();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'borin', powerId: 'pw-crush', targetIds: ['cutter'] });
    // THEN
    for (const l of lines(r.state, events)) {
      const src = events.find(e => e.seq === l.seq);
      assert.ok(src, `line ${l.seq} came from an event`);
      assert.equal(l.round, src.round);
    }
  });
});
