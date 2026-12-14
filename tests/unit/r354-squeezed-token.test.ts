/**
 * 0.8.354 (gHvMLTF6veC4YAFGjcww; shared/combat/squeezeSpace1110.ts): a squeezing creature is DRAWN in the
 * space it squeezed into. The engine mirror writes the token's size while a creature bigger than one square squeezes
 * (Large → a one-square token, Huge → 2×2), puts the full size back when the squeeze ends, and never writes a size for
 * a creature one square wide (a hero's token keeps whatever size its player gave it).
 *
 * Run: node --import tsx --test tests/unit/r354-squeezed-token.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encounter, monster, pc } from '../../packages/shared/tests/combat/harness.ts';
import { enterSqueezedSpace, leaveSqueezedSpace } from '../../packages/shared/src/combat/squeezeSpace1110.ts';
import type { EncounterState } from '../../packages/shared/src/combat/types.ts';

type Tok = { id: string; x: number; y: number; size?: string; [k: string]: unknown };
async function mirrorsFor(tokens: Tok[]) {
  const { useEngineMirrors } = await import('../../packages/client/src/composables/useEngineMirrors.ts');
  const updates: Array<[string, Record<string, unknown>]> = [];
  const m = useEngineMirrors({
    campaignId: 'r354-squeeze', uid: () => 'u1', tokens: () => tokens as never,
    pushTokenMove: async () => {},
    pushTokenUpdate: async (id, patch) => { updates.push([id, patch as Record<string, unknown>]); },
    rebuildTokens: () => {}, doors: () => [], setDoor: () => {}, traps: () => [], setTrap: () => {},
    persistRuntime: () => {}, recordLog: async () => {}, ownerOf: () => null,
  });
  const settle = () => new Promise(r => setTimeout(r, 10));
  return { m, updates, settle };
}
function board(): EncounterState {
  const s = encounter({ combatants: [
    pc('hero', { pos: { x: 1, y: 1, elev: 0 } }),
    monster('fiend', { pos: { x: 6, y: 4, elev: 0 }, size: 'large' } as never),
    monster('titan', { pos: { x: 8, y: 8, elev: 0 }, size: 'huge' } as never),
  ] });
  for (const c of Object.values(s.combatants)) c.status.seenBy = ['party'];
  return s;
}

test('a Large creature that squeezes is drawn in one square, and in two again when the squeeze ends', async () => {
  const s = board();
  const tokens: Tok[] = [{ id: 'hero', x: 1, y: 1, size: 'medium' }, { id: 'fiend', x: 6, y: 4, size: 'large' }, { id: 'titan', x: 8, y: 8, size: 'huge' }];
  const { m, updates, settle } = await mirrorsFor(tokens);
  m.mirrorTokens(s, new Set(['hero', 'fiend', 'titan']));
  await settle();
  assert.equal(tokens[1].size, 'large');
  assert.equal(tokens[2].size, 'huge');
  assert.ok(!updates.some(([id, p]) => id === 'hero' && 'size' in p), 'a one-square creature\'s token size is never written');

  enterSqueezedSpace(s.combatants.fiend);
  enterSqueezedSpace(s.combatants.titan);
  updates.length = 0;
  m.mirrorTokens(s, new Set(['fiend', 'titan']));
  await settle();
  assert.equal(tokens[1].size, 'medium', 'Large squeezes into one square');
  assert.equal(tokens[2].size, 'large', 'Huge squeezes into 2×2');
  assert.ok(updates.some(([id, p]) => id === 'fiend' && p.size === 'medium'), 'and the token doc is told, so every seat draws it');

  leaveSqueezedSpace(s.combatants.fiend);
  updates.length = 0;
  m.mirrorTokens(s, new Set(['fiend']));
  await settle();
  assert.equal(tokens[1].size, 'large');
  assert.ok(updates.some(([id, p]) => id === 'fiend' && p.size === 'large'));
});
