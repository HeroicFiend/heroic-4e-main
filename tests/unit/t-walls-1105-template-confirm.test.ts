/**
 * 0.8.351 (lane T-WALLS, item 1 — owed by U-VERIFY-VTT item 12): a wall or zone card placed on EMPTY squares can be
 * confirmed. The targeting bar's button read "Roll vs 0 targets" and was disabled whenever nobody stood in the template
 * (VttPage ~15077), so Harken's Heart Druid's Wall of Thorns could not be laid across an empty corridor at an engine
 * table. When the compiled card's Effect lays a zone, a wall or a conjuration (`ViewPowerRow.laysArea`) and nobody is
 * picked, the button reads "Place" and is enabled; the Attack it sends with no target is legal in the engine
 * (packages/shared/tests/combat/t-walls-1105.test.ts).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { templateConfirm, countsTargets } from '../../packages/client/src/proving/templateConfirm.ts';
import { dmViewRow } from '../../packages/client/src/proving/tableMonsters.ts';
import { dmTemplateCommand } from '../../packages/client/src/proving/tableTemplates.ts';
import { compileMonster, monsterSetupFrom } from '../../packages/shared/src/combat/compileMonster.ts';
import { laysArea } from '../../packages/shared/src/combat/readers/laysArea-1105.ts';
import { arena, encounter, evs, pc, runner } from '../../packages/shared/tests/combat/harness.ts';
import type { Monster, MonsterPower } from '../../packages/shared/src/monsterTypes.ts';

/** Prod 5d7e32c3-6d57-4ddc-a831-a6d794ed43d0 (Harken's Heart Druid), the card as `parseCompendiumMonster` reads it. */
const WALL_OF_THORNS = {
  id: 'power-3', sortOrder: 3, name: 'Wall of Thorns', actionType: 'standard', usage: 'recharge', rechargeCondition: 'when first bloodied', keywords: ['zone'],
  attackType: 'area', range: 'Area burst wall 8 within 10', targets: 'creatures in the wall',
  attackBonus: 10, defense: 'Reflex', attackText: 'Area burst wall 8 within 10 (creatures in the wall); +10 vs. Reflex',
  hitDamage: '1d10 + 5 damage', hitEffect: 'ongoing 5 damage (save ends).',
  effect: 'The wall creates a zone up to 4 squares high that lasts until the end of the encounter. The zone is difficult terrain for creatures without forest walk. Any creature without forest walk that enters the zone or ends its turn there takes 5 damage.',
};
const FIRE_BOLT = { id: 'power-1', sortOrder: 1, name: 'Fire Bolt', actionType: 'standard', usage: 'at-will', keywords: ['fire'], attackType: 'ranged', range: 'Ranged 10', targets: 'One creature', attackBonus: 12, defense: 'Reflex', hitDamage: '2d6 + 4 fire damage' };
const FIRE_BURST = { id: 'power-2', sortOrder: 2, name: 'Fire Burst', actionType: 'standard', usage: 'encounter', keywords: ['fire'], attackType: 'area', range: 'Area burst 1 within 10', targets: 'Each creature in burst', attackBonus: 12, defense: 'Reflex', hitDamage: '2d6 + 4 fire damage' };

const DRUID = {
  id: 'druid', name: "Harken's Heart Druid", level: 7, role: 'controller', groupRole: 'standard', origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
  abilities: { str: 12, con: 14, dex: 14, int: 12, wis: 18, cha: 10 }, hp: 78, bloodiedValue: 39, ac: 21, fortitude: 18, reflex: 19, will: 20,
  speed: 6, speedModifiers: [], initiative: 5, actionPoints: 0, savingThrows: 0, resistances: [], immunities: [], vulnerabilities: [],
  perception: 9, senses: [], languages: [], skills: {}, equipment: [], alignment: 'unaligned', xp: 300, tags: [],
  createdBy: 'test', createdAt: 0, updatedAt: 0, traits: [],
  powers: [WALL_OF_THORNS, FIRE_BOLT, FIRE_BURST] as unknown as MonsterPower[],
} as unknown as Monster;

describe('the template bar\'s confirm (templateConfirm)', () => {
  it('a wall / zone attack card with nobody in it: "Place", enabled once squares are placed', () => {
    assert.deepEqual(templateConfirm({ cells: 8, selected: 0, attack: true, laysArea: true, counted: false }), { label: 'Place', disabled: false });
    assert.deepEqual(templateConfirm({ cells: 0, selected: 0, attack: true, laysArea: true, counted: false }), { label: 'Place', disabled: true });
  });
  it('with creatures picked it is still a roll', () => {
    assert.deepEqual(templateConfirm({ cells: 8, selected: 2, attack: true, laysArea: true, counted: false }), { label: 'Roll vs 2 targets', disabled: false });
  });
  it('an attack that lays nothing keeps the old rule: "Roll vs 0 targets", disabled', () => {
    assert.deepEqual(templateConfirm({ cells: 9, selected: 0, attack: true, laysArea: false, counted: false }), { label: 'Roll vs 0 targets', disabled: true });
  });
  it('a counted target line ("one creature in the wall") still needs its pick — the engine refuses the use without one', () => {
    assert.deepEqual(templateConfirm({ cells: 5, selected: 0, attack: true, laysArea: true, counted: true }), { label: 'Roll vs 0 targets', disabled: true });
    assert.equal(countsTargets({ count: 'each', filter: 'creature' }), false);
    assert.equal(countsTargets({ count: 'one', filter: 'creature' }), true);
  });
  it('a card with no attack confirms as before', () => {
    assert.deepEqual(templateConfirm({ cells: 6, selected: 0, attack: false, laysArea: true, counted: false }), { label: 'Confirm', disabled: false });
  });
});

