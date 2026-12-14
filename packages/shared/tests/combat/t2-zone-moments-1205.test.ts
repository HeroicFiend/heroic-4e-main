/**
 * 0.8.363 (lane T2 item 5 — JDcwN44n: zones by class of wording). The shared zone reader (parseZoneText,
 * zoneMoments1205) now reads, for every zone and not per power:
 *   - the OWNER's turn: "At the start of your turn, each creature within the zone takes …" (Rain of Colorless Fire), "at the
 *     end of your next turn" — ticks on the owner's turn for every creature inside (onOwnerStartTurn / onOwnerEndTurn);
 *   - "once per turn" / "once per round" anywhere in the zone's text, round receipts shared by every turn of the round;
 *   - a damage type list ("10 acid, cold, fire, lightning, and thunder damage") as one amount;
 *   - "passes through" / "moves into" as entering; "moves into the zone or within it" as moving inside;
 *   - an event-led sentence ("Whenever you take damage from an attack, each enemy within the zone takes 5 psychic damage")
 *     is NOT a start-of-turn tick: it is left by hand and says so;
 *   - "the origin square of the zone" and "the target" (one creature) are left by hand and say so.
 * Texts are the compendium's (local mirror, 2026-12-05).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t2-zone-moments-1205.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner, evs } from './harness.js';
import { compileCard } from './d-grammar-1103-kit.js';
import { parseZoneText } from '../../src/combat/effectText.js';
import { zoneEventLed, zoneMomentsOf } from '../../src/combat/zoneMoments1205.js';

const TEXT = {
  agonyField: 'The attack creates a zone in a close burst 1. The zone lasts until the end of your next turn. When you move, the zone moves with you, remaining centered on you. Whenever you take damage from an attack, each enemy within the zone takes 5 psychic damage.',
  pillar: 'The burst creates a zone of divine fire that lasts until the end of your next turn. When any enemy within the zone leaves it or hits or misses you or your allies outside it, that enemy takes 5 fire damage.',
  stonewrack: 'The burst creates a zone of jagged stone that lasts until the end of your next turn. Each creature that moves into the zone or within it without shifting or crawling takes 2d6 damage and is knocked prone.',
  temple: 'The attack creates a zone of radiant energy in a close burst 2. The zone lasts until the end of the encounter. The target takes 25 radiant damage whenever it leaves the zone. Any enemy other than the target takes 25 radiant damage when entering the zone or ending its turn there. An enemy that enters or leaves the zone as a result of forced movement does not take this damage.',
  maw: 'The burst creates a zone of difficult terrain that lasts until the end of your next turn. Any creature that enters the origin square of the zone or ends its turn there takes 10 acid, cold, fire, lightning, and thunder damage. You must then teleport the creature to a square within 20 squares of you that is outside the zone. The creature then falls prone, and it is dazed until the start of your next turn. When the zone appears, make the following attack.',
  rain: 'The burst creates a zone of colorless fire that lasts until the end of your next turn. At the start of your turn, each creature within the zone takes 3d10 + your Wisdom modifier fire damage.',
  binding: 'Creates a 1-square-radius zone centered on the square until the end of the encounter. A creature passing through the zone or starting its turn in the zone is slowed until the end of its turn.',
};

const n = (xs: unknown[] | undefined): number => xs?.length ?? 0;

describe('T2 item 5 — the shared zone reader, by class of wording', () => {
  it('Rain of Colorless Fire acts at the start of the OWNER\'s turn on every creature inside, never at a creature\'s own start', () => {
    const z = parseZoneText(TEXT.rain);
    assert.equal(n(z.effects.onOwnerStartTurn), 1);
    assert.equal(n(z.effects.onStartTurn), 0);
    assert.equal(n(z.effects.onEndTurn), 0);
    const d = z.effects.onOwnerStartTurn![0] as { kind: string; dice?: string; damageType?: string[] };
    assert.equal(d.kind, 'damage');
    assert.match(JSON.stringify(d), /3d10/);
    assert.match(JSON.stringify(d), /fire/);
    assert.match(JSON.stringify(d), /wis/i);
  });

  it('Agony Field\'s "whenever you take damage" is not a turn tick: nothing timed, and the by-hand note says when', () => {
    const z = parseZoneText(TEXT.agonyField);
    for (const k of ['onEnter', 'onStartTurn', 'onEndTurn', 'onLeave', 'onOwnerStartTurn', 'onOwnerEndTurn'] as const) assert.equal(n(z.effects[k]), 0, k);
    assert.ok(z.notAutomated.some(s => /by hand/i.test(s) && /whenever you take damage/i.test(s)), z.notAutomated.join(' | '));
    assert.ok(zoneEventLed('Whenever you take damage from an attack, each enemy within the zone takes 5 psychic damage.'));
    assert.equal(zoneEventLed('Any creature that ends its turn there takes 5 fire damage.'), null);
  });

  it('Pillar of Guardian Flame: an enemy leaving takes 5 fire; its hit-or-miss trigger is left by hand', () => {
    const z = parseZoneText(TEXT.pillar);
    assert.equal(n(z.effects.onLeave), 1);
    assert.equal(z.effects.filters?.onLeave ?? z.effects.filter, 'enemy');
    assert.equal(n(z.effects.onStartTurn), 0);
    assert.ok(z.notAutomated.some(s => /hits or misses/i.test(s)), z.notAutomated.join(' | '));
  });

  it('Stonewrack: moving into the zone or within it — 2d6 and prone; "without shifting" is said', () => {
    const z = parseZoneText(TEXT.stonewrack);
    assert.equal(n(z.effects.onEnter) > 0, true);
    assert.equal(z.effects.movesWithin, true);
    assert.equal(n(z.effects.onStartTurn), 0);
    assert.ok(z.notAutomated.some(s => /shift/i.test(s)), z.notAutomated.join(' | '));
  });

  it('Temple of Resolution: enemies entering or ending their turn take 25 radiant; the target\'s own rule is said', () => {
    const z = parseZoneText(TEXT.temple);
    assert.equal(n(z.effects.onEnter), 1);
    assert.equal(n(z.effects.onEndTurn), 1);
    assert.equal(n(z.effects.onStartTurn), 0);
    assert.ok(z.notAutomated.some(s => /target/i.test(s)), z.notAutomated.join(' | '));
  });

  it('Elemental Maw: the type list is one amount, but only the origin square counts — left by hand, and said', () => {
    const z = parseZoneText(TEXT.maw);
    assert.equal(n(z.effects.onEnter) + n(z.effects.onEndTurn) + n(z.effects.onStartTurn), 0, 'never ticked on the whole zone');
    assert.ok(z.notAutomated.some(s => /by hand/i.test(s) && /origin square/i.test(s)), z.notAutomated.join(' | '));
  });

  it('Binding Arrows: passing through is entering; starting its turn there — slowed', () => {
    const z = parseZoneText(TEXT.binding);
    assert.equal(n(z.effects.onEnter), 1);
    assert.equal(n(z.effects.onStartTurn), 1);
    assert.deepEqual(zoneMomentsOf('A creature passing through the zone or starting its turn in the zone is slowed'), { enters: true, starts: true, endsTurn: false, ownerStart: false, ownerEnd: false });
  });

  it('once per turn / once per round are read wherever the zone says them', () => {
    const t = parseZoneText('The burst creates a zone that lasts until the end of your next turn. Any creature that enters the zone or ends its turn there takes 5 fire damage. A creature can take this damage only once per turn.');
    assert.equal(t.effects.oncePerTurn, true);
    const r = parseZoneText('The burst creates a zone that lasts until the end of your next turn. Any creature that enters the zone or ends its turn there takes 5 fire damage. A creature takes this damage only once per round.');
    assert.equal(r.effects.oncePerRound, true);
    assert.notEqual(r.effects.oncePerTurn, true);
  });
});

const RAIN = compileCard({
  id: 'T2_RAIN', name: 'Rain of Colorless Fire', usage: 'Daily', action: 'Standard action', attackType: 'Close burst 2', keywords: 'Divine, Fire, Zone', className: 'Invoker',
  Effect: TEXT.rain,
}, 20);

function fight() {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, powers: [RAIN.def], maxHp: 300, level: 20 }),
    monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 900, level: 20 }),
  ] }));
  r.start();
  if (r.turn() !== 'hero') r.untilTurn('hero');
  return r;
}

describe('T2 item 5 — the engine ticks a zone on its owner\'s turn', () => {
  it('Rain of Colorless Fire: nothing when placed or on the orc\'s turn; at the start of the hero\'s next turn the orc burns', () => {
    const r = fight();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: RAIN.def.id });
    const zone = r.state.zones.find(z => z.ownerId === 'hero');
    assert.ok(zone, 'the zone is up');
    const orcHp0 = r.at('orc').hp;
    const placed = r.endTurn();
    const onOrcTurn = [...placed, ...r.untilTurn('hero')];
    const ticks = evs(onOrcTurn, 'ZoneTicked').filter(e => e.combatantId === 'orc');
    assert.equal(ticks.length, 1, 'one tick for the orc');
    assert.equal(ticks[0].when, 'ownerStart');
    assert.ok(r.at('orc').hp < orcHp0, 'the orc took the fire');
    assert.ok(orcHp0 - r.at('orc').hp >= 3, '3d10 + Wisdom at least 3');
    // and never on the orc's own turn start
    assert.equal(evs(onOrcTurn, 'ZoneTicked').filter(e => e.combatantId === 'orc' && e.when === 'start').length, 0);
  });

  it('"at the end of your next turn": not at the end of the turn it was made, once at the end of the next, then the zone ends', () => {
    const card = compileCard({
      id: 'T2_NEXT_END', name: 'Test Closing Zone', usage: 'Daily', action: 'Standard action', attackType: 'Close burst 2', keywords: 'Zone', className: 'Wizard',
      Effect: 'The burst creates a zone that lasts until the end of your next turn. At the end of your next turn, each creature within the zone takes 10 thunder damage.',
    }, 20);
    const z = parseZoneText('The burst creates a zone that lasts until the end of your next turn. At the end of your next turn, each creature within the zone takes 10 thunder damage.');
    assert.equal(n(z.effects.onOwnerEndTurn), 1);
    assert.equal(z.effects.ownerTickNext, true);
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, powers: [card.def], maxHp: 300, level: 20 }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 900, level: 20 }),
    ] }));
    r.start();
    if (r.turn() !== 'hero') r.untilTurn('hero');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: card.def.id });
    const first = [...r.endTurn(), ...r.untilTurn('hero')];
    assert.equal(evs(first, 'ZoneTicked').filter(e => e.combatantId === 'orc').length, 0, 'not on the turn it was made');
    const hp = r.at('orc').hp;
    const second = r.endTurn();
    assert.deepEqual(evs(second, 'ZoneTicked').filter(e => e.combatantId === 'orc').map(e => e.when), ['ownerEnd']);
    assert.equal(hp - r.at('orc').hp, 10);
    assert.equal(r.state.zones.filter(x => x.ownerId === 'hero').length, 0, 'the zone ended on that turn');
  });
});
