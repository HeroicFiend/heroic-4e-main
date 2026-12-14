/**
 * Rules battery — 0.8.353 (V-CTABLE2): a table grab and a hidden creature carried into "Run with the engine" as the
 * engine's own rule (`TableCarry`, engine/tableCarry.ts) instead of V-TABLE-B's labelled note, where the board allows it.
 * A power's defence-bonus number rides in as the engine's `defenseBonus` (the client's mapping, tests/unit/v-ctable2-1106;
 * the effect itself is checked here). Contract: ENGINE-SEMANTICS.md "0.8.353 — V-CTABLE2".
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner, type Runner } from './harness.js';
import { createEncounter } from '../../src/combat/engine.js';
import { replay, commandsFrom } from '../../src/combat/replay.js';
import { redactEventForSide } from '../../src/combat/redact.js';
import { hiddenFrom } from '../../src/combat/conditions.js';
import { defenseWithTerms } from '../../src/combat/modifiers.js';
import type { Battlefield, Command, EncounterSetup } from '../../src/combat/types.js';

const OPTIONS = {
  mode: 'table' as const, autoPlayerReactions: false, knockOutPolicy: 'ask' as const, exploration: false,
  autoWipe: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, reactionWindowMs: 0,
};

function setup(over: Partial<Battlefield> = {}, orcPos = { x: 3, y: 2 }): EncounterSetup {
  return {
    seed: 11,
    battlefield: { ...encounter({ combatants: [] }).battlefield, ...over },
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', speed: 6 }),
      pc('hero2', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 8, controller: 'player:u2', speed: 6 }),
      monster('orc', { pos: { ...orcPos, elev: 0 }, initiativeBonus: 0, controller: 'host' }),
    ],
    objects: [],
    options: OPTIONS,
  };
}

function table(over: Partial<Battlefield> = {}, orcPos?: { x: number; y: number }): Runner {
  const r = runner(createEncounter(setup(over, orcPos)));
  r.start();
  return r;
}

const grab = (targetId: string, byId: string): Command => ({ type: 'TableCarry', actorId: 'host', targetId, carry: 'grabbed', byId, label: 'from the table' } as Command);
const hide = (targetId: string): Command => ({ type: 'TableCarry', actorId: 'host', targetId, carry: 'hidden', label: 'from the table' } as Command);

describe('0.8.353 a table grab carried in as a real hold', () => {
  it('the orc adjacent to the hero holds the grab: grabbed by the orc, in its grabbing list, an escape is offered', () => {
    const r = table();
    r.do(grab('hero', 'orc'));
    const g = r.at('hero').conditions.find(x => x.kind === 'grabbed');
    assert.ok(g, 'a real grabbed condition');
    assert.equal(g!.sourceId, 'orc');
    assert.equal(g!.duration.kind, 'whileGrabbed');
    assert.ok(r.at('orc').status.grabbing.includes('hero'));
    assert.ok(!r.at('hero').conditions.some(x => x.kind === 'custom'), 'no note chip');
    assert.ok(r.log.some(e => e.body.type === 'Grabbed'));
  });

  it('the grab ends when the two part (the engine rule a note never had)', () => {
    const r = table();
    r.do(grab('hero', 'orc'));
    r.do({ type: 'SetAway', actorId: 'host', targetId: 'orc', away: 1 } as Command);
    assert.ok(!r.at('hero').conditions.some(x => x.kind === 'grabbed'), 'released once the grabber is gone');
  });

  it('a grabber out of reach: the note chip, with a Note that says why', () => {
    const r = table({}, { x: 6, y: 2 });
    r.do(grab('hero', 'orc'));
    assert.ok(!r.at('hero').conditions.some(x => x.kind === 'grabbed'));
    const chip = r.at('hero').conditions.find(x => x.kind === 'custom');
    assert.equal(chip?.data?.tableCarry, 'grabbed');
    assert.equal(chip?.data?.label, 'Grabbed (noted from the table)');
    assert.ok(r.log.some(e => e.body.type === 'Note' && /not within reach/.test((e.body as { text: string }).text)));
  });

  it('a grabber that cannot act: the note chip', () => {
    const r = table();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', label: 'from the table', effect: { kind: 'condition', condition: 'stunned', duration: 'encounter', who: 'target' } } as Command);
    r.do(grab('hero', 'orc'));
    assert.ok(!r.at('hero').conditions.some(x => x.kind === 'grabbed'));
    assert.equal(r.at('hero').conditions.find(x => x.kind === 'custom')?.data?.tableCarry, 'grabbed');
  });

  it('a seat cannot issue it; a grab with no grabber is refused', () => {
    const r = table();
    assert.equal(r.tryDo({ ...grab('hero', 'orc'), actorId: 'hero' } as unknown as Command).legality.legal, false);
    assert.equal(r.tryDo({ type: 'TableCarry', actorId: 'host', targetId: 'hero', carry: 'grabbed' } as Command).legality.legal, false);
    assert.equal(r.tryDo(grab('hero', 'hero')).legality.legal, false);
  });
});

describe('0.8.353 a table hidden creature carried in as the engine\'s Stealth', () => {
  it('in superior cover: hidden from both heroes, per enemy (vsId), no Stealth number on it', () => {
    const r = table({ superiorCover: ['3,2'] });
    r.do(hide('orc'));
    const orc = r.at('orc');
    assert.equal(orc.status.hidden, true);
    assert.ok(hiddenFrom(orc, r.at('hero')));
    assert.ok(hiddenFrom(orc, r.at('hero2')));
    assert.deepEqual(orc.conditions.filter(x => x.kind === 'hidden').map(x => x.data?.vsId).sort(), ['hero', 'hero2']);
    assert.ok(orc.conditions.every(x => x.kind !== 'hidden' || x.data?.stealth == null));
  });

  it('a wall between it and one hero only: hidden from that one, the Note names who sees it', () => {
    // A full wall at x = 5 (rows 0-4) blocks the hero at 2,2 from the orc at 7,2; hero2 at 9,5 sees it.
    const blocked = [0, 1, 2, 3, 4].map(y => `5,${y}`);
    const r = table({ blocked }, { x: 7, y: 2 });
    r.do(hide('orc'));
    const orc = r.at('orc');
    assert.ok(hiddenFrom(orc, r.at('hero')));
    assert.ok(!hiddenFrom(orc, r.at('hero2')));
    assert.ok(r.log.some(e => e.body.type === 'Note' && /not from hero2/.test((e.body as { text: string }).text)));
  });

  it('in plain view of every enemy: the note chip, not hidden', () => {
    const r = table();
    r.do(hide('orc'));
    assert.equal(r.at('orc').status.hidden, false);
    assert.equal(r.at('orc').conditions.find(x => x.kind === 'custom')?.data?.tableCarry, 'hidden');
    assert.ok(r.log.some(e => e.body.type === 'Note' && /sees orc plainly/.test((e.body as { text: string }).text)));
  });

  it('a Search can find it (10 + its Stealth, the set-up-hidden rule)', () => {
    const r = table({ superiorCover: ['3,2'] });
    r.do(hide('orc'));
    const legal = r.tryDo({ type: 'Search', actorId: 'hero' } as Command);
    // The hero's turn is first (initiative 10): the Search is a legal minor action against a hidden creature.
    assert.equal(legal.legality.legal, true, legal.legality.reasons.join('; '));
  });
});

describe('0.8.353 replay and redaction', () => {
  it('a record with carried grabs and hiding replays to the same state', () => {
    const s = setup({ superiorCover: ['3,2'] });
    const r = runner(createEncounter(s));
    r.start();
    r.do(grab('hero', 'orc'));
    r.do(hide('orc'));
    const res = replay(s, commandsFrom(r.log), r.state.rngLog);
    assert.deepEqual(res.rejected, []);
    assert.equal(res.state.version, r.state.version);
    assert.deepEqual(res.state.combatants, r.state.combatants);
  });

  it('the party feed withholds a carry on a creature it has not seen', () => {
    const r = table();
    const events = r.do(hide('orc'));
    r.at('orc').status.seenBy = ['enemy'];
    const cmd = events.find(e => e.body.type === 'CommandExecuted')!;
    assert.equal(redactEventForSide(r.state, cmd, 'party'), null);
  });
});

describe('0.8.353 a power\'s defence bonus rides in as numbers', () => {
  it('ApplyEffect defenseBonus +2 AC (power) from the table raises the AC an attack reads', () => {
    const r = table();
    const before = defenseWithTerms(r.at('hero'), 'ac', []).value;
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', label: 'from the table',
      effect: { kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'encounter', who: 'target', bonusType: 'power' } } as Command);
    assert.equal(defenseWithTerms(r.at('hero'), 'ac', []).value, before + 2);
  });
});