describe('the engine card says it lays an area (ViewPowerRow.laysArea)', () => {
  const table = () => {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      { ...monsterSetupFrom(DRUID, { id: 'tok-druid', pos: { x: 2, y: 5, elev: 0 }, alerted: true, controller: 'host' }), initiativeBonus: 20 } as never,
      pc('kael', { pos: { x: 12, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 200 }),
    ] }));
    r.start();
    return r;
  };
  it('Wall of Thorns lays its zone; Fire Bolt and Fire Burst lay nothing', () => {
    const defs = compileMonster(DRUID).powers;
    assert.equal(laysArea(defs.find(p => p.name === 'Wall of Thorns')!), true);
    assert.equal(laysArea(defs.find(p => p.name === 'Fire Bolt')!), false);
    assert.equal(laysArea(defs.find(p => p.name === 'Fire Burst')!), false);
  });
  it('the DM\'s view row carries it, and the placed wall on empty squares is a legal Attack with no target', () => {
    const r = table();
    const row = dmViewRow(r.state, 'tok-druid')!.powers!.find(p => p.name === 'Wall of Thorns')!;
    assert.equal(row.laysArea, true);
    assert.equal(countsTargets(row.targets), false);
    assert.deepEqual(templateConfirm({ cells: 8, selected: 0, attack: row.kind === 'attack', laysArea: !!row.laysArea, counted: countsTargets(row.targets) }), { label: 'Place', disabled: false });
    assert.equal(dmViewRow(r.state, 'tok-druid')!.powers!.find(p => p.name === 'Fire Burst')!.laysArea, undefined);
    const cells = Array.from({ length: 8 }, (_, i) => ({ x: 6, y: 1 + i }));
    const res = dmTemplateCommand(r.state, 'tok-druid', row.id, { cells, wallCells: cells, anchor: null, selectedIds: [] });
    assert.ok('command' in res, 'refusal' in res ? res.refusal : '');
    const out = r.do(res.command);
    assert.equal(evs(out, 'ZoneCreated').length, 1);
  });
});

describe('VttPage wires the bar to it', () => {
  const src = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  it('the confirm button reads aoeConfirm, not the old inline rule', () => {
    assert.match(src, /:disabled="aoeConfirm\.disabled"\s+data-testid="aoe-confirm"\s+@click="confirmAoeAttack\(\)"\s+>\{\{ aoeConfirm\.label \}\}<\/button>/);
    assert.doesNotMatch(src, /:disabled="aoeTargeting\.state\.value\.cells\.length === 0 \|\| \(aoeTargeting\.state\.value\.selectedIds\.length === 0/);
  });
  it('the facts come from the DM\'s host row while placing a monster card, else the seat\'s own view row', () => {
    // 0.8.353 (T-WALLS2): the function also takes the placed template (the by-hand table's printed read).
    const fn = src.match(/function aoeEngineCardFacts\(powerId: string[^)]*\)[\s\S]*?\n\}/);
    assert.ok(fn);
    assert.match(fn![0], /tableDmTemplate\.value/);
    assert.match(fn![0], /dmViewRow\(s, dm\.actorId\)/);
    assert.match(fn![0], /provingViewPower\(/);
  });
});

describe('a wall conjuration is drawn on every square (conjurationWallAreas)', () => {
  it('a 6-square Wall of Webs is one tinted area with its card; a one-square conjuration is left to its token', async () => {
    const { conjurationWallAreas } = await import('../../packages/client/src/components/proving/wallConjurationAreas.ts');
    const v = {
      combatants: [{ id: 'tok-webs', name: 'Chitine Web Crafter' }],
      conjurations: [
        { id: 'cj1', label: 'Wall of Webs', cells: ['8,2', '8,3', '8,4', '8,5', '8,6', '8,7'], ownerId: 'tok-webs', attackable: true },
        { id: 'cj2', label: 'Flaming Sphere', cells: ['3,3'], ownerId: 'tok-webs' },
      ],
    };
    const areas = conjurationWallAreas(v as never);
    assert.equal(areas.length, 1);
    assert.equal(areas[0].title, 'Wall of Webs');
    assert.equal(areas[0].cells.length, 6);
    assert.equal(areas[0].detail, 'Conjuration · made by Chitine Web Crafter · can be attacked');
  });
});
