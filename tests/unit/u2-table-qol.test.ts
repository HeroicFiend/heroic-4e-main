/**
 * Update 2 (A7, A8): the table's frame while it loads, the camera that goes to your hero on its turn, and the last
 * result's line (packages/client/src/utils/tableQol.ts; source pins for the page).
 *
 * Run: node --import tsx --test tests/unit/u2-table-qol.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { lastResultLine, needsCentering, readFollowTurn } from '../../packages/client/src/utils/tableQol.js';

const CANVAS = { width: 1000, height: 500 };

describe('Update 2 — the camera goes to your hero only when it is not already in view', () => {
  it('a hero in the middle is left alone', () => assert.equal(needsCentering({ x: 500, y: 250 }, CANVAS), false));
  it('a hero off the canvas is brought in', () => {
    assert.equal(needsCentering({ x: -40, y: 250 }, CANVAS), true);
    assert.equal(needsCentering({ x: 500, y: 900 }, CANVAS), true);
  });
  it('a hero at the rim (the outer 14%) is brought in; just inside it is not', () => {
    assert.equal(needsCentering({ x: 139, y: 250 }, CANVAS), true);
    assert.equal(needsCentering({ x: 141, y: 250 }, CANVAS), false);
    assert.equal(needsCentering({ x: 500, y: 431 }, CANVAS), true);
  });
  it('no position, or a canvas with no size yet: nothing to do', () => {
    assert.equal(needsCentering(null, CANVAS), false);
    assert.equal(needsCentering({ x: 5, y: 5 }, { width: 0, height: 0 }), false);
  });
  it('the setting is on unless it was switched off', () => {
    assert.equal(readFollowTurn(null), true); assert.equal(readFollowTurn('1'), true); assert.equal(readFollowTurn('0'), false);
  });
});

describe('Update 2 — the last result in one line', () => {
  const roll = (crit = false) => ({ isCritical: crit });
  it('a hit with its damage, a crit, a miss', () => {
    assert.equal(lastResultLine({ powerName: 'Sacred Flame', attackBonus: 7, defense: 'Reflex', targets: [
      { tokenName: 'Goblin Archer', hit: true, attackRoll: roll(), applyDamage: 9 },
      { tokenName: 'Orc', hit: true, attackRoll: roll(true), damageRoll: { total: 18 } },
      { tokenName: 'Kobold', hit: false, attackRoll: roll() },
    ] }), 'Sacred Flame (+7 vs Reflex): hit Goblin Archer for 9 · crit Orc for 18 · missed Kobold');
  });
  it('a miss that still deals damage says so', () => {
    assert.equal(lastResultLine({ powerName: 'Fireball', attackBonus: 9, defense: 'Reflex', targets: [{ tokenName: 'Ogre', hit: false, applyDamage: 7 }] }), 'Fireball (+9 vs Reflex): missed Ogre for 7');
  });
  it('a penalty to hit reads with its sign; a crowd is cut short', () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ tokenName: `Minion ${i + 1}`, hit: i % 2 === 0, applyDamage: i % 2 === 0 ? 4 : null }));
    const line = lastResultLine({ powerName: 'Burst', attackBonus: -1, defense: 'AC', targets: many });
    assert.match(line, /^Burst \(−1 vs AC\): hit Minion 1 for 4 · missed Minion 2 · hit Minion 3 for 4 · missed Minion 4 · and 3 more$/);
  });
  it('nothing rolled, nothing said', () => {
    assert.equal(lastResultLine(null), '');
    assert.equal(lastResultLine({ powerName: 'X', attackBonus: 0, defense: 'AC', targets: [] }), '');
  });
});

describe('Update 2 — the page (source pins)', () => {
  const page = fs.readFileSync('packages/client/src/pages/VttPage.vue', 'utf8').replace(/\r\n/g, '\n');
  it('the table draws its frame while it loads, not a spinner on an empty screen', () => {
    assert.match(page, /<TableSkeleton v-if="loading"/);
    assert.doesNotMatch(page, /Loading VTT\.\.\./);
  });
  it('a table that cannot open offers the way back and a retry, in words', () => {
    assert.match(page, /title="The table could not be opened" :text="error"/);
    assert.match(page, /Try again<\/UiButton>/);
  });
  it('the camera follows the seat\'s own turn — an engine seat\'s heroes, or a player\'s own row; never a DM\'s monsters', () => {
    assert.match(page, /return id && provingMyHeroes\.value\.some\(h => h\.id === id\) \? id : null;/);
    assert.match(page, /if \(isDm\.value \|\| !isMyTurn\.value\) return null;/);
    assert.match(page, /watch\(myTurnTokenId, \(id\) => \{ if \(id && followMyTurn\.value\) bringTokenIntoView\(id\); \}\);/);
  });
  it('its watcher is set up after everything it reads (the setup-order rule)', () => {
    const w = page.indexOf('watch(myTurnTokenId,');
    for (const decl of ['const isMyTurn = computed', 'const provingMyHeroes = computed', 'const initiative = useInitiative', 'let dragTokenId']) {
      const at = page.indexOf(decl);
      assert.ok(at > 0 && at < w, `${decl} is declared before the watcher`);
    }
  });
  it('it can be switched off from the Table menu', () => assert.match(page, /case 'follow-turn': toggleFollowMyTurn\(\); break;/));
  it('the last result stays as one line until the next roll or a close, at a by-hand table', () => {
    assert.match(page, /watch\(attackResult, \(r\) => \{ if \(r\) lastResult\.value = lastResultLine\(r\); \}\);/);
    assert.match(page, /v-if="lastResult && !attackResult && !isProving" class="last-result"/);
  });
});

// ── Update 2 (C3): a seat that runs several characters by hand ──────────────────────────────────────────────────
import { seatTurnCharacter } from '../../packages/client/src/utils/tableQol.js';

describe('Update 2 (C3) — the strip follows the turn among a seat\'s own characters', () => {
  const enc = (turnIndex: number, active = true) => ({
    active, turnIndex,
    combatants: [{ charId: 'cleric' }, { charId: null }, { charId: 'paladin' }, { charId: 'someone-elses' }, {}],
  });
  it('names the seat\'s character whose turn it is', () => {
    assert.equal(seatTurnCharacter(enc(0), ['cleric', 'paladin']), 'cleric');
    assert.equal(seatTurnCharacter(enc(2), ['cleric', 'paladin']), 'paladin');
  });
  it('a monster\'s turn, another player\'s character, a row with no character: nobody of this seat', () => {
    assert.equal(seatTurnCharacter(enc(1), ['cleric', 'paladin']), null);
    assert.equal(seatTurnCharacter(enc(3), ['cleric', 'paladin']), null);
    assert.equal(seatTurnCharacter(enc(4), ['cleric', 'paladin']), null);
  });
  it('no fight, a finished fight, a turn index off the end: null', () => {
    assert.equal(seatTurnCharacter(null, ['cleric']), null);
    assert.equal(seatTurnCharacter(enc(0, false), ['cleric']), null);
    assert.equal(seatTurnCharacter(enc(9), ['cleric']), null);
    assert.equal(seatTurnCharacter({ active: true }, ['cleric']), null);
  });
  it('the page switches the strip, and keeps the turn\'s chips and squares to the turn\'s character', () => {
    const page = fs.readFileSync('packages/client/src/pages/VttPage.vue', 'utf8').replace(/\r\n/g, '\n');
    assert.match(page, /const turnCharacterOfMine = computed\(\(\) => \(isProving\.value \? null : seatTurnCharacter\(initiative\.encounter\.value, myCharacters\.value\.map\(c => c\.id\)\)\)\);\nwatch\(turnCharacterOfMine, \(id\) => \{ if \(id && id !== selectedCharId\.value\) void selectCharacter\(id\); \}\);/);
    assert.match(page, /if \(!e\?\.active \|\| !isMyTurn\.value \|\| turnIsAnotherOfMine\.value\) return null;/);
    assert.match(page, /isMyTurn\.value && !turnIsAnotherOfMine\.value && !oneShotMoveMode\(moveMode\.value\)/);
    assert.match(page, /<button v-if="turnIsAnotherOfMine" type="button" class="turn-other" data-testid="turn-other"/);
    // Setup order: the watch reads `isProving` when it is made, so it sits after `provingActingActor`'s block.
    assert.ok(page.indexOf('const turnCharacterOfMine') > page.indexOf('const isProving'), 'declared after isProving');
  });
});

// ── 0.8.356: the table's messages start under the last of its bars ─────────────────────────────────────────────
import { toastTopUnder } from '../../packages/client/src/utils/tableQol.js';

describe('0.8.356 — the table\'s messages do not sit over a bar', () => {
  it('under the map area\'s top, wherever the bars end', () => {
    assert.equal(toastTopUnder(84), 92);        // two bars: the old fixed place
    assert.equal(toastTopUnder(132), 140);      // the drawing tools out, or a phone's third row
    assert.equal(toastTopUnder(176), 184);
  });
  it('never above the two bars every table has; never in the lower half of a short screen; a fallback before the table loads', () => {
    assert.equal(toastTopUnder(40), 92);
    assert.equal(toastTopUnder(null), 92);
    assert.equal(toastTopUnder(Number.NaN), 92);
    assert.equal(toastTopUnder(400, 554), Math.round(554 * 0.45));
  });
  it('the page re-reads it when the area changes size', () => {
    const page = fs.readFileSync('packages/client/src/pages/VttPage.vue', 'utf8').replace(/\r\n/g, '\n');
    // 0.8.365 (lane TB): and under any End my turn at the top of the map.
    assert.match(page, /root\.style\.setProperty\('--toast-top', `\$\{toastTopUnder\(toastAreaTop\(area \? area\.getBoundingClientRect\(\)\.top : null, avoid\)\)\}px`\);/);
    assert.match(page, /watched = new ResizeObserver\(syncToastTop\);/);
  });
});
