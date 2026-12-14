/**
 * The delve Start says WHICH numbers a re-save would change.
 *
 * A character doc carries `cachedStats` — the numbers the sheet and the party
 * panel read without running the engine. The delve derives its own, so a save
 * written before a rule fix plays correctly but disagrees with the sheet the
 * player is looking at. 289 of 916 community saves (31.6%) differ on at least
 * one field — speed on 175, surges on 87, the defences on 53/41/36/33 — and
 * the only thing ever said was a generic "re-save the character in the
 * builder", which tells a player nothing about what they are re-saving for.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

const seat = { id: 'hero', characterId: 'c-1', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };
const payload = { version: 3, level: 5, selectedEquipment: [], selectedFeats: [] };

const fresh: HeroStamp = {
  maxHp: 48, surgesPerDay: 9, surgeValue: 12, speed: 5, initiative: 3,
  abilities: { Str: 18, Con: 15, Dex: 12, Int: 10, Wis: 13, Cha: 8 },
  defenses: { ac: 21, fortitude: 18, reflex: 14, will: 13 },
  attackRiders: [],
  proficiencies: [],
};

function start(cachedStats?: unknown, stamp: HeroStamp = fresh) {
  return buildHeroSetup(
    { name: 'Borin', level: 5, className: 'Fighter', payload, ...(cachedStats ? { cachedStats } : {}) },
    stamp, new Map(), seat,
  ).warnings;
}

describe('the Start names what a re-save changes', () => {
  it('a stamp that matches the derivation says nothing at all', () => {
    const warnings = start({ ...fresh });
    assert.equal(warnings.some(w => /re-save/.test(w)), false, `saw ${JSON.stringify(warnings)}`);
  });

  it('a save with no cachedStats at all says nothing — absence is not drift', () => {
    assert.equal(start(undefined).some(w => /re-save/.test(w)), false);
  });

  it('the drift is named, from what to what, in the order a player reads them', () => {
    const saved = { ...fresh, speed: 6, surgesPerDay: 8, defenses: { ...fresh.defenses, ac: 20 } };
    const line = start(saved).find(w => /re-save/.test(w));
    assert.ok(line, 'a drifted save must say so');
    assert.match(line, /Healing surges 8 → 9/);
    assert.match(line, /Speed 6 → 5/);
    assert.match(line, /AC 20 → 21/);
    assert.equal(line.indexOf('Healing surges') < line.indexOf('Speed'), true, 'HP, surges, speed, then the defences');
    assert.equal(line.indexOf('Speed') < line.indexOf('AC'), true);
  });

  it('a field only one side carries is not called drift', () => {
    // An older stamp that never carried `initiative` is not evidence that
    // initiative changed; saying so would cry wolf on every legacy save.
    const saved: Record<string, unknown> = { ...fresh };
    delete saved.initiative;
    assert.equal(start(saved).some(w => /Initiative/.test(w)), false);
  });

  it('the pre-September feat-rider note carries the same named list', () => {
    const legacy = { ...fresh, maxHp: 44 };
    const stampWithoutRiders = { ...fresh };
    delete (stampWithoutRiders as { attackRiders?: unknown }).attackRiders;
    const warnings = buildHeroSetup(
      { name: 'Borin', level: 5, className: 'Fighter', payload: { ...payload, selectedFeats: [{ id: 'f1', name: 'Toughness' }] }, cachedStats: legacy },
      stampWithoutRiders, new Map(), seat,
    ).warnings;
    const line = warnings.find(w => /feat attack bonuses are missing/.test(w));
    assert.ok(line, `expected the legacy-stamp note; saw ${JSON.stringify(warnings)}`);
    assert.match(line, /a re-save also moves Max HP 44 → 48/);
    assert.equal(warnings.filter(w => /re-save/.test(w)).length, 1, 'one note, not two');
  });
});
