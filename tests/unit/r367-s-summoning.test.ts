/**
 * 0.8.367 (lane S): the Summoning keyword on the board — the token a summoned creature stands on in a delve and in a
 * fight the table runs (the mirror makes it; before, a mid-fight summon had none), and the by-hand table's "Place the
 * summoned creature" (utils/summonByHand) with the token rule it needs (utils/vttPermissions; check-vtt-rules.mjs pins
 * the firestore.rules side).
 *
 * Run: node --import tsx --test tests/unit/r367-s-summoning.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encounter, pc } from '../../packages/shared/tests/combat/harness.ts';
import type { Combatant, EncounterState } from '../../packages/shared/src/combat/types.ts';
import { summonOfferFrom, summonedTokenFor, freeSquaresBeside, summonTokensToClear } from '../../packages/client/src/utils/summonByHand.ts';
import { tokenWriteAllowed } from '../../packages/client/src/utils/vttPermissions.ts';
import { summonedCreatureToken } from '../../packages/client/src/proving/companionTokens.ts';

/** Obedient Servant (Artificer Attack 1), as the sheet's card holds it. */
const SERVANT_FIELDS = {
  Effect: 'You create a Medium obedient servant in an unoccupied square within range. The servant has speed 6. Any marked enemy that starts its turn adjacent to the servant takes damage equal to your Wisdom modifier. You can give the obedient servant the following special commands.',
  Keywords: 'Arcane, Implement, Summoning',
};

test('"Place the summoned creature" is offered for a Summoning card, read by the engine\'s own sentence reader', () => {
  const offer = summonOfferFrom({ name: 'Obedient Servant', keywords: ['Arcane', 'Implement', 'Summoning'] }, SERVANT_FIELDS);
  assert.ok(offer);
  assert.equal(offer!.label, 'obedient servant');
  assert.equal(offer!.name, 'Obedient Servant');
  assert.equal(offer!.size, 'medium');
  assert.equal(offer!.speed, 6);
  assert.equal(offer!.count, 1);
  // Not on a card without the keyword, even one whose text says "you create".
  assert.equal(summonOfferFrom({ name: 'Wall of Fire', keywords: ['Arcane', 'Conjuration'] }, { Effect: 'You create a wall of fire in an unoccupied square within range.' }), null);
  // "a +4 bonus to AC and a +2 bonus to its other defenses" rides the offer.
  const angel = summonOfferFrom({ name: 'Summon Angel of Light', keywords: 'Divine, Summoning' }, { Effect: 'You summon a Medium angel of light in an unoccupied space within range. The angel has speed 6 and fly 8 (hover). It has a +4 bonus to AC and a +2 bonus to its other defenses.' });
  assert.deepEqual(angel?.defenseBonus, { ac: 4, fort: 2, ref: 2, will: 2 });
});

test('the token: hit points = the summoner\'s bloodied value, defenses = the summoner\'s (plus the card\'s bonus), owned by the player, the summoner named', () => {
  const offer = summonOfferFrom({ name: 'Obedient Servant', keywords: ['Summoning'] }, SERVANT_FIELDS)!;
  const t = summonedTokenFor(offer, {
    id: 'summon-1', summoner: { id: 'tok-hero', name: 'Artur', elevation: 0 }, ownerUid: 'p1',
    stats: { maxHp: 61, defenses: { ac: 18, fortitude: 14, reflex: 15, will: 17 }, level: 5 },
    cell: { x: 4, y: 3 }, floor: 0, createdBy: 'p1',
  });
  assert.equal(t.maxHp, 30);
  assert.equal(t.currentHp, 30);
  assert.equal(t.ownerId, 'p1');
  assert.equal(t.summonOf, 'tok-hero');
  assert.equal(t.hidden, false);
  assert.equal(t.characterId, undefined);
  assert.equal(t.alignment, 'ally');
  const m = JSON.parse(t.monsterData!);
  assert.deepEqual([m.ac, m.fortitude, m.reflex, m.will], [18, 14, 15, 17]);
  assert.equal(m.speed, 6);
});

test('it is put beside the summoner, on a square nothing stands on', () => {
  const me = { x: 2, y: 2, size: 'medium' as const };
  const taken = [me, { x: 1, y: 1, size: 'medium' as const }];
  const [first] = freeSquaresBeside(me, 'medium', taken, { width: 10, height: 10 });
  assert.ok(first);
  assert.ok(Math.max(Math.abs(first.x - 2), Math.abs(first.y - 2)) === 1, 'adjacent');
  assert.notDeepEqual(first, { x: 1, y: 1 });
  // "three Medium mind weirds" — three squares, none shared.
  const three = freeSquaresBeside(me, 'medium', taken, { width: 10, height: 10 }, 3);
  assert.equal(new Set(three.map(c => `${c.x},${c.y}`)).size, 3);
});

test('follow-up: a count-of-N summon places N tokens within the card\'s range; with room for fewer, those that fit, never beyond the range', () => {
  const weirds = summonOfferFrom({ name: 'Summon Mind Weirds', keywords: ['Summoning'] }, { Effect: 'You summon three Medium mind weirds in unoccupied squares within range.', 'Attack Type': 'Ranged 2' })!;
  assert.equal(weirds.count, 3);
  assert.equal(weirds.range, 2);
  assert.equal(weirds.name, 'Mind Weird');
  const me = { x: 5, y: 5, size: 'medium' as const };
  const three = freeSquaresBeside(me, 'medium', [me], { width: 12, height: 12 }, weirds.count, weirds.range!);
  assert.equal(three.length, 3);
  assert.ok(three.every(c => Math.max(Math.abs(c.x - 5), Math.abs(c.y - 5)) <= 2), 'within Ranged 2');
  // Boxed in: the summoner's ring 1 and ring 2 are full but for one square — one placed, two left for the player.
  const walls: Array<{ x: number; y: number; size: 'medium' }> = [];
  for (let x = 3; x <= 7; x++) for (let y = 3; y <= 7; y++) if (!(x === 5 && y === 5) && !(x === 7 && y === 7)) walls.push({ x, y, size: 'medium' });
  const fit = freeSquaresBeside(me, 'medium', [me, ...walls], { width: 12, height: 12 }, 3, 2);
  assert.deepEqual(fit, [{ x: 7, y: 7 }]);
  // No printed range: as near as there is room (up to 6 squares), as before.
  assert.equal(summonOfferFrom({ name: 'Obedient Servant', keywords: ['Summoning'] }, SERVANT_FIELDS)!.range, null);
});

