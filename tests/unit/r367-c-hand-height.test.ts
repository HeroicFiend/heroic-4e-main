/**
 * 0.8.367 (lane C, the 0.8.366 list: "Fly BY HAND is only a log line"): a token's height at the table run by hand is its
 * `altitude` (the field the engine mirror writes in a fight the table runs, one "↑N" badge), and the by-hand reach,
 * adjacency and distance maths count it the engine's way (utils/tokenHeight over shared geometry).
 *
 * Run: node --import tsx --test tests/unit/r367-c-hand-height.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { ref } from 'vue';
import { useCombatAutomation } from '../../packages/client/src/composables/useCombatAutomation.js';
import { handMoveLands, heightWords, tokenDistance, tokenHeight, tokenVerticalGap } from '../../packages/client/src/utils/tokenHeight.js';
import { tokenAltitudeLabel, type MapToken } from '../../packages/client/src/engine/types.js';

const tok = (id: string, x: number, y: number, over: Partial<MapToken> = {}): MapToken => ({
  id, name: id, x, y, size: 'medium', color: 0, initials: id.slice(0, 2), statusEffects: [], elevation: 0, hidden: false,
  isPlayerControlled: false, ...over,
} as MapToken);
const hero = (id: string, x: number, y: number, over: Partial<MapToken> = {}) => tok(id, x, y, { isPlayerControlled: true, characterId: `c-${id}`, ownerId: 'p', ...over });

describe('a by-hand flier\'s height', () => {
  it('counts the ground and the air, the engine\'s way', () => {
    assert.equal(tokenHeight(tok('a', 0, 0, { altitude: 2 })), 2);
    assert.equal(tokenHeight(tok('a', 0, 0, { elevation: 1, altitude: 2 })), 3);
    assert.equal(tokenVerticalGap(tok('a', 0, 0, { altitude: 3 }), tok('b', 0, 1)), 3);
    // A Large ogre (2 tall) beside a hero 2 up is 1 square from it: its head is at level 1.
    assert.equal(tokenVerticalGap(tok('ogre', 0, 0, { size: 'large' }), tok('h', 2, 0, { altitude: 2 })), 1);
    assert.equal(tokenDistance(tok('a', 0, 0, { altitude: 3 }), tok('b', 1, 0)), 3, 'beside it on the board, 3 up: 3 squares');
    assert.equal(tokenDistance(tok('a', 0, 0), tok('b', 5, 0)), 5);
    assert.equal(heightWords(2), '2 squares up');
    assert.equal(heightWords(0), null);
    assert.equal(tokenAltitudeLabel(2), '↑2', 'the same badge as a delve or table-run flier');
  });

  it('a flier 2 up is out of melee reach: no opportunity attack, no flank', () => {
    const goblin = tok('goblin', 4, 5);
    const flier = hero('flier', 4, 4, { altitude: 2 });
    const warned = useCombatAutomation(ref([flier, goblin])).detectOpportunityAttacks(flier, 4, 4, 4, 2).map(w => w.threateningTokenName);
    assert.deepEqual(warned, [], 'it was never next to the goblin');
    const low = hero('low', 4, 4, { altitude: 1 });
    assert.deepEqual(useCombatAutomation(ref([low, goblin])).detectOpportunityAttacks(low, 4, 4, 4, 2).map(w => w.threateningTokenName), ['goblin'], '1 up is still adjacent');
  });

  it('which by-hand moves land a flier', () => {
    for (const m of ['walk', 'shift', 'run', 'charge', 'crawl', 'squeeze']) assert.equal(handMoveLands(m), true, m);
    for (const m of ['fly', 'teleport', 'forced', 'granted']) assert.equal(handMoveLands(m), false, m);
  });

  it('the page writes the height on the token, says it is not enforced, and lands on Walk', () => {
    const src = fs.readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
    assert.match(src, /void tokenSync\.pushTokenUpdate\(t\.id, \{ altitude: h \}\);/);
    assert.match(src, /data-testid="hand-height-chip"/);
    assert.match(src, /Shows height only: flying and falling are not enforced\./);
    assert.match(src, /if \(m === 'walk' && moveMode\.value === 'fly'\) landHandFlier\(moveSubject\.value\);/);
    const sync = fs.readFileSync('packages/client/src/composables/useTokenSync.ts', 'utf8');
    assert.match(sync, /altitude: token\.altitude \?\? 0,/, 'saved on the token');
    assert.match(sync, /altitude: \(data\.altitude as number \| undefined\) \?\? 0,/, 'read back by every seat');
  });
});

// ── 0.8.367 lane C follow-up: the by-hand height goes into the fight the table runs ─────────────────────────────────
import { tableEncounterSetup } from '../../packages/client/src/proving/tableSetup.js';
import { createEncounter } from '../../packages/shared/src/combat/engine.js';
import { pc } from '../../packages/shared/tests/combat/harness.js';

describe('a by-hand flier sits down in the fight at its height', () => {
  it('the token\'s altitude is the combatant\'s; a token on the ground stays on the ground', () => {
    const block = (name: string) => JSON.stringify({
      id: `mm-${name}`, name, level: 1, role: 'skirmisher', groupRole: 'standard', origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
      abilities: { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 }, hp: 20, bloodiedValue: 10, ac: 15, fortitude: 13, reflex: 13, will: 13,
      speed: 6, speedModifiers: [], initiative: 0, actionPoints: 0, savingThrows: 0, resistances: [], immunities: [], vulnerabilities: [],
      perception: 0, senses: [], languages: [], skills: {}, equipment: [], alignment: 'evil', xp: 100, tags: [], createdBy: 't', createdAt: 0, updatedAt: 0,
      powers: [{ id: 'p1', name: 'Claw', actionType: 'standard', usage: 'at-will', keywords: [], sortOrder: 0, basic: true, range: 'Melee 1', attackType: 'melee', attackBonus: 5, defense: 'AC', hitDamage: '1d6 damage', targets: 'One creature' }],
      traits: [],
    });
    const res = tableEncounterSetup({
      map: { width: 10, height: 10, cellSize: 64, tiles: {}, walls: [], doors: [], terrainMarkers: [] },
      tokens: [
        { id: 'aria', name: 'Aria', x: 1, y: 1, characterId: 'c-aria', ownerId: 'u-a', isPlayerControlled: true, altitude: 1 },
        { id: 'bat', name: 'Bat', x: 5, y: 5, monsterData: block('Bat'), currentHp: 20, maxHp: 20, altitude: 2 },
        { id: 'rat', name: 'Rat', x: 6, y: 5, monsterData: block('Rat'), currentHp: 20, maxHp: 20, altitude: 0 },
      ],
      heroes: [pc('aria', { name: 'Aria', controller: 'player:u-a', pos: { x: 1, y: 1, elev: 0 }, characterId: 'c-aria' } as never)],
      seed: 1, reactionWindowMs: 0, hostUid: 'u-dm',
    });
    assert.deepEqual(res.skipped, []);
    const alt = Object.fromEntries(res.setup.combatants.map(c => [c.id, c.altitude ?? 0]));
    assert.deepEqual(alt, { aria: 1, bat: 2, rat: 0 });
    const s = createEncounter(res.setup);
    assert.equal(s.combatants.bat.altitude, 2);
    assert.equal(s.combatants.aria.altitude, 1);
    assert.equal(s.combatants.rat.altitude, undefined, 'on the ground: no altitude');
  });
  it('the mirror writes the engine\'s altitude back onto the token (the height it ends the fight at stays)', () => {
    const src = fs.readFileSync('packages/client/src/composables/useEngineMirrors.ts', 'utf8');
    assert.match(src, /altitude: Math\.max\(0, c\.altitude \?\? 0\),/);
  });
});
