/**
 * Update 2 (B1; "a rudimentary draw tool: circles, lines, freehand, with a color wheel"): the table's
 * drawings — the model and its arithmetic (packages/client/src/utils/drawings.ts), and source pins for the engine
 * layer, the page's wiring and the rule. The rule itself is exercised in the emulator by scripts/check-vtt-rules.mjs;
 * the browser probe is scripts/qa-tmp/u2-draw.mjs.
 *
 * Run: node --import tsx --test tests/unit/u2-drawings.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import {
  arrowHead, capPath, DRAW_COLORS, DRAW_LIMITS, distToSegment, drawingDoc, drawingFromDoc, finishStroke, hitsDrawing,
  isHexColor, mayDraw, mayErase, simplifyPath, type Drawing,
} from '../../packages/client/src/utils/drawings.js';

const read = (p: string): string => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const base = (over: Partial<Drawing> = {}): Omit<Drawing, 'id'> => ({ tool: 'freehand', points: [1, 1, 2, 2, 3, 1], color: '#e05252', width: 2, by: 'u1', byName: 'Ana', mapId: 'm1', floor: 0, ...over });

describe('Update 2 — a freehand stroke keeps its shape in few points', () => {
  it('a straight run of fifty points is its two ends', () => {
    const line: number[] = [];
    for (let i = 0; i <= 50; i++) line.push(i * 0.1, 2);
    assert.deepEqual(simplifyPath(line), [0, 2, 5, 2]);
  });
  it('a corner is kept', () => {
    const elbow: number[] = [];
    for (let i = 0; i <= 20; i++) elbow.push(i * 0.1, 0);
    for (let i = 1; i <= 20; i++) elbow.push(2, i * 0.1);
    assert.deepEqual(simplifyPath(elbow), [0, 0, 2, 0, 2, 2]);
  });
  it('a wobble smaller than the tolerance is smoothed away; a larger one stays', () => {
    assert.deepEqual(simplifyPath([0, 0, 1, 0.02, 2, 0], 0.05), [0, 0, 2, 0]);
    assert.deepEqual(simplifyPath([0, 0, 1, 0.4, 2, 0], 0.05), [0, 0, 1, 0.4, 2, 0]);
  });
  it('a circle drawn by hand (200 points) comes out under a quarter of that, and still round', () => {
    const ring: number[] = [];
    for (let i = 0; i <= 200; i++) { const a = (i / 200) * Math.PI * 2; ring.push(5 + 2 * Math.cos(a), 5 + 2 * Math.sin(a)); }
    const s = simplifyPath(ring);
    assert.ok(s.length / 2 < 50, `${s.length / 2} points`);
    for (let i = 0; i < s.length; i += 2) assert.ok(Math.abs(Math.hypot(s[i] - 5, s[i + 1] - 5) - 2) < 0.02);
  });
  it('coordinates are stored to two decimals', () => assert.deepEqual(simplifyPath([0.123456, 1.987654, 3.5, 4.444]), [0.12, 1.99, 3.5, 4.44]));
  it('a scribble too long for the rule is thinned to fit, ends kept', () => {
    const long: number[] = [];
    for (let i = 0; i < 1000; i++) long.push(i, i % 7);
    const capped = capPath(long);
    assert.equal(capped.length, DRAW_LIMITS.maxNumbers);
    assert.deepEqual(capped.slice(0, 2), [0, 0]);
    assert.deepEqual(capped.slice(-2), [999, 999 % 7]);
    assert.deepEqual(capPath([1, 2, 3, 4]), [1, 2, 3, 4], 'a short one is left alone');
  });
});

describe('Update 2 — what a finished stroke is', () => {
  it('a line, an arrow, a box and a circle are their first and last points', () => {
    for (const tool of ['line', 'arrow', 'rectangle', 'circle'] as const) assert.deepEqual(finishStroke(tool, [1, 1, 1.5, 1.2, 4, 3]), [1, 1, 4, 3], tool);
  });
  it('a click with a shape tool makes nothing', () => {
    assert.equal(finishStroke('line', [2, 2]), null);
    assert.equal(finishStroke('rectangle', [2, 2, 2.01, 2.01]), null);
  });
  it('a tap with the pen is a dot', () => assert.deepEqual(finishStroke('freehand', [2, 2]), [2, 2, 2, 2]));
  it('words sit where the press was', () => assert.deepEqual(finishStroke('text', [3.333, 4.777, 9, 9]), [3.33, 4.78, 3.33, 4.78]));
  it('a pen stroke is simplified', () => {
    const path: number[] = [];
    for (let i = 0; i <= 30; i++) path.push(i * 0.1, 0);
    assert.deepEqual(finishStroke('freehand', path), [0, 0, 3, 0]);
  });
  it('no points, nothing', () => assert.equal(finishStroke('freehand', []), null));
});

describe('Update 2 — the eraser finds the ink, not the space beside it', () => {
  const d = (over: Partial<Drawing>) => ({ ...base(over), id: 'x' });
  it('a line: on it, near it, away from it', () => {
    const line = d({ tool: 'line', points: [0, 0, 10, 0] });
    assert.equal(hitsDrawing(line, 5, 0, 0.2), true);
    assert.equal(hitsDrawing(line, 5, 0.2, 0.2), true);
    assert.equal(hitsDrawing(line, 5, 1, 0.2), false);
    assert.equal(hitsDrawing(line, 12, 0, 0.2), false, 'past its end');
  });
  it('a box is its four sides: the middle of it is not ink', () => {
    const box = d({ tool: 'rectangle', points: [0, 0, 10, 6] });
    assert.equal(hitsDrawing(box, 5, 0, 0.2), true);
    assert.equal(hitsDrawing(box, 10, 3, 0.2), true);
    assert.equal(hitsDrawing(box, 5, 3, 0.2), false);
  });
  it('a circle is its rim', () => {
    const ring = d({ tool: 'circle', points: [5, 5, 8, 5] });
    assert.equal(hitsDrawing(ring, 5, 2, 0.2), true);
    assert.equal(hitsDrawing(ring, 5, 5, 0.2), false);
    assert.equal(hitsDrawing(ring, 9, 5, 0.2), false);
  });
  it('a pen stroke: any of its segments', () => {
    const pen = d({ tool: 'freehand', points: [0, 0, 2, 0, 2, 2] });
    assert.equal(hitsDrawing(pen, 2, 1, 0.2), true);
    assert.equal(hitsDrawing(pen, 0, 2, 0.2), false);
  });
  it('words: the box they fill', () => {
    const words = d({ tool: 'text', points: [1, 1, 1, 1], text: 'Trap here' });
    assert.equal(hitsDrawing(words, 2, 1.3, 0.1), true);
    assert.equal(hitsDrawing(words, 9, 1.3, 0.1), false);
  });
  it('a thicker line is easier to hit', () => {
    assert.equal(hitsDrawing(d({ tool: 'line', points: [0, 0, 10, 0], width: 1 }), 5, 0.27, 0.2), false);
    assert.equal(hitsDrawing(d({ tool: 'line', points: [0, 0, 10, 0], width: 3 }), 5, 0.27, 0.2), true);
  });
  it('the distance to a segment, and to a point when the segment has no length', () => {
    assert.equal(distToSegment(0, 3, -5, 0, 5, 0), 3);
    assert.equal(distToSegment(3, 4, 0, 0, 0, 0), 5);
  });
});

describe('Update 2 — an arrow\'s head points where the arrow goes', () => {
  it('pointing right: the two barbs are behind the tip, one above and one below', () => {
    const [x1, y1, x2, y2] = arrowHead(0, 0, 10, 0, 1);
    assert.ok(x1 < 10 && x2 < 10);
    assert.ok(Math.abs(y1 + y2) < 1e-9 && Math.abs(y1) > 0.3);
  });
});

describe('Update 2 — what is saved, and what is refused before it is sent', () => {
  it('a good mark is the model\'s own keys', () => {
    assert.deepEqual(drawingDoc(base({ color: '#E05252' })), { tool: 'freehand', points: [1, 1, 2, 2, 3, 1], color: '#e05252', width: 2, by: 'u1', byName: 'Ana', mapId: 'm1', floor: 0 });
  });
  it('words carry their text; a line never does', () => {
    assert.equal(drawingDoc(base({ tool: 'text', points: [1, 1, 1, 1], text: '  Trap here  ' }))?.text, 'Trap here');
    assert.ok(!('text' in (drawingDoc(base({ tool: 'line', points: [1, 1, 2, 2], text: 'x' })) ?? {})));
    assert.equal(drawingDoc(base({ tool: 'text', points: [1, 1, 1, 1], text: '   ' })), null, 'words with no words');
  });
  it('refused: a bad colour, a bad width, too few or too many numbers, an odd count, a number that is not one, a point off any map', () => {
    assert.equal(drawingDoc(base({ color: 'red' })), null);
    assert.equal(drawingDoc(base({ width: 9 as never })), null);
    assert.equal(drawingDoc(base({ points: [1, 1] })), null);
    assert.equal(drawingDoc(base({ points: [1, 1, 2] })), null);
    assert.equal(drawingDoc(base({ points: Array(802).fill(1) })), null);
    assert.equal(drawingDoc(base({ points: [1, Number.NaN, 2, 2] })), null);
    assert.equal(drawingDoc(base({ points: [1, 1, 99999, 2] })), null);
    assert.equal(drawingDoc(base({ by: '' })), null);
    assert.equal(drawingDoc(base({ mapId: '' })), null);
    assert.equal(drawingDoc(base({ tool: 'eraser' as never })), null);
  });
  it('long words and a long name are cut to the rule\'s size', () => {
    const doc = drawingDoc(base({ tool: 'text', points: [1, 1, 1, 1], text: 'x'.repeat(200), byName: 'n'.repeat(200) }))!;
    assert.equal((doc.text as string).length, DRAW_LIMITS.maxText);
    assert.equal((doc.byName as string).length, DRAW_LIMITS.maxName);
  });
  it('what comes back from the table is drawn only if it fits the model', () => {
    assert.equal(drawingFromDoc('a', null), null);
    assert.equal(drawingFromDoc('a', { tool: 'blob', points: [1, 1, 2, 2] }), null);
    assert.equal(drawingFromDoc('a', { tool: 'line', points: [1, 1, 'x', 2] }), null);
    const d = drawingFromDoc('a', { tool: 'line', points: [1, 1, 2, 2], color: 'nonsense', width: 7, by: 'u', mapId: 'm', floor: 1 })!;
    assert.deepEqual([d.color, d.width, d.floor], ['#e05252', 2, 1], 'a colour or width it cannot use falls back');
  });
  it('the palette is real colours, each with a name', () => {
    for (const c of DRAW_COLORS) { assert.ok(isHexColor(c.value) && c.value === c.value.toLowerCase(), c.value); assert.ok(c.name.length > 2); }
    assert.equal(new Set(DRAW_COLORS.map(c => c.value)).size, DRAW_COLORS.length);
  });
});

describe('Update 2 — who may draw and who may rub out', () => {
  it('a DM always draws; a player draws unless the table is DMs only', () => {
    assert.equal(mayDraw(true, 'dm'), true);
    assert.equal(mayDraw(false, 'dm'), false);
    assert.equal(mayDraw(false, 'everyone'), true);
    assert.equal(mayDraw(false, undefined), true, 'a table that never chose lets everyone');
  });
  it('a mark is removed by its maker or a DM', () => {
    assert.equal(mayErase({ by: 'u1' }, 'u1', false), true);
    assert.equal(mayErase({ by: 'u1' }, 'u2', false), false);
    assert.equal(mayErase({ by: 'u1' }, 'u2', true), true);
    assert.equal(mayErase({ by: 'u1' }, null, false), false);
  });
});

describe('Update 2 — drawing is wired end to end (source pins)', () => {
  const engine = read('packages/client/src/engine/MapEditorEngine.ts');
  const page = read('packages/client/src/pages/VttPage.vue');
  const rules = read('firestore.rules');
  it('the ink sits above the fog and the area templates, under the tokens', () => {
    assert.match(engine, /this\.aoeLayer,\n\s*this\.drawingLayer,\n\s*this\.fxUnderLayer,\n\s*this\.tokenLayer,/);
  });
  it('with the Draw tool in hand a press is a mark before anything else looks at it', () => {
    const down = page.slice(page.indexOf('function onPointerDown(e: PointerEvent): void {'));
    const draw = down.indexOf("if (activeTool.value === 'draw') { drawPointerDown(e); return; }");
    assert.ok(draw > 0 && draw < down.indexOf('provingForcedMoveDecision'), 'before the delve\'s and the table\'s own presses');
  });
  it('a stroke pauses the view\'s drag (a finger would pan) and gives it back', () => {
    assert.match(page, /engine\.pauseViewportDrag\(\); drawPausedPan = true;/);
    assert.match(page, /if \(drawPausedPan\) \{ drawPausedPan = false; engine\?\.resumeViewportDrag\(\); \}/);
  });
  it('the listener\'s guard names nothing declared below it (it is read as the page is set up)', () => {
    const at = page.indexOf('const drawings = useDrawings(campaignId, {');
    const block = page.slice(at, page.indexOf('});', at));
    assert.doesNotMatch(block, /isDelve\.value|tableMode\.value|isProving\.value/);
    for (const decl of ['const campaign = ref', 'const route = useRoute()', 'const vttSession = useVttSession', 'const activeMapId = ref', 'const currentUserName = computed']) {
      assert.ok(page.indexOf(decl) > 0 && page.indexOf(decl) < at, `${decl} is above it`);
    }
  });
  it('never in a delve, never on the TV view', () => {
    assert.match(page, /:draw-enabled="!isDelve && !tableMode && drawings\.available\.value"/);
    assert.match(page, /\.kind !== 'proving' && route\.query\.table !== '1'/);
  });
  it('what the client sends is exactly what the rule lets through: the same keys, every one', () => {
    const only = /hasOnly\(\['tool', 'points', 'text', 'color', 'width', 'by', 'byName', 'mapId', 'floor', 'at'\]\)/.exec(rules);
    const all = /hasAll\(\['tool', 'points', 'color', 'width', 'by', 'mapId', 'floor', 'at'\]\)/.exec(rules);
    assert.ok(only && all, 'the rule lists its keys');
    const allowed = new Set(['tool', 'points', 'text', 'color', 'width', 'by', 'byName', 'mapId', 'floor', 'at']);
    const required = ['tool', 'points', 'color', 'width', 'by', 'mapId', 'floor'];
    for (const d of [base(), base({ byName: undefined }), base({ tool: 'text', points: [1, 1, 1, 1], text: 'hi' }), base({ tool: 'circle', points: [1, 1, 2, 2] })]) {
      const doc = drawingDoc(d)!;
      for (const k of Object.keys(doc)) assert.ok(allowed.has(k), `the rule does not know "${k}"`);
      for (const k of required) assert.ok(k in doc, `the rule requires "${k}"`);
      assert.ok(!('at' in doc), 'the clock belongs to the server: the composable adds serverTimestamp()');
      assert.equal('text' in doc, d.tool === 'text', 'text only on words — the rule refuses it anywhere else');
    }
    assert.match(read('packages/client/src/composables/useDrawings.ts'), /setDoc\(doc\(col\(\), id\), \{ \.\.\.body, at: serverTimestamp\(\) \}\)/);
  });
  it('one listener per map: it is replaced when the map changes, not when the campaign document does', () => {
    // The watch's source is a plain value. As an array (a new one on every read) every write to the campaign's
    // document — a fight's lease, every few seconds — tore the listener down, emptied the marks and listened again;
    // against a refused query that churn broke the Firestore client in the tab (found by u2-start-here.mjs).
    const src = read('packages/client/src/composables/useDrawings.ts');
    assert.match(src, /watch\(\(\) => \(deps\.enabled\(\) \? deps\.mapId\(\) : null\), \(mapId\) => start\(mapId\), \{ immediate: true \}\);/);
    assert.doesNotMatch(src, /watch\(\(\) => \[deps\.mapId\(\), deps\.enabled\(\)\]/);
    assert.match(src, /\}, \(err\) => \{\s*\/\/[^\n]*\n\s*unsub = null;/, 'a listener that errored is not unsubscribed a second time');
  });
  it('the rule and the model hold the same limits', () => {
    assert.match(rules, new RegExp(`d\\.points\\.size\\(\\) >= 4 && d\\.points\\.size\\(\\) <= ${DRAW_LIMITS.maxNumbers}`));
    assert.match(rules, new RegExp(`d\\.text\\.size\\(\\) > 0 && d\\.text\\.size\\(\\) <= ${DRAW_LIMITS.maxText}`));
    assert.match(rules, new RegExp(`d\\.byName\\.size\\(\\) <= ${DRAW_LIMITS.maxName}`));
    assert.match(rules, /d\.tool in \['freehand', 'line', 'arrow', 'rectangle', 'circle', 'text'\]/);
    assert.match(rules, /allow delete: if isDMorCoDM\(\) \|\| \(isCampaignMember\(\) && resource\.data\.by == request\.auth\.uid\);/);
  });
});

// Update 2 (release): the pages and the database rules are deployed separately.
describe('Update 2 — the Draw tool is offered only where the table\'s drawings can be read', () => {
  it('available is false until the first answer and after a refusal; the toolbar asks for it', () => {
    const src = fs.readFileSync('packages/client/src/composables/useDrawings.ts', 'utf8').replace(/\r\n/g, '\n');
    assert.match(src, /const available = ref\(false\);/);
    assert.match(src, /\(snap\) => \{\n\s*available\.value = true;/);
    assert.match(src, /unsub = null;\n\s*available\.value = false;/);
    const page = fs.readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
    assert.match(page, /:draw-enabled="!isDelve && !tableMode && drawings\.available\.value"/);
  });
});
