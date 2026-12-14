/**
 * 0.8.367 lane C, item 2 — a monster's printed powers at a fight the table runs.
 *
 * The DM's monster panel and the whole stat block rolled a power BY HAND only: at a table-run fight the dice landed in the
 * log and the engine never heard (no action spent, no encounter power expended, no riders). Now the press opens the card
 * on the Monsters panel with the engine's targets (proving/tableMonsterAttack.ts → useTableEngine `powerAsk` →
 * TableEnginePanel); the panel's switch keeps the by-hand roll, and every refusal offers it.
 *
 * Run: node --import tsx --test tests/unit/r367-c-monster-attack.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEncounter, execute } from '../../packages/shared/src/combat/engine.ts';
import { seededRng } from '../../packages/shared/src/combat/rng.ts';
import type { EncounterState } from '../../packages/shared/src/combat/types.ts';
import type { Monster, MonsterPower } from '../../packages/shared/src/monsterTypes.ts';
import { pc } from '../../packages/shared/tests/combat/harness.ts';
import { tableEncounterSetup } from '../../packages/client/src/proving/tableSetup.ts';
import type { TableTokenFull } from '../../packages/client/src/composables/useTableEngine.ts';
import { engineSpentPowers, monsterAttackRoute, type MonsterAttackAsk } from '../../packages/client/src/proving/tableMonsterAttack.ts';

function statBlock(name: string): Monster {
  return {
    id: `mm-${name}`, name, level: 1, role: 'skirmisher', groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
    abilities: { str: 8, con: 11, dex: 16, int: 6, wis: 10, cha: 6 },
    hp: 27, bloodiedValue: 13, ac: 15, fortitude: 11, reflex: 14, will: 13,
    speed: 6, speedModifiers: [], initiative: 5, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 0, senses: [], languages: [], skills: {},
    equipment: [], alignment: 'evil', xp: 100, tags: [],
    createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: [
      { id: 'p1', name: 'Spear', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], sortOrder: 0, basic: true,
        range: 'Melee 1', attackType: 'melee', attackBonus: 6, defense: 'AC', hitDamage: '1d8 damage', targets: 'One creature' },
      { id: 'p2', name: 'Gut Stab', actionType: 'standard', usage: 'encounter', keywords: ['weapon'], sortOrder: 1,
        range: 'Melee 1', attackType: 'melee', attackBonus: 6, defense: 'AC', hitDamage: '2d8 damage', targets: 'One creature' },
    ] as unknown as MonsterPower[],
    traits: [],
  } as unknown as Monster;
}

function fight(): EncounterState {
  const tokens: TableTokenFull[] = [
    { id: 'aria', name: 'Aria', x: 1, y: 1, characterId: 'char-aria', ownerId: 'u-player', isPlayerControlled: true },
    { id: 'kob', name: 'Kobold', x: 2, y: 1, monsterData: JSON.stringify(statBlock('Kobold')), currentHp: 27, maxHp: 27 },
  ];
  const res = tableEncounterSetup({
    map: { width: 12, height: 12, cellSize: 64, tiles: {}, walls: [], doors: [], terrainMarkers: [] },
    tokens,
    heroes: [pc('aria', { name: 'Aria', controller: 'player:u-player', pos: { x: 1, y: 1, elev: 0 }, characterId: 'char-aria', maxHp: 40, initiativeBonus: 20 } as never)],
    seed: 9, reactionWindowMs: 0, hostUid: 'u-dm',
  });
  return execute(createEncounter(res.setup), { type: 'StartEncounter', actorId: 'host' }, seededRng(4)).state;
}
/** The same fight with the turn on `id`. */
function turnOf(s: EncounterState, id: string): EncounterState {
  return { ...s, turnIndex: s.order.indexOf(id) };
}
const ask = (o: Partial<MonsterAttackAsk> = {}): MonsterAttackAsk => ({
  tokenId: 'kob', powerName: 'Spear', engineTable: true, hosting: true, seated: true, byHand: false, ...o,
});

test('by hand stays by hand: a by-hand fight, the DM\'s switch, a creature the fight does not seat', () => {
  const s = turnOf(fight(), 'kob');
  assert.deepEqual(monsterAttackRoute(s, ask({ engineTable: false })), { kind: 'hand' });
  assert.deepEqual(monsterAttackRoute(s, ask({ byHand: true })), { kind: 'hand' });
  assert.deepEqual(monsterAttackRoute(s, ask({ seated: false })), { kind: 'hand' });
  assert.deepEqual(monsterAttackRoute(s, ask({ hosting: false })), { kind: 'elsewhere' });
});

