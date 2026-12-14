/**
 * 0.8.353 (lane T-STACK — V7japyTXATsjT8aTcaEB: "I can't click to attack the bat swarm because it's flying on
 * top of downed Battlebrain"). Two creatures on one square, on the map:
 *   - the stack's order and the plain press that walks it (utils/stackedTokens `stackOrder`, `cycleStackPick`);
 *   - a primed card's press on the square (`primedStackPick`, with the delve's own `primedTapMarks` rules);
 *   - the token layer's side-by-side drawing (`stackSlots`) and the Targets panel's "Same square" line (`sameSquareOthers`);
 *   - VttPage / MapEditorEngine wiring, pinned as source (the 0.8.350 tap-vs-drag pins live in their own files and still
 *     hold: d-open2-1104, delve-drag-primed-card-20260925, delve-ended-drag-20260918);
 *   - the stat block's swarm Resist line (compendiumMonster keeps "half damage against melee and ranged attacks").
 *
 * The scene is the run's shape (a dying hero of the player's own, a swarm on his square), built here — no run data.
 *
 * Run: node --import tsx --test tests/unit/t-stack-1106.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cycleStackPick, primedStackPick, sameSquareOthers, stackLine, stackOrder, stackSlots, STACK_DOUBLE_PRESS_MS,
  type StackToken,
} from '../../packages/client/src/utils/stackedTokens.ts';
import { primedTapMarks, primedTapRefusesDowned } from '../../packages/client/src/components/proving/engineUi.ts';
import { parseCompendiumMonster } from '../../packages/client/src/utils/compendiumMonster.ts';

const ME = 'uid-me';
const brain: StackToken = { id: 'brain', name: 'Battlebrain', x: 34, y: 10, size: 'medium', isPlayerControlled: true, characterId: 'c-brain', ownerId: ME, currentHp: -3, maxHp: 30 };
const bat: StackToken = { id: 'bat', name: 'Bat Swarm', x: 34, y: 10, size: 'medium', ownerId: ME, monsterData: '{}', currentHp: 9, maxHp: 35 };
const corpse: StackToken = { id: 'gob', name: 'Goblin Thorn 1', x: 34, y: 10, size: 'small', ownerId: ME, monsterData: '{}', currentHp: 0, maxHp: 20 };
const isDown = (t: StackToken): boolean => !t.isPlayerControlled && !!t.maxHp && t.currentHp != null && t.currentHp <= 0;
const prefs = { selectedCharId: 'c-ardentia', currentUserId: ME, isDown };

test('the stack keeps the old first pick (my hero), then the living, then the fallen', () => {
  assert.deepEqual(stackOrder([corpse, bat, brain], prefs).map(t => t.id), ['brain', 'bat', 'gob']);
  // With no hero of mine on it, the living creature still beats the corpse (SB1).
  assert.deepEqual(stackOrder([corpse, bat], prefs).map(t => t.id), ['bat', 'gob']);
  assert.equal(stackLine(stackOrder([bat, brain], prefs), t => (t.id === 'brain' ? 'down' : null)), 'Battlebrain (down) · Bat Swarm');
});

test('a plain press walks the stack: hero, swarm, hero; another square starts over; a double-click stays put', () => {
  const order = stackOrder([bat, brain], prefs);
  const p1 = cycleStackPick(order, '34,10', null, 1000)!;
  assert.equal(p1.id, 'brain');
  const p2 = cycleStackPick(order, '34,10', { cellKey: '34,10', tokenId: p1.id, at: 1000 }, 2000)!;
  assert.equal(p2.id, 'bat', 'the second press takes the one underneath');
  const p3 = cycleStackPick(order, '34,10', { cellKey: '34,10', tokenId: p2.id, at: 2000 }, 3000)!;
  assert.equal(p3.id, 'brain', 'and round again');
  assert.equal(cycleStackPick(order, '34,10', { cellKey: '12,4', tokenId: 'bat', at: 2000 }, 3000)!.id, 'brain', 'a press elsewhere resets');
  assert.equal(cycleStackPick(order, '34,10', { cellKey: '34,10', tokenId: 'brain', at: 1000 }, 1000 + STACK_DOUBLE_PRESS_MS - 50)!.id, 'brain',
    'the second press of a double-click is not a step');
  assert.equal(cycleStackPick([bat], '34,10', { cellKey: '34,10', tokenId: 'bat', at: 0 }, 5000)!.id, 'bat', 'one token is no stack');
});

/** The delve's own tap rules, for a card with this Target filter and kind (the acting hero is Ardentia). */
function primed(filter: string, kind: 'attack' | 'utility' = 'attack') {
  const power = { kind, targets: { filter } } as never;
  return {
    takes: (t: StackToken) => primedTapMarks({ power, actorId: 'ardentia', token: t as never }),
    refusesDowned: (t: StackToken) => primedTapRefusesDowned({ kind } as never, t.currentHp),
    isEnemy: (t: StackToken) => !t.isPlayerControlled && !t.characterId,
    isAttack: kind === 'attack',
  };
}

