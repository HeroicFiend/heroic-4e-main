/**
 * 0.8.322 — an owned companion gets a board token (NWuG1J5i0wkO9bj8PcPt + TM4ujA8z45oPo1SdvK0b; 
 * Zf0zKx6RorrHZ004sWd6). The Fey Beast Tamer's displacer beast and the Animal Master's raven were seated in the
 * engine (the tracker listed them, they occupied squares) but the map layer draws tokens and nothing made one for a
 * hero's own companion — only the hired delve companion and the heroes got tokens. The token's id is the engine
 * combatant's id, so the position mirror moves it with the creature, and it is the owner's to see and drag.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownedCompanionToken } from '../../packages/client/src/proving/companionTokens.ts';
import type { MonsterSetup } from '../../packages/shared/src/combat/types.ts';

const beast: MonsterSetup = {
  kind: 'monster', id: 'hero-token-1-companion-ID_TIV_FEY_BEAST_COMPANION-1', name: 'Trained Displacer Beast',
  side: 'party', controller: 'host', pos: { x: 8, y: 4, elev: 0 }, level: 3, role: null, groupRole: 'standard',
  size: 'medium', maxHp: 18, speed: 8, defenses: { ac: 16, fort: 12, ref: 16, will: 16 },
  abilities: { str: 14, con: 12, dex: 16, int: 4, wis: 12, cha: 8 },
  ownerId: 'hero-token-1', companion: { kind: 'animal', acts: 'ownersTurn', label: 'Trained Displacer Beast' },
  powers: [],
} as unknown as MonsterSetup;

test('the token carries the engine id, the owner, the ally side and the seat position', () => {
  const t = ownedCompanionToken(beast, 'uid-owner', 0);
  assert.equal(t.id, beast.id, 'token id = combatant id, so the engine mirror moves it');
  assert.equal(t.ownerId, 'uid-owner');
  assert.equal(t.alignment, 'ally');
  assert.equal(t.isPlayerControlled, true);
  assert.equal(t.hidden, false);
  assert.deepEqual({ x: t.x, y: t.y }, { x: 8, y: 4 });
  assert.equal(t.size, 'medium');
  assert.equal(t.currentHp, 18);
  assert.equal(t.maxHp, 18);
  assert.equal(t.initials, 'T');
  assert.equal(t.encounterLabel, 'Trained Displacer Beast');
  assert.equal(t.floor, 0);
});

test('a companion with no size or label still makes a legible token', () => {
  const raven = { ...beast, id: 'hero-token-1-companion-RAVEN', name: 'Raven', size: undefined, companion: undefined, maxHp: 1 } as unknown as MonsterSetup;
  const t = ownedCompanionToken(raven, 'uid-owner', 2);
  assert.equal(t.size, 'medium');
  assert.equal(t.encounterLabel, 'Companion');
  assert.equal(t.name, 'Raven');
  assert.equal(t.floor, 2);
  assert.equal(t.maxHp, 1);
});
