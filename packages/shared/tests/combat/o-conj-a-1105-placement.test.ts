/**
 * Lane O-CONJ-A (0.8.351; owed from 0.8.348 F-CONJ "Honest gaps"): placement.
 *
 *  - several-conjuration cards get one picked square per conjuration (prod text, read 2026-11-05):
 *    Guardian Archons (9261e96c-3ca7-4fc5-ab26-dced9d1df074), Tentacles of Cryonax (61e2a3bc-f4cc-48dd-9ad3-994ecbdcf473),
 *    Spellplague Guardians (79e3e93b-a36f-4822-83cc-6d63605e2019), Call Forth the Seven Keys
 *    (dfde3931-ffe0-4ef7-b5fe-5d227295f454), Knights of Unyielding Valor (821ee63a-2db1-4bfe-972c-066998bc7a5e);
 *  - the spirit companion (Call Spirit Companion, 28219ea5-a4e5-4e4b-8cef-03db06b2bb06) is placed in a picked square;
 *  - the seat's lit squares (`placementCells`) read the engine's sight over a terrain WITH sight-blocking zones — a square
 *    behind a cloud is not lit, and every lit square is one the engine accepts.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-conj-a-1105-placement.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, key, monster, pc, runner, type PowerDef, type Runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { placementCells } from '../../src/combat/engine/conjurations.js';
import { buildTerrain } from '../../src/combat/geometry.js';
import { view } from '../../src/combat/view.js';
import type { Zone } from '../../src/combat/types.js';

const AB = { str: 10, con: 12, dex: 12, int: 18, wis: 16, cha: 16 };
const CTX = { level: 10, abilities: AB };
const base = { usage: 'Daily', target: null, attackLine: null, hitLine: null, missLine: null } as const;

const GUARDIAN_ARCHONS: PcPowerInput = { ...base, id: '9261e96c-3ca7-4fc5-ab26-dced9d1df074', name: 'Guardian Archons', actionType: 'Standard Action', attackType: 'Close', rangeLine: 'Close burst 5', keywords: ['Arcane', 'Conjuration', 'Elemental'], className: 'Primordial Adept', level: 10, type: 'Utility',
  effectLine: "You conjure three elemental guardians, each in an unoccupied square in the burst. They remain until the end of your next turn. Enemies cannot enter the guardians' spaces, but you and your allies can move through them. You can make opportunity attacks through each guardian as if you occupied its square." } as PcPowerInput;
const TENTACLES: PcPowerInput = { ...base, id: '61e2a3bc-f4cc-48dd-9ad3-994ecbdcf473', name: 'Tentacles of Cryonax', actionType: 'Standard Action', attackType: 'Close', rangeLine: 'Close burst 10', keywords: ['Arcane', 'Cold', 'Conjuration', 'Elemental'], className: 'Warlock', level: 5, type: 'Attack',
  effectLine: 'You conjure two icy tentacles, each in an unoccupied square in the burst. The tentacles persist until the end of your next turn. Each creature other than you that starts its turn adjacent to a tentacle takes 5 cold damage, and it is slowed until the end of its next turn. While a tentacle persists, you can use the secondary power through it.',
  sustainLine: 'Roll a d6. On a 1, remove one tentacle. On a 6, add one tentacle to an unoccupied square within 10 squares of you. If you have one or more tentacles remaining, the effect persists until the end of your next turn. Otherwise, the effect ends.' } as PcPowerInput;
const SPELLPLAGUE: PcPowerInput = { ...base, id: '79e3e93b-a36f-4822-83cc-6d63605e2019', name: 'Spellplague Guardians', actionType: 'Standard action', attackType: 'Ranged', rangeLine: 'Ranged 10', keywords: ['Arcane', 'Conjuration'], className: 'Spellscarred', level: 22, type: 'Utility',
  effectLine: "You conjure five human-shaped creatures. Each occupies 1 square. When you take a move action, you can move each conjuration 3 squares. Enemies can't enter a square occupied by a conjured guardian, but allies can move through the guardians' spaces as if the guardians were allies. The conjured guardians grant cover to allies but not enemies." } as PcPowerInput;
const SEVEN_KEYS: PcPowerInput = { ...base, id: 'dfde3931-ffe0-4ef7-b5fe-5d227295f454', name: 'Call Forth the Seven Keys', actionType: 'Standard action', attackType: 'Close', rangeLine: 'Close burst 10', keywords: ['Conjuration', 'Psionic'], className: 'Eighth Seal', level: 26, type: 'Utility',
  effectLine: 'You conjure seven keybearers in unoccupied squares within range. Each keybearer lasts until the end of the encounter or until expended. A keybearer occupies its square, and you and your allies can move through it. A keybearer can be attacked. It has resist 20 to all damage and 1 hit point. When reduced to 0 hit points, it is destroyed.' } as PcPowerInput;
const KNIGHTS: PcPowerInput = { ...base, id: '821ee63a-2db1-4bfe-972c-066998bc7a5e', name: 'Knights of Unyielding Valor', actionType: 'Standard Action', attackType: 'Ranged', rangeLine: 'Ranged 10', keywords: ['Conjuration', 'Divine'], className: 'Cleric', level: 10, type: 'Utility',
  effectLine: "You conjure four ghostly knights, each occupying a different square within range. The knights last until the end of the encounter. They grant partial cover to you and your allies. Enemies can't enter the knights' spaces, but you and your allies can move through them.  The knights can't attack or be attacked or damaged." } as PcPowerInput;
const SPIRIT: PcPowerInput = { ...base, usage: 'At-Will', id: '28219ea5-a4e5-4e4b-8cef-03db06b2bb06', name: 'Call Spirit Companion', actionType: 'Minor Action', attackType: 'Close', rangeLine: 'Close burst 20', keywords: ['Conjuration', 'Primal'], className: 'Shaman', level: null, type: 'Feature',
  effectLine: 'You conjure your spirit companion in an unoccupied square in the burst. The spirit lasts until you fall unconscious or until you dismiss it as a minor action. The spirit occupies 1 square. Enemies cannot move through its space, but allies can. When you take a move action, you can also move the spirit a number of squares equal to your speed.\r\tThe spirit can be targeted by melee or ranged attacks, although it lacks hit points. If a single melee or ranged attack deals damage to the spirit equal to 10 + one-half your level or higher, the spirit disappears, and you take damage equal to 5 + one-half your level. Otherwise, the spirit is unaffected by the attack.',
  requirementLine: 'Your spirit companion must not be present.' } as PcPowerInput;

const def = (p: PcPowerInput): PowerDef => compilePcPower(p, CTX).def;
const conjureOf = (d: PowerDef) => [...(d.before ?? []), ...d.effect].find(e => e.kind === 'conjure') as Extract<PowerDef['effect'][number], { kind: 'conjure' }>;

function board(powers: PowerDef[], width = 30): Runner {
  const r = runner(encounter({
    battlefield: arena(width, 14),
    combatants: [
      pc('hero', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 10, abilities: AB, powers, level: 10 }),
      monster('orc', { pos: { x: 25, y: 6, elev: 0 }, initiativeBonus: 0 }),
    ],
  }));
  r.start();
  return r;
}

describe('O-CONJ-A placement — compile from prod text', () => {
  it('each several-conjuration card wants one picked square per conjuration, within the card\'s range', () => {
    const want: Array<[PcPowerInput, number, number]> = [[GUARDIAN_ARCHONS, 3, 5], [TENTACLES, 2, 10], [SPELLPLAGUE, 5, 10], [SEVEN_KEYS, 7, 10], [KNIGHTS, 4, 10]];
    for (const [p, count, range] of want) {
      const cj = conjureOf(def(p));
      assert.equal(cj.count, count, p.name);
      assert.deepEqual(cj.placement, { range, unoccupied: true }, p.name);
      assert.equal(cj.shape, undefined, `${p.name}: one square each, not a shape`);
    }
  });
  it('the spirit companion\'s square is picked in its burst (close burst 20)', () => {
    assert.deepEqual(conjureOf(def(SPIRIT)).placement, { range: 20, unoccupied: true });
  });
});

describe('O-CONJ-A placement — on the board', () => {
  it('Guardian Archons: three squares or none — one, a repeat, or one out of range is refused', () => {
    const ga = def(GUARDIAN_ARCHONS);
    const r = board([ga]);
    const use = (origin: { x: number; y: number }, placements: Array<{ x: number; y: number }>) =>
      r.check({ type: 'UsePower', actorId: 'hero', powerId: ga.id, targetIds: [], origin, cells: [origin], options: { placements } });
    assert.match(use(cell(7, 6), []).reasons.join(' '), /needs 3 squares/);
    assert.match(use(cell(7, 6), [cell(7, 6), cell(8, 6)]).reasons.join(' '), /square of its own/);
    assert.match(use(cell(7, 6), [cell(8, 6), cell(12, 6)]).reasons.join(' '), /outside range 5/);
    assert.equal(use(cell(7, 6), [cell(8, 6), cell(9, 7)]).legal, true);
  });

  it('Guardian Archons: three guardians stand in the three picked squares, each blocking enemies', () => {
    const ga = def(GUARDIAN_ARCHONS);
    const r = board([ga]);
    const out = r.do({ type: 'UsePower', actorId: 'hero', powerId: ga.id, targetIds: [], origin: cell(7, 6), cells: [cell(7, 6)], options: { placements: [cell(8, 6), cell(9, 7)] } });
    const made = evs(out, 'Conjured');
    assert.deepEqual(made.map(m => m.cells[0]), ['7,6', '8,6', '9,7']);
    assert.deepEqual(made.map(m => m.label), ['Guardian Archons 1', 'Guardian Archons 2', 'Guardian Archons 3']);
    assert.ok(r.state.conjurations.every(c => c.blocks === 'enemies'));
  });

  it('Tentacles of Cryonax (an attack card aimed at each enemy in its burst): two tentacles where they were put', () => {
    const t = def(TENTACLES);
    const r = board([t]);
    const out = r.do({ type: 'UsePower', actorId: 'hero', powerId: t.id, targetIds: [], origin: cell(10, 6), cells: [cell(10, 6)], options: { placements: [cell(12, 4)] } });
    assert.deepEqual(evs(out, 'Conjured').map(m => m.cells[0]), ['10,6', '12,4']);
  });

  it('Call Forth the Seven Keys: seven keybearers, seven squares', () => {
    const k = def(SEVEN_KEYS);
    const r = board([k]);
    const squares = [cell(6, 6), cell(7, 6), cell(8, 6), cell(9, 6), cell(10, 6), cell(11, 6), cell(12, 6)];
    const out = r.do({ type: 'UsePower', actorId: 'hero', powerId: k.id, targetIds: [], origin: squares[0], cells: [squares[0]], options: { placements: squares.slice(1) } });
    assert.equal(evs(out, 'Conjured').length, 7);
  });

  it('the seat is told how many squares to pick', () => {
    const ga = def(GUARDIAN_ARCHONS);
    const r = board([ga]);
    const vp = view(r.state, 'party').combatants.find(c => c.id === 'hero')!.powers?.find(p => p.id === ga.id) as { place?: { range: number; count?: number } } | undefined;
    assert.deepEqual(vp?.place, { range: 5, count: 3 });
  });

  it('the spirit companion: refused without a square, placed in the picked one fifteen squares off', () => {
    const sp = def(SPIRIT);
    const r = board([sp]);
    const none = r.check({ type: 'UsePower', actorId: 'hero', powerId: sp.id, targetIds: [] });
    assert.equal(none.legal, false);
    assert.match(none.reasons.join(' '), /conjuration origin square/);
    const out = r.do({ type: 'UsePower', actorId: 'hero', powerId: sp.id, targetIds: [], origin: cell(20, 6), cells: [cell(20, 6)] });
    assert.deepEqual(evs(out, 'Conjured')[0].cells, ['20,6']);
    assert.equal(r.state.conjurations.find(c => c.companion === 'spirit')?.cells[0], '20,6');
  });
});

describe('O-CONJ-A placement — the lit squares read the engine\'s sight, zones included', () => {
  it('a square behind a sight-blocking cloud is not lit; every lit square is one the engine accepts', () => {
    const ga = def(GUARDIAN_ARCHONS);
    const r = board([ga]);
    // A wall of fog two squares east of the hero, three squares tall (y 5–7).
    r.state.zones.push({ id: 'zfog', label: 'Fog', ownerId: 'orc', cells: [key(7, 5), key(7, 6), key(7, 7)], effects: { blocksSight: true } as Zone['effects'],
      duration: { kind: 'untilEndOfEncounter' }, enteredThisTurn: [], createdRound: 1, armed: true } as never);
    const hero = r.at('hero');
    const occupied = new Set<string>([key(5, 6), key(25, 6)]);
    const withZones = placementCells(buildTerrain(r.state.battlefield, r.state.zones), hero, 5, occupied, r.state.battlefield.elevation);
    const without = placementCells(buildTerrain(r.state.battlefield), hero, 5, occupied, r.state.battlefield.elevation);
    const behind = key(9, 6);
    assert.ok(without.some(c => key(c.x, c.y) === behind), 'without the zones the square behind the fog was lit (the 0.8.348 gap)');
    assert.ok(!withZones.some(c => key(c.x, c.y) === behind), 'with the zones it is not');
    // Every lit square passes the engine's own placement test (three distinct lit squares at a time).
    for (let i = 0; i + 2 < withZones.length; i += 3) {
      const [a, b, c] = withZones.slice(i, i + 3);
      const check = r.check({ type: 'UsePower', actorId: 'hero', powerId: ga.id, targetIds: [], origin: a, cells: [a], options: { placements: [b, c] } });
      assert.equal(check.legal, true, `${key(a.x, a.y)} ${key(b.x, b.y)} ${key(c.x, c.y)}: ${check.reasons.join('; ')}`);
    }
    // …and the square behind the fog is refused by the engine too.
    const refused = r.check({ type: 'UsePower', actorId: 'hero', powerId: ga.id, targetIds: [], origin: cell(9, 6), cells: [cell(9, 6)], options: { placements: [cell(4, 6), cell(4, 7)] } });
    assert.equal(refused.legal, false);
  });
});