test('follow-up: the summon is named in the card\'s capitalisation (token, log), not the reader\'s lower case', () => {
  const angel = summonOfferFrom({ name: 'Summon Angel of Light', keywords: 'Divine, Summoning' }, { Effect: 'You summon a Medium angel of light in an unoccupied space within range.' })!;
  assert.equal(angel.name, 'Angel of Light');
  const tok = summonedCreatureToken({ id: 'sm1', name: 'Obedient Servant', pos: { x: 1, y: 1, elev: 0 }, sizeCells: 1, hp: 30, maxHp: 30, companion: { kind: 'summon', acts: 'ownersTurn', label: 'obedient servant' } } as never, 'p1', 0);
  assert.equal(tok.name, 'Obedient Servant');
  assert.equal(tok.encounterLabel, 'Summoned Obedient Servant');
});

test('the fight\'s end clears the summons — all of them on the DM\'s screen, a player\'s own on theirs', () => {
  const toks = [
    { id: 'a', summonOf: 'h1', ownerId: 'p1' }, { id: 'b', summonOf: 'h2', ownerId: 'p2' }, { id: 'c', summonOf: null, ownerId: 'p1' },
  ] as never;
  assert.deepEqual(summonTokensToClear(toks, { uid: 'dm', runsTable: true }).map(t => t.id), ['a', 'b']);
  assert.deepEqual(summonTokensToClear(toks, { uid: 'p1', runsTable: false }).map(t => t.id), ['a']);
});

test('the token rule\'s client mirror: a player creates and removes their own summon, nothing else', () => {
  const P1 = { runsTable: false, uid: 'p1', remote: null };
  assert.equal(tokenWriteAllowed('create', { ...P1, summon: { ownerId: 'p1' } }), true);
  assert.equal(tokenWriteAllowed('create', { ...P1, summon: { ownerId: 'p2' } }), false);
  assert.equal(tokenWriteAllowed('create', P1), false);
  assert.equal(tokenWriteAllowed('delete', { ...P1, remote: { ownerId: 'p1' }, summon: { ownerId: 'p1' } }), true);
  assert.equal(tokenWriteAllowed('delete', { ...P1, remote: { ownerId: 'p1' } }), false, 'their hero token stays the DM\'s to delete');
});

/** A fight with one hero and a summoned creature the engine added mid-fight (no token on the board yet). */
function fightWithSummon(): EncounterState {
  const s = encounter({ combatants: [pc('h1', { pos: { x: 1, y: 1, elev: 0 } })] }) as unknown as EncounterState;
  const sm = { ...s.combatants.h1, id: 'sm1', name: 'Obedient Servant', side: 'party', kind: 'monster', ownerId: 'h1', pos: { x: 2, y: 1, elev: 0 }, sizeCells: 1, hp: 30, maxHp: 30,
    status: { ...s.combatants.h1.status }, companion: { kind: 'summon', acts: 'ownersTurn', label: 'obedient servant', commandedRound: null } } as unknown as Combatant;
  s.combatants.sm1 = sm;
  return s;
}

test('a creature summoned mid-fight gets a token (delve, table-run): the summoner\'s seat owns it; it goes when the creature does', async () => {
  const { useEngineMirrors } = await import('../../packages/client/src/composables/useEngineMirrors.ts');
  const tokens: Array<Record<string, unknown>> = [{ id: 'h1', x: 1, y: 1, ownerId: 'p1' }];
  const spawned: Array<[string, string]> = [];
  const removed: string[] = [];
  const m = useEngineMirrors({
    campaignId: 'r367-s', uid: () => 'host', tokens: () => tokens as never,
    pushTokenMove: async () => {}, pushTokenUpdate: async () => {},
    rebuildTokens: () => {}, doors: () => [], setDoor: () => {}, traps: () => [], setTrap: () => {},
    persistRuntime: () => {}, recordLog: async () => {}, ownerOf: (id) => (tokens.find(t => t.id === id)?.ownerId as string) ?? null,
    spawnSummonToken: (c, ownerUid) => { spawned.push([c.id, ownerUid]); tokens.push(summonedCreatureToken(c, ownerUid, 0) as never); },
    removeSummonToken: (id) => { removed.push(id); const i = tokens.findIndex(t => t.id === id); if (i >= 0) tokens.splice(i, 1); },
  });
  const s = fightWithSummon();
  m.mirrorTokens(s, new Set());
  assert.deepEqual(spawned, [['sm1', 'p1']], 'made once, for the summoner\'s player — even outside the batch\'s changed set');
  const tok = tokens.find(t => t.id === 'sm1')!;
  assert.deepEqual([tok.x, tok.y, tok.maxHp, tok.ownerId], [2, 1, 30, 'p1']);
  m.mirrorTokens(s, new Set(['sm1']));
  assert.equal(spawned.length, 1, 'not made twice');
  s.combatants.sm1.status.removed = true;
  m.mirrorTokens(s, new Set(['sm1']));
  assert.deepEqual(removed, ['sm1']);
});
