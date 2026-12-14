/**
 * 0.8.351 — lane T-RULES, the table half of a user's RvySxgftasNTOHPjU8r7 ("Doesn't seem like 'stabilize' actually works
 * on dying characters"). The record shows the stabilize worked; nothing on the token said so. These pin what the seat sees:
 * the dying token's "stabilized" chip (and the condition it names), and that a seat may apply the by-hand Stabilize to
 * its own side (a helpful effect the host's seat guard lets through).
 *
 * Run: node --import tsx --test tests/unit/t-rules-1105.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encounter, monster, pc } from '../../packages/shared/tests/combat/harness.ts';
import { isHandyEffect, isHelpfulEffect } from '../../packages/shared/src/combat/noteSuggestions.ts';
import { CONDITIONS_4E } from '../../packages/client/src/data/conditions4e.ts';
import type { EncounterState } from '../../packages/shared/src/combat/types.ts';

type Tok = { id: string; x: number; y: number; statusEffects?: string[]; activeConditions?: Array<{ conditionId: string }>; [k: string]: unknown };

async function mirrorsFor(tokens: Tok[]) {
  const { useEngineMirrors } = await import('../../packages/client/src/composables/useEngineMirrors.ts');
  const patches: Array<[string, Record<string, unknown>]> = [];
  const m = useEngineMirrors({
    campaignId: 't-rules-test', uid: () => 'u1', tokens: () => tokens as never,
    pushTokenMove: async () => {},
    pushTokenUpdate: async (id: string, patch: Record<string, unknown>) => { patches.push([id, patch]); },
    rebuildTokens: () => {}, doors: () => [], setDoor: () => {}, traps: () => [], setTrap: () => {},
    persistRuntime: () => {}, recordLog: async () => {}, ownerOf: () => null,
  } as never);
  return { m, patches, settle: () => new Promise(r => setTimeout(r, 10)) };
}

/** The fighter of the record, dying at −2 (prone, dying, unconscious), beside the warlord. */
function dyingFighter(): EncounterState {
  const s = encounter({ combatants: [
    pc('bledo', { pos: { x: 39, y: 27, elev: 0 } }),
    pc('fighter', { pos: { x: 40, y: 28, elev: 0 } }),
    monster('enforcer', { pos: { x: 41, y: 29, elev: 0 } }),
  ] });
  const f = s.combatants.fighter;
  f.hp = -2;
  f.status.dying = true;
  f.conditions.push(
    { id: 'fx-p', kind: 'prone', duration: { kind: 'permanent' } } as never,
    { id: 'fx-d', kind: 'dying', duration: { kind: 'permanent' } } as never,
    { id: 'fx-u', kind: 'unconscious', duration: { kind: 'permanent' } } as never,
  );
  return s;
}

const chips = (t: Tok): string[] => (t.statusEffects ?? []) as string[];

test('a dying token carries no "stabilized" chip until a stabilize lands, then carries it right after "dying"', async () => {
  const s = dyingFighter();
  const tokens: Tok[] = ['bledo', 'fighter', 'enforcer'].map(id => ({ id, x: 0, y: 0 }));
  const { m, settle } = await mirrorsFor(tokens);
  m.mirrorTokens(s, new Set(['fighter']));
  await settle();
  const fighter = tokens[1];
  assert.ok(chips(fighter).includes('dying'), chips(fighter).join(','));
  assert.equal(chips(fighter).includes('stabilized'), false);

  s.combatants.fighter.status.stable = true;
  m.mirrorTokens(s, new Set(['fighter']));
  await settle();
  const list = chips(fighter);
  assert.ok(list.includes('stabilized'), list.join(','));
  assert.equal(list.indexOf('stabilized'), list.indexOf('dying') + 1, `"stabilized" sits beside "dying": ${list.join(',')}`);
  assert.ok(list.indexOf('stabilized') < 4, 'within the four icons a token draws');

  // Damage ends it: the chip goes with the flag.
  s.combatants.fighter.status.stable = false;
  m.mirrorTokens(s, new Set(['fighter']));
  await settle();
  assert.equal(chips(fighter).includes('stabilized'), false);
});

test('the "stabilized" condition has a chip and says what it means; the "dying" text is the 4e death save', () => {
  const st = CONDITIONS_4E.stabilized;
  assert.ok(st, 'a catalog entry the token and the tracker can draw');
  assert.match(st.effect, /no death saving throws until it takes damage/);
  assert.doesNotMatch(CONDITIONS_4E.dying.effect, /10\+ stabilizes/, 'a 10 on a death save does not stabilize in 4e');
  assert.match(CONDITIONS_4E.dying.effect, /DC 15 Heal check stabilizes/);
});

test('the by-hand Stabilize is an effect a seat may apply to its own side', () => {
  const e = { kind: 'stabilize', who: 'target' } as const;
  assert.equal(isHandyEffect(e), true);
  assert.equal(isHelpfulEffect(e), true);
});