test('the ticket: an attack primed on the swarm-over-my-dying-hero square is for the swarm', () => {
  const order = stackOrder([bat, brain], prefs);
  // "One creature" (most PC attacks): the dying hero is admitted by the filter but down under an attack — the swarm.
  assert.deepEqual(primedStackPick(order, primed('creature')), { kind: 'one', token: bat });
  // "One enemy".
  assert.deepEqual(primedStackPick(order, primed('enemy')), { kind: 'one', token: bat });
});

test('a heal primed on the same square is for the dying hero (a leader\'s word picks up the fallen)', () => {
  const order = stackOrder([bat, brain], prefs);
  assert.deepEqual(primedStackPick(order, primed('ally', 'utility')), { kind: 'one', token: brain });
  // A "one creature" utility admits both: the seat is asked which.
  const both = primedStackPick(order, primed('creature', 'utility'));
  assert.equal(both?.kind, 'pick');
  assert.deepEqual(both?.kind === 'pick' ? both.candidates.map(t => t.id) : [], ['brain', 'bat']);
});

test('two enemies on one square under an attack: the picker names both; nobody the card takes: no answer', () => {
  const rat: StackToken = { ...bat, id: 'rat', name: 'Rat Swarm 2' };
  const order = stackOrder([bat, rat], prefs);
  const ans = primedStackPick(order, primed('enemy'));
  assert.equal(ans?.kind, 'pick');
  assert.equal(primedStackPick(stackOrder([corpse, brain], prefs), primed('enemy')), null, 'a corpse and my hero: the old answer stands');
});

test('the token layer draws a same-space stack side by side; a hidden token never shrinks the one it hides under', () => {
  const slots = stackSlots([brain, bat, { ...bat, id: 'elsewhere', x: 2, y: 2 }], () => true, 50);
  assert.deepEqual(slots.get('brain'), { index: 0, count: 2, scale: 0.7, dx: 0, dy: 0 });
  const second = slots.get('bat')!;
  assert.equal(second.scale, 0.7);
  assert.ok(Math.abs(second.dx - 15) < 1e-9 && Math.abs(second.dy - 15) < 1e-9);
  assert.equal(slots.has('elsewhere'), false);
  assert.equal(stackSlots([brain, bat], t => t.id !== 'bat', 50).size, 0, 'only what the viewer is shown counts');
  // Small and Medium both fill one square: a pair. A Medium token on a Large one's corner is not a same-space pair.
  assert.equal(stackSlots([bat, corpse], () => true, 50).size, 2);
  assert.equal(stackSlots([bat, { ...brain, size: 'large' }], () => true, 50).size, 0);
});

test('the Targets panel lists every other creature on the target\'s square (and only those shown)', () => {
  const all = [
    { id: 'bat', name: 'Bat Swarm', pos: { x: 34, y: 10 }, sizeCells: 1, kind: 'monster', wound: 'bloodied' },
    { id: 'brain', name: 'Battlebrain', pos: { x: 34, y: 10 }, sizeCells: 1, kind: 'pc', wound: 'down' },
    { id: 'fiend', name: 'Id Fiend', pos: { x: 33, y: 9 }, sizeCells: 2, kind: 'monster', wound: 'healthy' },
    { id: 'gob', name: 'Goblin Thorn 1', pos: { x: 34, y: 10 }, sizeCells: 1, kind: 'monster', wound: 'dead' },
    { id: 'trap', name: 'Flame Jet', pos: { x: 34, y: 10 }, sizeCells: 1, kind: 'object', wound: 'healthy' },
    { id: 'far', name: 'Ardentia', pos: { x: 36, y: 10 }, sizeCells: 1, kind: 'pc', wound: 'healthy' },
  ];
  assert.deepEqual(sameSquareOthers(all[0], all, () => true).map(o => o.id), ['brain', 'fiend'], 'a Large creature over the square counts');
  assert.deepEqual(sameSquareOthers(all[0], all, o => o.id !== 'fiend').map(o => o.id), ['brain']);
});

// ── Wiring (source pins) ─────────────────────────────────────────────────────────────────────────────────────────────

