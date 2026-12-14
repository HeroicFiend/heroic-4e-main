/**
 * 0.8.367 lane C, item 1 — Charge in a fight the table runs: who is charged, where it can end, and with which attack.
 *
 * A monster the DM runs (useTableEngine `moveCreature`) charged "the first enemy the drag ends beside" with no question.
 * It now asks with the delve's own chooser (proving/chargePick.ts, which the hero's drag calls too), and while Charge is
 * armed the map lights the squares the engine would let a charge end on (`chargeEndSquares`).
 *
 * Run: node --import tsx --test tests/unit/r367-c-charge-pick.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEncounter, execute, propose } from '../../packages/shared/src/combat/engine.ts';
import { seededRng } from '../../packages/shared/src/combat/rng.ts';
import type { EncounterState } from '../../packages/shared/src/combat/types.ts';
import type { Monster, MonsterPower } from '../../packages/shared/src/monsterTypes.ts';
import { pc } from '../../packages/shared/tests/combat/harness.ts';
import { tableEncounterSetup } from '../../packages/client/src/proving/tableSetup.ts';
import type { TableTokenFull } from '../../packages/client/src/composables/useTableEngine.ts';
import { chargeTargetsBeside, offeredCharges } from '../../packages/client/src/components/proving/engineUi.ts';
import { chargeEndCandidates, chargeEndRuling, chargeEndSquares, chargeLitFoes, chargeNoneReason, chargeRefusalLine, straightSteps, chooseChargeAttack, chooseChargeTarget, unionCells } from '../../packages/client/src/proving/chargePick.ts';

function statBlock(name: string): Monster {
  return {
    id: `mm-${name}`, name, level: 1, role: 'brute', groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
    abilities: { str: 16, con: 11, dex: 12, int: 6, wis: 10, cha: 6 },
    hp: 30, bloodiedValue: 15, ac: 15, fortitude: 13, reflex: 12, will: 11,
    speed: 6, speedModifiers: [], initiative: 0, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 0, senses: [], languages: [], skills: {},
    equipment: [], alignment: 'evil', xp: 100, tags: [],
    createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: [
      { id: 'p1', name: 'Club', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], sortOrder: 0, basic: true,
        range: 'Melee 1', attackType: 'melee', attackBonus: 6, defense: 'AC', hitDamage: '1d8+3 damage', targets: 'One creature' },
    ] as unknown as MonsterPower[],
    traits: [],
  } as unknown as Monster;
}

/** Aria (1,1) and Bran (1,3) stand two squares apart; the ogre is at (6,2), its turn. (2,2) is beside both. */
function fight(): EncounterState {
  const tokens: TableTokenFull[] = [
    { id: 'aria', name: 'Aria', x: 1, y: 1, characterId: 'char-aria', ownerId: 'u-a', isPlayerControlled: true },
    { id: 'bran', name: 'Bran', x: 1, y: 3, characterId: 'char-bran', ownerId: 'u-b', isPlayerControlled: true },
    { id: 'ogre', name: 'Ogre', x: 6, y: 2, monsterData: JSON.stringify(statBlock('Ogre')), currentHp: 30, maxHp: 30 },
  ];
  const res = tableEncounterSetup({
    map: { width: 12, height: 12, cellSize: 64, tiles: {}, walls: [], doors: [], terrainMarkers: [] },
    tokens,
    heroes: [
      pc('aria', { name: 'Aria', controller: 'player:u-a', pos: { x: 1, y: 1, elev: 0 }, characterId: 'char-aria', maxHp: 40 } as never),
      pc('bran', { name: 'Bran', controller: 'player:u-b', pos: { x: 1, y: 3, elev: 0 }, characterId: 'char-bran', maxHp: 40 } as never),
    ],
    seed: 3, reactionWindowMs: 0, hostUid: 'u-dm',
  });
  const s = execute(createEncounter(res.setup), { type: 'StartEncounter', actorId: 'host' }, seededRng(2)).state;
  return { ...s, turnIndex: s.order.indexOf('ogre') };
}