test('its turn: the printed power opens as the engine\'s card (by name), and its basic actions as the panel\'s', () => {
  const s = turnOf(fight(), 'kob');
  const r = monsterAttackRoute(s, ask());
  assert.equal(r.kind, 'engine');
  assert.equal(r.kind === 'engine' && r.creatureId, 'kob');
  const spear = s.combatants.kob.powers.find(p => p.def.name === 'Spear');
  assert.equal(r.kind === 'engine' && r.pick, spear?.def.id);
  assert.deepEqual(monsterAttackRoute(s, ask({ powerName: 'Grab' })), { kind: 'engine', creatureId: 'kob', pick: 'basic:Grab' });
  assert.deepEqual(monsterAttackRoute(s, ask({ powerName: 'Bull Rush' })), { kind: 'engine', creatureId: 'kob', pick: 'basic:BullRush' });
});

test('off its turn, a spent encounter power, the table plays it, a missing card: refused in words (by hand offered)', () => {
  const base = fight();
  const off = turnOf(base, 'aria');
  const r1 = monsterAttackRoute(off, ask());
  assert.equal(r1.kind, 'refused');
  assert.match(r1.kind === 'refused' ? r1.why : '', /not Kobold's turn/);

  const on = turnOf(base, 'kob');
  const spent: EncounterState = { ...on, combatants: { ...on.combatants, kob: { ...on.combatants.kob,
    powers: on.combatants.kob.powers.map(p => (p.def.name === 'Gut Stab' ? { ...p, expended: true } : p)) } } };
  const r2 = monsterAttackRoute(spent, ask({ powerName: 'Gut Stab' }));
  assert.equal(r2.kind, 'refused');
  assert.match(r2.kind === 'refused' ? r2.why : '', /cannot use Gut Stab now/);

  const brain: EncounterState = { ...on, combatants: { ...on.combatants, kob: { ...on.combatants.kob, controller: 'brain' } } };
  const r3 = monsterAttackRoute(brain, ask());
  assert.match(r3.kind === 'refused' ? r3.why : '', /The table plays Kobold/);

  const r4 = monsterAttackRoute(on, ask({ powerName: 'Tail Lash' }));
  assert.match(r4.kind === 'refused' ? r4.why : '', /not among the cards/);
  const r5 = monsterAttackRoute(on, ask({ powerName: 'Opportunity Attack' }));
  assert.match(r5.kind === 'refused' ? r5.why : '', /offered on your banner/);
});

test('wired: panel + stat block presses route through it; the Monsters panel opens the asked card; delve untouched', () => {
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /@engine-power="onMonsterEnginePower"/);
  assert.match(vtt, /:attack-emits="monsterTableRuns\(statBlockTokenId\) && !monsterPowersByHand"/);
  assert.match(vtt, /tableEngine\.powerAsk\.value = \{ creatureId: r\.creatureId, pick: r\.pick \};/);
  assert.match(vtt, /engineTable: isDm\.value && isEngineTable\.value/);
  const panel = readFileSync('packages/client/src/components/vtt/MonsterPanel.vue', 'utf8');
  assert.match(panel, /if \(fightUses\.value\) \{ emit\('engine-power', p\); return; \}/);
  assert.match(panel, /data-testid="mp-attack-way-hand"/);
  const tep = readFileSync('packages/client/src/components/vtt/TableEnginePanel.vue', 'utf8');
  assert.match(tep, /watch\(\[\(\) => e\.powerAsk\.value, \(\) => focus\.value\?\.id\], takePowerAsk, \{ flush: 'post' \}\);/);
});

// ── 0.8.367 lane C follow-up: the panel's "used" marks are the engine's in a fight the table runs ──────────────────
test('the Monsters panel\'s spent powers: the engine\'s (spent shows spent, recharged shows ready); the token\'s list otherwise', () => {
  const s = turnOf(fight(), 'kob');
  assert.deepEqual(engineSpentPowers(s, null, 'kob'), [], 'fresh: nothing spent');
  const spent = structuredClone(s);
  spent.combatants.kob.powers.find(p => p.def.name === 'Gut Stab')!.expended = true;
  assert.deepEqual(engineSpentPowers(spent, null, 'kob'), ['Gut Stab']);
  // Recharged (the engine clears `expended` on a recharge roll that succeeds): ready again.
  const recharged = structuredClone(spent);
  recharged.combatants.kob.powers.find(p => p.def.name === 'Gut Stab')!.expended = false;
  assert.deepEqual(engineSpentPowers(recharged, null, 'kob'), []);
  // Another DM tab (no host state): the view's rows.
  assert.deepEqual(engineSpentPowers(null, { combatants: [{ id: 'kob', powers: [{ name: 'Gut Stab', expended: true }, { name: 'Spear', expended: false }] }] }, 'kob'), ['Gut Stab']);
  assert.equal(engineSpentPowers(s, null, 'not-seated'), null, 'not seated: the token\'s own list rules');
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /:used-powers="monsterUsedPowers\(selectedMonsterToken\)"/);
  const panel = readFileSync('packages/client/src/components/vtt/MonsterPanel.vue', 'utf8');
  assert.match(panel, /v-if="isSpent\(p\) && p\.usage === 'recharge' && p\.rechargeValue && !fightUses"/, 'no by-hand d6 when the fight rolls the recharge');
});
