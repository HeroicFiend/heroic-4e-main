/**
 * 0.8.367 (lane C, the 0.8.366 list: a player's by-hand effect relay never reached a fight the table runs): the relay's
 * landing becomes the DM hand's own host commands (proving/tableRelayFight over proving/tableEngineEdits) — healing,
 * temporary hit points, damage and conditions each, the duration carried.
 *
 * Run: node --import tsx --test tests/unit/r367-c-relay-fight.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { fightRelayLanding, relayDamageCommand, relayFightCommands } from '../../packages/client/src/proving/tableRelayFight.js';

const c = { id: 'tok-kob', conditions: [] as never[], hp: 20, maxHp: 27, tempHp: 3 };
const ctx = { c, idOfName: (n: string) => (n === 'Kael Stormborn' ? 'tok-kael' : null), inFight: () => true };

describe('a relayed by-hand change for a creature the fight seats', () => {
  it('healing: the DM hand\'s SetHp from the fight\'s own numbers', () => {
    const out = relayFightCommands({ kind: 'heal', tokenId: c.id, characterId: null, amount: 10, source: 'Mira' }, ctx);
    assert.deepEqual(out.commands, [{ type: 'SetHp', actorId: 'host', targetId: c.id, hp: 27, tempHp: 3 }]);
  });
  it('temporary hit points: the larger stands (they do not add)', () => {
    assert.deepEqual(relayFightCommands({ kind: 'temp-hp', tokenId: c.id, amount: 5, source: 'Mira' }, ctx).commands,
      [{ type: 'SetHp', actorId: 'host', targetId: c.id, hp: 20, tempHp: 5 }]);
    assert.deepEqual(relayFightCommands({ kind: 'temp-hp', tokenId: c.id, amount: 2, source: 'Mira' }, ctx).commands,
      [{ type: 'SetHp', actorId: 'host', targetId: c.id, hp: 20, tempHp: 3 }]);
  });
  it('damage: the engine\'s own damage, typed (resistances and temporary hit points count there)', () => {
    assert.deepEqual(relayDamageCommand(c.id, 7, 'fire', 'tok-kael'), {
      type: 'ApplyEffect', actorId: 'host', targetId: c.id, label: 'by hand', sourceId: 'tok-kael',
      effect: { kind: 'damage', damage: { flat: 7, type: ['fire'], auto: true }, who: 'target' },
    });
    assert.equal(relayDamageCommand(c.id, 0, null, null), null);
  });
  it('a condition goes in with its duration (save ends; the end of the sender\'s next turn)', () => {
    const se = relayFightCommands({ kind: 'add-condition', tokenId: c.id, conditionId: 'slowed', source: 'Kael Stormborn', duration: 'saveEnds', whose: null }, ctx);
    assert.equal(se.commands.length, 1);
    assert.deepEqual((se.commands[0] as { effect: unknown }).effect, { kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' });
    const eont = relayFightCommands({ kind: 'add-condition', tokenId: c.id, conditionId: 'dazed', source: 'Kael Stormborn', duration: 'untilEndOfNextTurn', whose: 'tok-kael' }, ctx);
    assert.deepEqual((eont.commands[0] as { effect: { duration: unknown } }).effect.duration, { kind: 'untilEndOfOwnerNextTurn', ownerId: 'tok-kael' });
  });
  it('an effect relay: its conditions, its ongoing damage, a defence bonus; what the fight does not carry is said', () => {
    const out = relayFightCommands({
      kind: 'add-effect', tokenId: c.id, conditionId: 'custom:warding-light', source: 'Kael Stormborn', duration: 'untilEndOfNextTurn', whose: 'tok-kael',
      custom: { label: 'Warding Light' }, bonuses: { ac: 2 }, resist: { fire: 5 }, conditions: ['weakened'], ongoing: { amount: 5, type: 'fire' },
    } as never, ctx);
    const kinds = out.commands.map(x => (x as { effect?: { kind: string; condition?: string } }).effect).map(e => `${e?.kind}:${e?.condition ?? ''}`);
    assert.deepEqual(kinds, ['condition:weakened', 'defenseBonus:', 'ongoing:']);
    assert.deepEqual(out.notCarried, ['resist fire 5']);
  });
  it('a mark names its marker in the fight; a push is a Place', () => {
    const m = relayFightCommands({ kind: 'designate', tokenId: c.id, conditionId: 'marked', source: 'Kael Stormborn' }, ctx);
    assert.equal((m.commands[0] as { sourceId?: string }).sourceId, 'tok-kael');
    assert.deepEqual(relayFightCommands({ kind: 'move', tokenId: c.id, x: 4, y: 5, moveType: 'push', squares: 1 }, ctx).commands,
      [{ type: 'Place', actorId: 'host', targetId: c.id, pos: { x: 4, y: 5, elev: 0 } }]);
  });
  it('a hero\'s temporary hit points land in a fight (the fight holds its numbers)', () => {
    const v = fightRelayLanding({ kind: 'temp-hp', tokenId: 'h', amount: 5, label: 'Inspiring Word: x', fromName: 'Mira' } as never,
      [{ id: 'h', name: 'Kael', x: 1, y: 1, characterId: 'kael' }] as never);
    assert.equal(v.ok, true);
  });
});

describe('the page lands relays in the fight', () => {
  const src = fs.readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  it('the DM\'s relay watch runs during a fight the table runs, and the landings go through landRelayInFight', () => {
    assert.match(src, /const want = isDm\.value && !isDelve\.value && !!currentUserId\.value;/);
    assert.match(src, /if \(place === 'fight'\) \{ await landRelayInFight\(p\); return; \}/);
    assert.match(src, /if \(relayFightPlace\(tok\.id\) === 'fight'\) \{\s*void landApplyInFight/);
    assert.match(src, /if \(isEngineTable\.value && tableEngineSeats\(t\.id\)\) return TABLE_DMS;/);
  });
});

// ── 0.8.367 lane C follow-up: what the fight does not carry is said on the DM's screen ──────────────────────────────
import { relayNotCarriedLine } from '../../packages/client/src/proving/tableRelayFight.js';
describe('what a relay brings that the fight does not carry', () => {
  it('the defence numbers go in (the DM hand\'s own path); attack, damage, save, speed, resist, regeneration, riders are named', () => {
    const c = { id: 'orc', conditions: [], hp: 20, maxHp: 30, tempHp: 0 };
    const out = relayFightCommands({ kind: 'add-effect', tokenId: 'orc', conditionId: 'custom', source: 'Kael', duration: 'saveEnds', whose: null,
      custom: { label: 'Blessing' }, bonuses: { ac: 2, attack: 1, damage: 2, saves: 1, speed: 2 }, resist: { fire: 5 }, regeneration: 3, nextAttack: { label: 'x' } } as never,
    { c: c as never, idOfName: () => null, inFight: () => true });
    assert.ok(out.commands.some(x => x.type === 'ApplyEffect' && (x as any).effect.kind === 'defenseBonus' && (x as any).effect.value === 2), 'AC +2 goes in beside the rest');
    assert.deepEqual(out.notCarried, ['attack +1', 'damage +2', 'saves +1', 'speed +2', 'resist fire 5', 'regeneration 3', 'a next-attack rider']);
    const line = relayNotCarriedLine('Orc', 'Kael', 'Blessing', out.notCarried);
    assert.equal(line, 'Orc: Kael\'s Blessing — the fight does not carry attack +1, damage +2, saves +1, speed +2, resist fire 5, regeneration 3, a next-attack rider. Keep them by hand.');
    const vtt = fs.readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
    assert.match(vtt, /toast\.info\(line, undefined, 15000\);/);
  });
});