test('the end squares: candidates ring the target; the engine rules each (at least 2 squares, every square closer, beside it)', async () => {
  const s = fight();
  const ogre = s.combatants.ogre;
  const aria = s.combatants.aria;
  const ring = chargeEndCandidates(aria, 1, 1);
  assert.equal(ring.length, 8, 'the eight squares around a medium creature at (1,1)');
  const lit = await chargeEndSquares((cmd) => propose(s, cmd), { id: ogre.id, sizeCells: ogre.sizeCells }, aria, 1);
  assert.ok(lit.length > 0, 'some square beside Aria is a legal charge end');
  for (const c of lit) {
    const leg = propose(s, { type: 'Charge', actorId: 'ogre', targetId: 'aria', path: [c, c] });
    assert.equal(leg.legal, true);
    assert.ok(Math.max(Math.abs(c.x - 1), Math.abs(c.y - 1)) === 1, 'beside Aria');
  }
  // A square farther from the ogre than Aria herself (west of her) cannot be reached with every square closer.
  assert.ok(!lit.some(c => c.x === 0 && c.y === 1), '(0,1) is behind Aria: not a legal end');
  assert.deepEqual(unionCells([[{ x: 1, y: 1 }], [{ x: 1, y: 1 }, { x: 2, y: 2 }]]), [{ x: 1, y: 1 }, { x: 2, y: 2 }]);
});

