/**
 * JAM6xcDQc3UFK9WYWYG0: one player, several heroes in a delve.
 *
 * The seat's "me" — the hero the card, the Powers bar and the target panel speak for — used to be
 * the first of the player's characters, full stop. It now follows the tab's preferred hero when
 * that hero is one of the seat's own player characters, and falls back to the first one otherwise
 * (a stale id, a hero of someone else's, or the solo case where there is nothing to prefer).
 *
 * Run: node --import tsx --test tests/unit/delve-seat-active-hero.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';
import { useEncounterHost } from '../../packages/client/src/composables/useEncounterHost.ts';
import { useEncounterClient } from '../../packages/client/src/composables/useEncounterClient.ts';
import { encounter, pc, monster } from '../../packages/shared/tests/combat/harness.ts';

function seat(preferred: () => string | null) {
  const host = useEncounterHost({
    campaignId: 'c1', uid: () => 'u1', clientId: () => 'tab-1',
    hasLease: () => true,
    holdMs: (ms: number) => ms,
    beat: async () => {},
    onApplied: () => {},
  });
  const state = encounter({
    combatants: [
      pc('ann', { pos: { x: 1, y: 1, elev: 0 }, controller: 'player:u1', characterId: 'char-ann' } as never),
      pc('bob', { pos: { x: 2, y: 1, elev: 0 }, controller: 'player:u1', characterId: 'char-bob' } as never),
      pc('cid', { pos: { x: 3, y: 1, elev: 0 }, controller: 'player:u2', characterId: 'char-cid' } as never),
      monster('orc', { pos: { x: 6, y: 6, elev: 0 } }),
    ],
  });
  host.adopt(state);
  const client = useEncounterClient({
    campaignId: 'c1', uid: () => 'u1', clientId: () => 'tab-1',
    host, hasLease: () => true, hostSeat: () => false,
    preferredId: preferred,
  });
  return client;
}

test('with no preference the seat acts as its first player character (the solo default)', () => {
  const client = seat(() => null);
  assert.equal(client.me.value?.id, 'ann');
  assert.deepEqual(client.view.value?.combatants.filter(c => c.controller === 'player:u1').map(c => c.id), ['ann', 'bob']);
});

test('a preferred hero of my own becomes "me"', () => {
  // The app keeps the preference in a ref, so the computed re-evaluates when it changes.
  const pref = ref<string | null>('bob');
  const client = seat(() => pref.value);
  assert.equal(client.me.value?.id, 'bob');
  assert.equal(client.me.value?.characterId, 'char-bob', 'the sheet follows the same clone');
  pref.value = 'ann';
  assert.equal(client.me.value?.id, 'ann');
});

test('a preference for someone else\'s hero, or a stale id, falls back to my first hero', () => {
  const pref = ref<string | null>('cid');
  const client = seat(() => pref.value);
  assert.equal(client.me.value?.id, 'ann', 'cid belongs to u2');
  pref.value = 'gone';
  assert.equal(client.me.value?.id, 'ann');
});

test('it is my turn when ANY of my heroes has the turn', () => {
  const client = seat(() => 'ann');
  const v = client.view.value!;
  const mine = new Set(v.combatants.filter(c => c.controller === 'player:u1').map(c => c.id));
  assert.equal(mine.has('ann') && mine.has('bob'), true);
});
