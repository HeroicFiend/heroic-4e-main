/**
 * 0.8.369 (QkxNlS1V, "Overlapping Tokens Should Respect Altitude"): the token layer's draw order, every rule in one place
 * (packages/client/src/engine/tokenDrawOrder.ts). Back to front:
 *   1. lower before higher (ground + altitude, as reach and distance measure it);
 *   2. at one height, larger before smaller;
 *   3. at one height and size, the fallen (not a hero, at 0 hit points) before the living;
 *   4. otherwise the list's order.
 * The browser side (the layer re-stacked when a height changes) is scripts/qa-tmp/r369/token-altitude-order-probe.mjs.
 *
 * Run: node --import tsx --test tests/unit/token-draw-order-1214.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { compareTokenDraw, drawHeight, isFallen, tokenDrawOrder, type DrawOrderToken } from '../../packages/client/src/engine/tokenDrawOrder.js';

const t = (id: string, extra: Partial<DrawOrderToken> = {}): DrawOrderToken => ({ id, size: 'medium', ...extra });
const ids = (list: DrawOrderToken[]) => tokenDrawOrder(list).map(x => x.id);

describe('token draw order (QkxNlS1V)', () => {
  it('rule 1: a token higher up is drawn over a lower one, whatever the list order', () => {
    assert.deepEqual(ids([t('flier', { altitude: 2 }), t('ground')]), ['ground', 'flier']);
    assert.deepEqual(ids([t('ground'), t('flier', { altitude: 2 })]), ['ground', 'flier']);
    assert.deepEqual(ids([t('high', { altitude: 3 }), t('low', { altitude: 1 }), t('mid', { altitude: 2 })]), ['low', 'mid', 'high']);
  });

  it('rule 1: height counts the ground under a token as well as its altitude; a burrower is drawn under the ground', () => {
    assert.equal(drawHeight(t('a', { elevation: 1, altitude: 2 })), 3);
    assert.equal(drawHeight(t('b', { elevation: -1 })), -1);
    assert.deepEqual(ids([t('on-ledge', { elevation: 2 }), t('flier', { altitude: 1 })]), ['flier', 'on-ledge']);
    assert.deepEqual(ids([t('ground'), t('burrower', { elevation: -1 })]), ['burrower', 'ground']);
  });

  it('rule 1: height beats size — a Large flier covers a Medium creature on the ground', () => {
    assert.deepEqual(ids([t('dragon', { size: 'large', altitude: 1 }), t('hero')]), ['hero', 'dragon']);
  });

  it('rule 2: at one height the smaller is drawn over the larger (a rider on a mount, a creature in a big one\'s space)', () => {
    assert.deepEqual(ids([t('rider'), t('horse', { size: 'large' })]), ['horse', 'rider']);
    assert.deepEqual(ids([t('m'), t('g', { size: 'gargantuan' }), t('h', { size: 'huge' }), t('l', { size: 'large' })]), ['g', 'h', 'l', 'm']);
    // Tiny, Small and Medium are all one square: no reordering between them.
    assert.deepEqual(ids([t('medium'), t('tiny', { size: 'tiny' })]), ['medium', 'tiny']);
    assert.deepEqual(ids([t('tiny', { size: 'tiny' }), t('medium')]), ['tiny', 'medium']);
  });

  it('rule 3: at one height and size the fallen is drawn under the living; a hero at 0 is not fallen', () => {
    assert.deepEqual(ids([t('orc'), t('corpse', { maxHp: 30, currentHp: 0 })]), ['corpse', 'orc']);
    assert.equal(isFallen(t('hero', { isPlayerControlled: true, maxHp: 30, currentHp: 0 })), false);
    assert.equal(isFallen(t('no-hp')), false);
    assert.equal(isFallen(t('alive', { maxHp: 30, currentHp: 1 })), false);
    assert.deepEqual(ids([t('orc'), t('dying-hero', { isPlayerControlled: true, maxHp: 30, currentHp: 0 })]), ['orc', 'dying-hero']);
  });

  it('rule 3 comes after rules 1 and 2: a dead flier still covers the ground, a dead Medium still covers a Large', () => {
    assert.deepEqual(ids([t('dead-bat', { altitude: 1, maxHp: 5, currentHp: 0 }), t('orc')]), ['orc', 'dead-bat']);
    assert.deepEqual(ids([t('dead-gob', { maxHp: 5, currentHp: 0 }), t('ogre', { size: 'large' })]), ['ogre', 'dead-gob']);
  });

  it('rule 4: otherwise the list order stands (later on top), so tokens that tie never move', () => {
    const list = [t('a'), t('b', { altitude: 0 }), t('c', { elevation: 0 }), t('d')];
    assert.deepEqual(ids(list), ['a', 'b', 'c', 'd']);
    assert.equal(compareTokenDraw(t('x'), t('y')), 0);
  });

  it('a missing or broken height counts as the ground; a negative altitude is not below the ground', () => {
    assert.equal(drawHeight(t('nan', { altitude: Number.NaN })), 0);
    assert.equal(drawHeight(t('null', { altitude: null, elevation: null })), 0);
    assert.equal(drawHeight(t('neg', { altitude: -2 })), 0);
    assert.deepEqual(ids([t('nan', { altitude: Number.NaN }), t('ground')]), ['nan', 'ground']);
  });

  it('returns a new array and leaves the list alone', () => {
    const list = [t('flier', { altitude: 1 }), t('ground')];
    const out = tokenDrawOrder(list);
    assert.notEqual(out, list);
    assert.deepEqual(list.map(x => x.id), ['flier', 'ground']);
  });

  it('the token layer is stacked by this order on every rebuild (so a height changed in play re-stacks it)', () => {
    const src = readFileSync(new URL('../../packages/client/src/engine/MapEditorEngine.ts', import.meta.url), 'utf8');
    const rebuild = src.slice(src.indexOf('async rebuildTokens('), src.indexOf('private stackSlotById'));
    assert.match(rebuild, /for \(const token of tokenDrawOrder\(tokenList\)\)/);
    assert.match(rebuild, /this\.tokenLayer\.addChildAt\(container, index\)/);
  });
});