test('two enemies beside the end square: the DM names one (the delve\'s chooser), the command carries that one', async () => {
  const s = fight();
  const steps = [{ x: 5, y: 2 }, { x: 4, y: 2 }, { x: 3, y: 2 }, { x: 2, y: 2 }];
  const enemies = ['aria', 'bran'].map(id => { const c = s.combatants[id]; return { id, name: c.name, pos: { x: c.pos.x, y: c.pos.y }, sizeCells: c.sizeCells }; });
  const foes = chargeTargetsBeside(steps[steps.length - 1], enemies, 2);
  assert.deepEqual(foes.map(f => f.id).sort(), ['aria', 'bran']);
  const tried = foes.map(f => ({ foe: f, leg: propose(s, { type: 'Charge', actorId: 'ogre', targetId: f.id, path: steps }) }));
  const viable = offeredCharges(tried, new Set(foes.map(f => f.id)));
  assert.equal(viable.length, 2, 'both take the charge');
  const asked: string[] = [];
  const aimed = await chooseChargeTarget(viable, s.combatants.ogre.pos, async (title, _sub, options) => { asked.push(title, ...options.map(o => o.label)); return 'bran'; });
  assert.equal(aimed?.foe.id, 'bran');
  assert.equal(asked[0], 'Charge which enemy?');
  assert.ok(asked.some(l => /^Bran \(/.test(l)), 'each option names the creature and where it lies');
  assert.equal(await chooseChargeTarget(viable, s.combatants.ogre.pos, async () => 'cancel'), null, 'cancel sends nothing');
  // One option: no question.
  assert.equal((await chooseChargeTarget(viable.slice(0, 1), s.combatants.ogre.pos, async () => { throw new Error('asked'); }))?.foe.id, viable[0].foe.id);
});

test('which attack: asked when the engine offers more than one card; one non-basic card is named', async () => {
  assert.deepEqual(await chooseChargeAttack([{ powerId: 'mba', label: 'Melee basic attack' }], async () => 'x'), {});
  assert.deepEqual(await chooseChargeAttack([{ powerId: 'rhino', label: 'Rhino Strike' }], async () => 'x'), { note: 'Charging with Rhino Strike.' });
  assert.deepEqual(await chooseChargeAttack([{ powerId: 'mba', label: 'Melee basic attack' }, { powerId: 'claw', label: 'Claw' }], async () => 'claw'), { powerId: 'claw' });
  assert.equal(await chooseChargeAttack([{ powerId: 'mba', label: 'a' }, { powerId: 'b', label: 'b' }], async () => 'cancel'), null);
});

test('wired: the DM\'s creature charge and the hero\'s drag ask through the same chooser; the map lights the ends', () => {
  const te = readFileSync('packages/client/src/composables/useTableEngine.ts', 'utf8');
  assert.match(te, /const aimed = deps\.choose \? await chooseChargeTarget\(viable, c\.pos, deps\.choose\) : viable\[0\];/);
  assert.match(te, /chooseChargeAttack\(aimed\.leg\?\.preview\?\.chargeOptions \?\? \[\], deps\.choose\)/);
  assert.doesNotMatch(te, /for \(const f of foes\) \{\s*const charge: Command = \{ type: 'Charge', actorId: id, targetId: f\.id, path: steps \};/, 'no more "first enemy that takes it"');
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /choose: \(title, sub, options\) => provingConfirm\(title, sub, options\),/);
  assert.match(vtt, /const aimed = await chooseChargeTarget\(viable, me\.pos, provingConfirm\);/);
  assert.match(vtt, /\?\? \(chargeLit\.value\.length \? chargeLit\.value : null\)/);
  assert.match(vtt, /if \(dmMode !== 'walk' && dmMode !== 'charge'\) moveMode\.value = 'walk';/, 'a refused charge stays armed');
});

// ── 0.8.367 lane C follow-up: the speed the charge has NOW, and why nothing lights ───────────────────────────────────
test('a slowed creature: nothing lights, and the line is the engine\'s own refusal; the enemies are not cut to the printed speed', async () => {
  const s = fight();
  const ogre = s.combatants.ogre;
  const fresh = await chargeEndRuling((cmd) => propose(s, cmd), { id: ogre.id, sizeCells: ogre.sizeCells }, s.combatants.aria, 1);
  assert.ok(fresh.cells.length > 0, 'unslowed: squares beside Aria light');
  const slowed = structuredClone(s);
  slowed.combatants.ogre.conditions.push({ id: 'fx-slow', kind: 'slowed', sourceId: 'aria', sourceLabel: 'a slow', duration: { kind: 'saveEnds' }, appliedRound: 1, armed: true } as never);
  const r = await chargeEndRuling((cmd) => propose(slowed, cmd), { id: ogre.id, sizeCells: ogre.sizeCells }, slowed.combatants.aria, 1);
  assert.deepEqual(r.cells, [], 'slowed (speed 2): Aria is 5 squares off, no square beside her is in reach');
  const line = chargeNoneReason(r.reasons);
  assert.ok(line && r.reasons.includes(line), `the line is one of the engine's reasons: ${line}`);
  // That reason is the routing's ("step 1 … one square at a time"): the nearest square asked again on a straight walk
  // gives the engine's real one.
  const said = await chargeRefusalLine((cmd) => propose(slowed, cmd), { id: ogre.id, sizeCells: ogre.sizeCells, pos: ogre.pos }, slowed.combatants.aria, 1);
  assert.match(String(said), /a charge moves up to your speed \(2\); the path costs \d/);
  assert.equal(await chargeRefusalLine((cmd) => propose(s, cmd), { id: ogre.id, sizeCells: ogre.sizeCells, pos: ogre.pos }, s.combatants.aria, 1), null, 'unslowed: nothing to say');
  assert.deepEqual(straightSteps({ x: 6, y: 2 }, { x: 2, y: 1 }), [{ x: 5, y: 1 }, { x: 4, y: 1 }, { x: 3, y: 1 }, { x: 2, y: 1 }]);
  assert.equal(chargeNoneReason([]), null);
  assert.equal(chargeNoneReason(['a', 'b', 'b']), 'b', 'the reason given most often');
  // The foes ruled on: 3 or more squares off, nearest first, no speed cap (an enemy 12 squares off is still asked about).
  const foes = [{ id: 'near', d: 2 }, { id: 'far', d: 12 }, { id: 'mid', d: 4 }];
  assert.deepEqual(chargeLitFoes(foes, f => f.d, 8).map(f => f.id), ['mid', 'far']);
  assert.deepEqual(chargeLitFoes(foes, f => f.d, 1).map(f => f.id), ['mid']);
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.doesNotMatch(vtt, /chargeableEnemies\(\{ speed: c\.speed \}/, 'the DM-run creature is no longer cut to its printed speed');
  assert.match(vtt, /cannot charge from here: \$\{why/);
  // The question docks above the messages: the banner is a toast-avoid box while it asks.
  const pab = readFileSync('packages/client/src/components/proving/ProvingActionBanner.vue', 'utf8');
  assert.match(pab, /:data-toast-avoid="confirmBeat \|\| beat\.kind === 'decision' \? '' : undefined"/);
});
