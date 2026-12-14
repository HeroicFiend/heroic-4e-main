/**
 * 0.8.353 (lane T-LOOT; Nov 6 decision 2 — sMrkz4pD43ACU10q7P00: "How do I give my fighter the Belt of Vigor he
 * found in the strongbox?") — the run's loot list (engine/loot.ts): the host lists a find, a seat gives it to a hero,
 * worn at once (its numbers on the hero: the belt's +1 healing surge value), carried and equipped later, taken off,
 * handed on, kept; the record replays to the same hero.
 *
 * Map: the O-GEN objective room (12 × 8) with the strongbox at (9,5); a guard in a held room far away keeps the delve in
 * exploration until the test alerts it.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter, execute, propose } from '../../src/combat/engine.js';
import { replayEvents } from '../../src/combat/replay.js';
import { seededRng } from '../../src/combat/rng.js';
import type { Battlefield, Command, EncounterEvent, EncounterSetup, EncounterState, LootFind } from '../../src/combat/types.js';
import { heroParty } from '../../src/proving/heroFixtures.js';
import { quickMonsterSetup } from '../../src/proving/monsterKits.js';
import { delveOptions } from '../../src/proving/mapToEncounter.js';
import { view } from '../../src/combat/view.js';
import { describeEvents } from '../../src/combat/describe.js';
import { DELVE_OBJECTIVE_ID } from '../../src/proving/runTypes.js';

const W = 20, H = 8;
function setup(): EncounterSetup {
  const room: string[] = [], far: string[] = [];
  const blocked: string[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (x < 12) room.push(`${x},${y}`);
    else if (x >= 14) far.push(`${x},${y}`);
    else blocked.push(`${x},${y}`);
  }
  const bf = {
    width: W, height: H, blocked, difficult: [], hazard: [], cover: [], superiorCover: [], doors: [],
    rooms: [
      { id: 'room-obj', cells: room, status: 'cleared', members: [] },
      { id: 'room-far', cells: far, status: 'held', members: ['guard'] },
    ],
  } as unknown as Battlefield;
  const party = heroParty(3, ['defender', 'striker'], [{ x: 8, y: 4, elev: 0 }, { x: 7, y: 4, elev: 0 }], { idPrefix: 'hero' });
  party[0].controller = 'host';
  party[1].controller = 'player:p2';
  const guard = quickMonsterSetup(3, 'soldier', 'standard', { id: 'guard', pos: { x: 18, y: 6, elev: 0 }, roomId: 'room-far', alerted: false });
  return {
    seed: 11, battlefield: bf, combatants: [...party, guard],
    objects: [{ id: DELVE_OBJECTIVE_ID, kind: 'chest', label: 'the strongbox', cells: [{ x: 9, y: 5 }], hidden: false, data: { objective: 'chest' } }],
    options: delveOptions(),
  };
}

// The strongbox's treasure as the host lists it (the names the v13 build rolled; ids as the compendium answers them).
const BELT: LootFind = { name: 'Belt of Vigor (heroic tier)', entryId: 'a27cc6ca-8877-455f-9854-0b2ef9fe58b3', internalId: 'ID_FMP_MAGIC_ITEM_1110', level: 2, slot: 'waist', itemType: 'Waist Slot Item', note: 'Level 2 magic item' };
const COIN: LootFind = { name: '720 gp in mixed coin', gp: 720 };
const FOUND: Command = { type: 'AddLoot', actorId: 'host', source: { kind: 'objective', key: 'objective', label: 'the strongbox' }, items: [BELT, COIN] };

function run() {
  const rng = seededRng(3);
  const events: EncounterEvent[] = [];
  let s = createEncounter(setup());
  const step = (cmd: Command) => { const r = execute(s, cmd, rng); events.push(...r.events); s = r.state; return r; };
  step({ type: 'StartEncounter', actorId: 'host' });
  const heroes = Object.values(s.combatants).filter(c => c.kind === 'pc').map(c => c.id);
  return { get s() { return s; }, step, events, heroes };
}

describe('T-LOOT — the run\'s loot list', () => {
  it('the host lists the strongbox\'s treasure once; the party reads it; a seat may not list a find', () => {
    const r = run();
    assert.equal(r.s.phase, 'exploration');
    const seat = propose(r.s, { ...FOUND, actorId: r.heroes[0] } as unknown as Command);
    assert.equal(seat.legal, false, 'AddLoot is a host command');
    const found = r.step(FOUND);
    assert.equal(found.legality.legal, true, found.legality.reasons.join('|'));
    const ev = found.events.find(e => e.body.type === 'LootFound');
    assert.ok(ev && ev.body.type === 'LootFound' && ev.body.items.length === 2);
    const list = view(r.s, 'party').loot ?? [];
    assert.deepEqual(list.map(l => [l.id, l.name, l.heldBy, l.equipped]), [['loot-1', BELT.name, null, false], ['loot-2', COIN.name, null, false]]);
    assert.equal(list[0].slot, 'waist');
    assert.equal(list[1].gp, 720);
    assert.equal(view(r.s, 'enemy').loot, undefined, 'the monsters do not read the party\'s loot');
    const again = r.step(FOUND);
    assert.equal(again.legality.legal, false);
    assert.match(again.legality.reasons.join('|'), /already on the loot list/);
    const lines = describeEvents(r.s, found.events).map(l => l.text);
    assert.ok(lines.some(t => /Found \(the strongbox\): Belt of Vigor \(heroic tier\), 720 gp/.test(t)), lines.join('\n'));
  });

  it('Give to the fighter with the waist free: worn at once, +1 healing surge value — a surge heals one more', () => {
    const r = run();
    r.step(FOUND);
    const [fighter, other] = r.heroes;
    const sv = r.s.combatants[fighter].surgeValue;
    const give = r.step({ type: 'GiveLoot', actorId: other, lootId: 'loot-1', toId: fighter, equip: { slot: 'waist', delta: { surgeValue: 1 } } });
    assert.equal(give.legality.legal, true, give.legality.reasons.join('|'));
    assert.equal(r.s.combatants[fighter].surgeValue, sv + 1);
    const lv = view(r.s, 'party').loot!.find(l => l.id === 'loot-1')!;
    assert.equal(lv.heldBy, fighter);
    assert.equal(lv.equipped, true);
    assert.equal(lv.equippedSlot, 'waist');
    const lines = describeEvents(r.s, give.events).map(l => l.text);
    assert.ok(lines.some(t => /gives Belt of Vigor \(heroic tier\) to/.test(t)), lines.join('\n'));
    assert.ok(lines.some(t => /puts on Belt of Vigor \(heroic tier\) \(waist\) — \+1 healing surge value/.test(t)), lines.join('\n'));
    // The surge the seat spends between fights heals the belt's value.
    r.step({ type: 'SetHp', actorId: 'host', targetId: fighter, hp: 3 });
    const heal = r.step({ type: 'ApplyEffect', actorId: fighter, targetId: fighter, effect: { kind: 'heal', surge: true }, label: 'rest' });
    assert.equal(heal.legality.legal, true, heal.legality.reasons.join('|'));
    assert.equal(r.s.combatants[fighter].hp, Math.min(r.s.combatants[fighter].maxHp, 3 + sv + 1));
    // The seat's own view says the new value (the "Spend a surge (+N hp)" button reads it).
    assert.equal(view(r.s, 'party').combatants.find(c => c.id === fighter)?.surgeValue, sv + 1);
  });

  it('coin is not handed out; nothing is handed out in a fight; a number past any item is refused', () => {
    const r = run();
    r.step(FOUND);
    const [fighter] = r.heroes;
    assert.match(propose(r.s, { type: 'GiveLoot', actorId: fighter, lootId: 'loot-2', toId: fighter }).reasons.join('|'), /coin is the party/);
    assert.match(propose(r.s, { type: 'GiveLoot', actorId: fighter, lootId: 'loot-1', toId: fighter, equip: { slot: 'waist', delta: { surgeValue: 40 } } }).reasons.join('|'), /whole number/);
    assert.match(propose(r.s, { type: 'GiveLoot', actorId: fighter, lootId: 'loot-1', toId: fighter, equip: { slot: 'mainHand', delta: {} } }).reasons.join('|'), /worn slot only/);
    assert.match(propose(r.s, { type: 'GiveLoot', actorId: fighter, lootId: 'loot-1', toId: 'guard' }).reasons.join('|'), /not one of the party's heroes/);
    r.step({ type: 'Alert', actorId: 'host', roomId: 'room-far', reason: 'manual' });
    assert.ok(r.s.phase === 'combat' || r.s.phase === 'surprise');
    assert.match(propose(r.s, { type: 'GiveLoot', actorId: fighter, lootId: 'loot-1', toId: fighter }).reasons.join('|'), /not during a fight/);
  });

  it('carried, then Equip (putting the hero\'s own card away), Take off, handed on worn — the hero is put back exactly', () => {
    const r = run();
    r.step(FOUND);
    const [fighter, rogue] = r.heroes;
    const f0 = structuredClone(r.s.combatants[fighter]);
    const g0 = structuredClone(r.s.combatants[rogue]);
    // Carried (the waist was taken by the hero's own belt).
    const carried = r.step({ type: 'GiveLoot', actorId: fighter, lootId: 'loot-1', toId: fighter });
    assert.equal(carried.legality.legal, true, carried.legality.reasons.join('|'));
    assert.equal(r.s.combatants[fighter].surgeValue, f0.surgeValue);
    assert.equal(view(r.s, 'party').loot![0].equipped, false);
    // Only the holder equips it.
    assert.match(propose(r.s, { type: 'EquipLoot', actorId: rogue, lootId: 'loot-1', equip: { slot: 'waist', delta: {} } }).reasons.join('|'), /does not have/);
    // Equip: swaps out the hero's own belt (its card goes away), the item's own card comes onto the bar.
    const own = f0.powers[f0.powers.length - 1].def;
    const itemCard = { ...structuredClone(own), id: 'belt-power', name: 'Belt Power' };
    const eq = r.step({ type: 'EquipLoot', actorId: fighter, lootId: 'loot-1', equip: { slot: 'waist', delta: { surgeValue: 1, defenses: { fort: 1 } }, powers: [itemCard], stowPowerIds: [own.id], replaces: 'Rope Belt' } });
    assert.equal(eq.legality.legal, true, eq.legality.reasons.join('|'));
    const f1 = r.s.combatants[fighter];
    assert.equal(f1.surgeValue, f0.surgeValue + 1);
    assert.equal(f1.defenses.fort, f0.defenses.fort + 1);
    assert.ok(f1.powers.some(p => p.def.id === `${fighter}-loot-1-belt-power` && p.def.name === 'Belt Power'), 'the item\'s card is on the bar');
    assert.ok(!f1.powers.some(p => p.def.id === own.id), 'the replaced item\'s card is put away');
    assert.equal(view(r.s, 'party').loot![0].replaces, 'Rope Belt');
    // Take off.
    const off = r.step({ type: 'EquipLoot', actorId: fighter, lootId: 'loot-1', equip: null });
    assert.equal(off.legality.legal, true, off.legality.reasons.join('|'));
    const f2 = r.s.combatants[fighter];
    assert.equal(f2.surgeValue, f0.surgeValue);
    assert.equal(f2.defenses.fort, f0.defenses.fort);
    assert.deepEqual(f2.powers.map(p => p.def.id).sort(), f0.powers.map(p => p.def.id).sort(), 'the bar is the hero\'s own again');
    // Worn again, then handed on worn: the fighter is put back, the rogue wears it.
    r.step({ type: 'EquipLoot', actorId: fighter, lootId: 'loot-1', equip: { slot: 'waist', delta: { surgeValue: 1 } } });
    const on = r.step({ type: 'GiveLoot', actorId: fighter, lootId: 'loot-1', toId: rogue, equip: { slot: 'waist', delta: { surgeValue: 1 } } });
    assert.equal(on.legality.legal, true, on.legality.reasons.join('|'));
    assert.equal(r.s.combatants[fighter].surgeValue, f0.surgeValue);
    assert.equal(r.s.combatants[rogue].surgeValue, g0.surgeValue + 1);
    assert.ok(on.events.some(e => e.body.type === 'LootUnequipped'), 'taken off before it changes hands');
  });

  it('Keep on sheet is recorded for the holder only, once — also after the run has ended; the record replays', () => {
    const r = run();
    r.step(FOUND);
    const [fighter, rogue] = r.heroes;
    r.step({ type: 'GiveLoot', actorId: rogue, lootId: 'loot-1', toId: fighter, equip: { slot: 'waist', delta: { surgeValue: 1 } } });
    assert.match(propose(r.s, { type: 'KeepLoot', actorId: rogue, lootId: 'loot-1' }).reasons.join('|'), /give .* to the hero who keeps it first/);
    r.step({ type: 'EndEncounter', actorId: 'host', outcome: 'retreat' });
    assert.equal(r.s.phase, 'ended');
    const keep = r.step({ type: 'KeepLoot', actorId: fighter, lootId: 'loot-1' });
    assert.equal(keep.legality.legal, true, keep.legality.reasons.join('|'));
    assert.deepEqual(view(r.s, 'party').loot![0].keptBy, [fighter]);
    assert.match(propose(r.s, { type: 'KeepLoot', actorId: fighter, lootId: 'loot-1' }).reasons.join('|'), /already kept/);
    assert.match(propose(r.s, { type: 'GiveLoot', actorId: fighter, lootId: 'loot-1', toId: rogue }).reasons.join('|'), /ended|not under way/);
    // Replay: the same loot list, the same hero.
    const replayed = replayEvents(setup(), r.events, r.s.rngLog ?? []);
    assert.deepEqual(replayed.state.loot, r.s.loot);
    assert.equal(replayed.state.combatants[fighter].surgeValue, r.s.combatants[fighter].surgeValue);
  });
});