const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const eng = readFileSync(new URL('../../packages/client/src/engine/MapEditorEngine.ts', import.meta.url), 'utf8');
const panel = readFileSync(new URL('../../packages/client/src/components/proving/EngineTargetPanel.vue', import.meta.url), 'utf8');

test('the press takes the stack: order, cycle, then the primed card (delve AND table — the cycle is not delve-gated)', () => {
  const down = vtt.slice(vtt.indexOf('function onPointerDown('), vtt.indexOf('function onPointerUp('));
  assert.match(down, /const stack = stackOrder\(tokensHere, \{ selectedCharId: selectedCharId\.value, currentUserId: currentUserId\.value, isDown: isDownToken \}\);/);
  assert.match(down, /cycleStackPick\(stack, stackKey, stackPrev, pressAt\)/);
  assert.doesNotMatch(down.slice(down.indexOf('const stack = stackOrder'), down.indexOf('if (handleForcedMovementClick(cell)) return;')), /isProving/,
    'the cycle runs at a campaign table too');
  assert.match(down, /const token = provingResolveStackPress\(pressed, stack, e\);\n\s+if \(!token\) return;/);
  // My hero's drag survives: the stack's deferral rides the 0.8.319 pressDecides gate and skips its own tap mark.
  assert.match(down, /&& token\.ownerId === currentUserId\.value && engineClient\.view\.value\?\.phase !== 'ended' \|\| stackDefer;\n\s+provingPressTap = pressDecides && !stackDefer/);
});

test('the release answers the deferred stack press only when it was a tap (0.8.350 settleDragDrop first)', () => {
  const up = vtt.slice(vtt.indexOf('function onPointerUp('));
  const settle = up.indexOf('const settled = settleDragDrop(');
  const answer = up.indexOf('if (stackTap && token && dragStartWorld && token.x === dragStartWorld.x && token.y === dragStartWorld.y && !dragBoundStop) provingAnswerStackTap(stackTap);');
  assert.ok(settle > 0 && answer > settle, 'the drop settles before the stack tap is answered');
  assert.match(vtt, /function provingResolveStackPress\(pressed: MapToken, stack: MapToken\[\], e: PointerEvent\): MapToken \| null \{[\s\S]{0,900}?if \(keepsDrag\) \{ provingStackTap = \{ id: first\.id, answer, x: e\.offsetX, y: e\.offsetY \}; return first; \}/);
  assert.match(vtt, /<StackPickPopup\n\s+v-if="stackPicker"/);
  assert.match(vtt, /const stackRow = cell \? provingStackTipRow\(cell\) : null;/, 'the hover card names the stack');
  assert.match(vtt, /sameSquare: provingSameSquare\(c, v\.combatants\),/, 'the Targets panel lists the square');
  assert.match(panel, /<div v-if="t\.sameSquare\?\.length" class="etp-line etp-line--stack" data-testid="target-same-square">/);
});

test('the token layer applies the stack slots after every rebuild, in the pivot (fx keep the position)', () => {
  assert.match(eng, /this\.stackSlotById = stackSlots\(tokenList,/);
  assert.match(eng, /container\.scale\.set\(slot\.scale\);\n\s+container\.pivot\.set\(-slot\.dx \/ slot\.scale, -slot\.dy \/ slot\.scale\);/);
});

// ── The swarm's Resist line ─────────────────────────────────────────────────────────────────────────────────────────

test('the stat block keeps a swarm\'s "half damage against melee and ranged attacks" (value 0) and its numbered vulnerability', () => {
  const m = parseCompendiumMonster({
    id: 'bat', name: 'Probe Swarm', category: 'monster', level: 2, fields: { Name: 'Probe Swarm', Level: '2' },
    description: '<h1 class=monster>Probe Swarm<br><span class=type>Medium natural beast (swarm)</span><br><span class=level>Level 2 Skirmisher</span></h1><table class=bodytable><tr><td><b>HP</b> 35; <b>Bloodied</b> 17<tr><td><b>AC</b> 16, <b>Fortitude</b> 13, <b>Reflex</b> 16, <b>Will</b> 13<tr><td><b>Speed</b> 0, fly 10 (hover)<tr><td colspan=2><b>Resist</b> half damage against melee and ranged attacks; <b>Vulnerable</b> 10 against area and close attacks<tr><td colspan=2></table>',
  } as never)!;
  assert.deepEqual(m.resistances, [{ type: 'half damage against melee and ranged attacks', value: 0 }]);
  assert.deepEqual(m.vulnerabilities, [{ type: 'against area and close attacks', value: 10 }]);
});
