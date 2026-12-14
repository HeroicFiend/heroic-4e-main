/**
 * Lane O-CONJ-C (0.8.351; owed from O-CONJ-A: "the pane has no fallback square buttons (map taps only)"): the place pane
 * lists the lit squares as buttons behind "Pick from a list"; a pressed one is a tap on that square. And the seat's
 * opportunity-attack window says the act a card made provoke (standing up under Conquering Blow).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { followUpWindowBanner } from '../../packages/client/src/components/proving/engineUi.ts';
import { placeCommandOf, placeFallbackChoices, placePickTap, startPlacePick } from '../../packages/client/src/components/proving/placePick.ts';

const bf = { width: 16, height: 12, blocked: [], difficult: [], doors: [], walls: [] };
const view = () => ({
  battlefield: bf,
  zones: [],
  combatants: [
    { id: 'hero', name: 'Ilsa', side: 'party', pos: { x: 3, y: 5, elev: 0 }, sizeCells: 1 },
    { id: 'orc', name: 'Orc Raider', side: 'enemy', pos: { x: 7, y: 5, elev: 0 }, sizeCells: 1 },
  ],
  conjurations: [],
}) as never;

test('the fallback list: the squares beside the orc first, each named by distance, bearing and the enemy beside it', () => {
  const pick = startPlacePick(view(), { id: 'sm', name: 'Static Mote' }, 'hero', { range: 5 })!;
  const choices = placeFallbackChoices(pick, view());
  assert.equal(choices.length, 8, 'at most eight');
  assert.ok(choices.every(c => pick.squares.some(s => s.x === c.cell.x && s.y === c.cell.y)), 'every button is a lit square');
  assert.ok(choices.slice(0, 3).every(c => Math.max(Math.abs(c.cell.x - 7), Math.abs(c.cell.y - 5)) === 1), 'beside the orc first');
  assert.equal(choices[0].label, '3 squares north-east, beside Orc Raider (6,4)');
});

test('a button is a tap: Guardian Archons picked from the list sends the same command as three map taps', () => {
  let pick = startPlacePick(view(), { id: 'ga', name: 'Guardian Archons' }, 'hero', { range: 5, count: 3 })!;
  for (let i = 0; i < 3; i++) {
    const c = placeFallbackChoices(pick, view())[0];
    const t = placePickTap(pick, c.cell)!;
    assert.ok(t, 'the button\'s square is taken');
    pick = t.pick;
    if (i < 2) assert.equal(t.done, false); else assert.equal(t.done, true);
  }
  const cmd = placeCommandOf(pick, 'UsePower');
  assert.equal(cmd.options?.placements?.length, 2);
  assert.equal(new Set([cmd.origin, ...(cmd.options?.placements ?? [])].map(c => `${c!.x},${c!.y}`)).size, 3);
});

test('no placer on the board: no buttons', () => {
  const pick = startPlacePick(view(), { id: 'sm', name: 'Static Mote' }, 'hero', { range: 5 })!;
  assert.deepEqual(placeFallbackChoices({ ...pick, actorId: 'ghost' }, view()), []);
});

test('the pane and VttPage: "Pick from a list", the buttons, pick-square wired to the map tap', () => {
  const pane = readFileSync(new URL('../../packages/client/src/components/proving/ProvingPlacePanel.vue', import.meta.url), 'utf8');
  assert.match(pane, /data-testid="place-list-toggle"/);
  assert.match(pane, /'Pick from a list'/);
  assert.match(pane, /emit\('pick-square', c\.cell\)/);
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(src, /<ProvingPlacePanel [^\n]*:choices="provingPlaceChoices"[^\n]*@pick-square="provingTapPlace"[^\n]*\/>/);
  assert.match(src, /const provingPlaceChoices = computed\(\(\) => \{/);
});

test('an act a card makes provoke: the follow-up window says "stood up"; the opportunity-attack window says the card made it provoke', () => {
  const b = followUpWindowBanner({ forId: 'druid', againstId: 'orc', provokedBy: 'act', provokedAct: 'standUp', options: [{ powerId: 'fha', label: 'Fire Hawk Attack' }] }, id => (id === 'druid' ? 'Ilsa' : 'Orc'));
  assert.match(b.sub, /Orc stood up — an action that provokes/);
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(src, /d\.provokedBy === 'act' \? `It \$\{d\.provokedAct === 'standUp' \? 'stood up'/);
});
