/**
 * 0.8.354 (tracker aYXnKVD8D6N5YMn73czW — "Opportunity attacks incorrect"): the by-hand table's advisory
 * opportunity-attack check (packages/client/src/composables/useCombatAutomation.ts `detectOpportunityAttacks`).
 *
 * What it judged sides by was the token's OWNER: two players' characters have different owners and so were each
 * other's "enemies" (a hero stepping away from another player's hero was warned of an opportunity attack), and at a
 * table whose DM owns every character — a user's — a hero and a monster the DM also placed could share an owner and
 * be "allies". Sides are the board's now. A creature that cannot take the action draws no warning (RC p.229–233:
 * dazed, stunned, dominated, surprised, unconscious, helpless, petrified, dying — or told so by a power: Phantasmal
 * Assault's "can't make opportunity attacks").
 *
 * Also here: the engine teardown guards for the telemetry cluster "Cannot read properties of null (reading 'clear')"
 * (MapEditorEngine.rebuildObjects → WeatherSystem.setEmitters → drawOutlines after the page had gone) — source pins,
 * the classes need a renderer.
 *
 * Run: node --import tsx --test tests/unit/r354-table-oa.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { ref } from 'vue';
import { useCombatAutomation } from '../../packages/client/src/composables/useCombatAutomation.js';
import type { MapToken } from '../../packages/client/src/engine/types.js';

const tok = (id: string, x: number, y: number, over: Partial<MapToken> = {}): MapToken => ({
  id, name: id, x, y, size: 'medium', color: 0, initials: id.slice(0, 2), statusEffects: [], elevation: 0, hidden: false,
  isPlayerControlled: false, ...over,
} as MapToken);
const hero = (id: string, x: number, y: number, ownerId: string, over: Partial<MapToken> = {}) => tok(id, x, y, { isPlayerControlled: true, characterId: `char-${id}`, ownerId, ...over });
const warned = (tokens: MapToken[], mover: MapToken, to: { x: number; y: number }) =>
  useCombatAutomation(ref(tokens)).detectOpportunityAttacks(mover, mover.x, mover.y, to.x, to.y).map(w => w.threateningTokenName);

describe('0.8.354 — who threatens an opportunity attack at the by-hand table', () => {
  it('a hero walking out of a monster\'s reach is warned', () => {
    const cleric = hero('cleric', 4, 4, 'dm');
    assert.deepEqual(warned([cleric, tok('goblin', 4, 5)], cleric, { x: 4, y: 2 }), ['goblin']);
  });

  it('a step that stays adjacent provokes nothing (the rule this check approximates)', () => {
    const cleric = hero('cleric', 4, 4, 'dm');
    assert.deepEqual(warned([cleric, tok('goblin', 4, 5)], cleric, { x: 5, y: 4 }), []);
  });

  it('another PLAYER\'s hero is not an enemy (different owners were)', () => {
    const paladin = hero('paladin', 12, 8, 'player-a');
    const wizard = hero('wizard', 13, 8, 'player-b');
    assert.deepEqual(warned([paladin, wizard], paladin, { x: 10, y: 8 }), []);
  });

  it('a monster the hero\'s owner also owns is still an enemy (a DM who owns every token)', () => {
    const cleric = hero('cleric', 4, 4, 'dm');
    const goblin = tok('goblin', 4, 5, { ownerId: 'dm' });
    assert.deepEqual(warned([cleric, goblin], cleric, { x: 4, y: 2 }), ['goblin']);
  });

  it('a monster walking away from a hero is warned of the hero; from another monster, not', () => {
    const cleric = hero('cleric', 4, 4, 'dm');
    const goblin = tok('goblin', 4, 5);
    const orc = tok('orc', 5, 5);
    assert.deepEqual(warned([cleric, goblin, orc], goblin, { x: 4, y: 8 }), ['cleric']);
  });

  it('a sheet-less ally the DM placed (alignment ally) stands with the party', () => {
    const cleric = hero('cleric', 4, 4, 'dm');
    const guard = tok('guard', 4, 5, { alignment: 'ally' });
    assert.deepEqual(warned([cleric, guard], cleric, { x: 4, y: 2 }), []);
  });

  for (const state of ['dazed', 'stunned', 'dominated', 'surprised', 'unconscious', 'helpless', 'petrified', 'dying', 'noOpportunityAttacks']) {
    it(`a ${state} creature makes no opportunity attack`, () => {
      const cleric = hero('cleric', 4, 4, 'dm');
      assert.deepEqual(warned([cleric, tok('goblin', 4, 5, { statusEffects: [state] as never })], cleric, { x: 4, y: 2 }), []);
    });
  }

  it('the state is read wherever the table keeps it: the rich condition list and a hero\'s public state too', () => {
    const cleric = hero('cleric', 4, 4, 'dm');
    const rich = tok('goblin', 4, 5, { activeConditions: [{ conditionId: 'noOpportunityAttacks', duration: { type: 'untilEndOfNextTurn' }, source: 'Phantasmal Assault' }] });
    assert.deepEqual(warned([cleric, rich], cleric, { x: 4, y: 2 }), []);
    const goblin = tok('goblin', 4, 5);
    const dazedHero = hero('fighter', 4, 6, 'p', { heroState: { wound: 'healthy', conditions: ['dazed'] } });
    assert.deepEqual(warned([goblin, dazedHero], goblin, { x: 4, y: 3 }), []);
  });

  it('a slowed or prone creature still threatens (those states do not take the action away)', () => {
    const cleric = hero('cleric', 4, 4, 'dm');
    assert.deepEqual(warned([cleric, tok('goblin', 4, 5, { statusEffects: ['slowed', 'prone'] as never })], cleric, { x: 4, y: 2 }), ['goblin']);
  });
});

describe('0.8.354 — a map engine that has been torn down draws nothing more (telemetry)', () => {
  const ENGINE = fs.readFileSync('packages/client/src/engine/MapEditorEngine.ts', 'utf8');
  const WEATHER = fs.readFileSync('packages/client/src/engine/weather/WeatherSystem.ts', 'utf8');

  it('an object rebuild that outlived its engine stops before it adds a sprite or tells the weather system', () => {
    const at = ENGINE.indexOf('async rebuildObjects(');
    const body = ENGINE.slice(at, ENGINE.indexOf('/** Find a sprite by the associated PlacedObject id. */', at));
    assert.equal((body.match(/if \(this\.destroyed \|\| gen !== this\.objectRebuildGen\) return;/g) ?? []).length, 2);
    assert.ok(body.indexOf('if (this.destroyed || gen !== this.objectRebuildGen) return;\n    this.weather.setEmitters(') > 0
      || /if \(this\.destroyed \|\| gen !== this\.objectRebuildGen\) return;\r?\n\s+this\.weather\.setEmitters\(/.test(body), 'the guard sits right before the weather calls');
  });

  it('the weather system knows it was destroyed, and its late callers return', () => {
    assert.match(WEATHER, /destroy\(\): void \{\r?\n\s+this\.destroyed = true;/);
    assert.match(WEATHER, /setEmitters\(objects: PlacedObject\[\], cellSize: number\): void \{\r?\n\s+if \(this\.destroyed\) return;/);
    assert.match(WEATHER, /private drawOutlines\(\): void \{[\s\S]{0,200}?if \(this\.destroyed\) return;\r?\n\s+this\.outlineG\.clear\(\);/);
    assert.match(WEATHER, /setAnimatedProps\([^)]*\)[^{]*\{\r?\n\s+if \(this\.destroyed\) return;/);
  });
});
