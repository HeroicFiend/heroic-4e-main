/**
 * 0.8.351 (lane U-VERIFY-VTT, item 7): V-CTABLE's "Stand up (move action)" at a by-hand table. Driven headless on the
 * emulators (scripts/qa-tmp/u-verify-vtt-1105-emu.mjs, SUITE=table): the player's Stand up took prone off the live doc
 * (conditions []), but a DM-applied prone also sits on the PC token's `statusEffects` (useTokenEffects.addCondition's
 * map-icon mirror), and nothing on the player's side cleared it — the DM's map still drew the hero prone. Stand up now
 * drops the mirror on the player's own token as well.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';

const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
const effects = readFileSync('packages/client/src/composables/useTokenEffects.ts', 'utf8');
const fn = (name: string): string => {
  const i = vtt.indexOf(`function ${name}(`);
  assert.ok(i > 0, `${name} is in VttPage`);
  return vtt.slice(i, vtt.indexOf('\n}\n', i) + 2);
};

describe('Stand up clears the token mirror the DM sees', () => {
  it('a DM-applied condition on a PC is mirrored onto the token statusEffects (the reason the mirror must go too)', () => {
    assert.match(effects, /if \(token\.characterId\) \{[\s\S]*?pcWrite\(token\.characterId, \{ conditions, conditionDurations: durations, saveEnds \}\)[\s\S]*?statusEffects: token\.statusEffects/);
  });
  it('standUpByHand removes prone from the live state AND un-mirrors it from the player\'s own token', () => {
    const body = fn('standUpByHand');
    assert.match(body, /combatResources\.removeCondition\('prone'\);\s*unmirrorMyTokenCondition\('prone'\);/);
  });
  it('the un-mirror writes only the player\'s own (or the DM\'s) token, through the token write queue', () => {
    const body = fn('unmirrorMyTokenCondition');
    assert.match(body, /t\.characterId === selectedCharId\.value/);
    assert.match(body, /tok\.ownerId !== currentUserId\.value && !isDm\.value/);
    assert.match(body, /tokenSync\.pushTokenUpdate\(tok\.id, \{ statusEffects: tok\.statusEffects \}\)/);
  });
});
