/**
 * Update 2 (W1-DRIFT; tracker mlwAXAnnjTOnllnFflg0 — "the token wasn't anywhere"): the token watchdog
 * (packages/client/src/utils/tokenWatchdog.ts). In the reported run the engine had the hero at 18,30 beside the fight; the map
 * did not show her, and a surge sometimes brought her back.
 *
 * Run: node --import tsx --test tests/unit/u2-token-watchdog.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createTokenWatchdog, type MapTokenFact } from '../../packages/client/src/utils/tokenWatchdog.js';

const HERO = { id: 'javanne', x: 18, y: 30 };
const tokens = (t: MapTokenFact | null): Map<string, MapTokenFact> => new Map(t ? [['javanne', t]] : []);

describe('Update 2 — a party token the map shows wrong', () => {
  it('a token on the engine\'s square, shown, is nothing', () => {
    const dog = createTokenWatchdog();
    for (const now of [0, 7000, 14000]) assert.deepEqual(dog.audit(now, [HERO], tokens({ x: 18, y: 30, hidden: false }), false), { repair: [], report: [] });
  });

  it('the report: a hidden hero token is put right and reported once the grace has passed — not before', () => {
    const dog = createTokenWatchdog({ graceMs: 6000 });
    const hidden = tokens({ x: 18, y: 30, hidden: true });
    assert.deepEqual(dog.audit(0, [HERO], hidden, false), { repair: [], report: [] }, 'first seen: the clock starts');
    assert.deepEqual(dog.audit(4000, [HERO], hidden, false), { repair: [], report: [] }, 'a write may still be on its way');
    const late = dog.audit(6500, [HERO], hidden, false);
    assert.equal(late.repair.length, 1);
    assert.deepEqual({ kind: late.repair[0].kind, engine: late.repair[0].engine, token: late.repair[0].token }, { kind: 'hidden', engine: { x: 18, y: 30 }, token: { x: 18, y: 30 } });
    assert.equal(late.report.length, 1);
    assert.ok(late.report[0].forMs >= 6000);
  });

  it('a token left on an old square (the corridor) is an off-square drift with both positions', () => {
    const dog = createTokenWatchdog({ graceMs: 6000 });
    const corridor = tokens({ x: 39, y: 31, hidden: false });
    dog.audit(0, [HERO], corridor, false);
    const r = dog.audit(6000, [HERO], corridor, false);
    assert.deepEqual(r.report.map(d => [d.kind, d.engine, d.token]), [['offSquare', { x: 18, y: 30 }, { x: 39, y: 31 }]]);
  });

  it('no token at all is reported (there is nothing to repair it from here but the report still goes)', () => {
    const dog = createTokenWatchdog({ graceMs: 6000 });
    dog.audit(0, [HERO], tokens(null), false);
    const r = dog.audit(6000, [HERO], tokens(null), false);
    assert.equal(r.report[0].kind, 'missing');
    assert.equal(r.report[0].token, null);
  });

  it('a hero being walked is never a drift: each new engine square starts the clock again', () => {
    const dog = createTokenWatchdog({ graceMs: 6000 });
    const trail = tokens({ x: 10, y: 30, hidden: false });
    let any = 0;
    for (let step = 0; step < 10; step++) any += dog.audit(step * 2000, [{ id: 'javanne', x: 11 + step, y: 30 }], trail, false).repair.length;
    assert.equal(any, 0);
  });

  it('while a token is being dragged or a move is animating, nothing is judged and the clocks do not run', () => {
    const dog = createTokenWatchdog({ graceMs: 6000 });
    const hidden = tokens({ x: 18, y: 30, hidden: true });
    dog.audit(0, [HERO], hidden, false);
    assert.deepEqual(dog.audit(7000, [HERO], hidden, true), { repair: [], report: [] });
    assert.deepEqual(dog.audit(8000, [HERO], hidden, false), { repair: [], report: [] }, 'the clock started again after the drag');
    assert.equal(dog.audit(14000, [HERO], hidden, false).repair.length, 1);
  });

  it('it is repaired every time it is found, reported once per creature and kind, and three times per tab at most', () => {
    const dog = createTokenWatchdog({ graceMs: 1000, maxReports: 3 });
    const hidden = tokens({ x: 18, y: 30, hidden: true });
    dog.audit(0, [HERO], hidden, false);
    const first = dog.audit(1000, [HERO], hidden, false);
    const again = dog.audit(2000, [HERO], hidden, false);
    assert.equal(first.report.length, 1);
    assert.equal(again.repair.length, 1, 'still wrong: put right again');
    assert.equal(again.report.length, 0, 'but said once');
    // Four more creatures drift: only two more reports fit under the cap.
    const party = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, x: i, y: 0 }));
    const none = new Map<string, MapTokenFact>();
    dog.audit(3000, party, none, false);
    const many = dog.audit(4000, party, none, false);
    assert.equal(many.repair.length, 4);
    assert.equal(many.report.length, 2);
    assert.equal(dog.stats().reports, 3);
  });

  it('a drift that heals by itself is forgotten', () => {
    const dog = createTokenWatchdog({ graceMs: 6000 });
    dog.audit(0, [HERO], tokens({ x: 18, y: 30, hidden: true }), false);
    dog.audit(3000, [HERO], tokens({ x: 18, y: 30, hidden: false }), false);
    assert.deepEqual(dog.audit(7000, [HERO], tokens({ x: 18, y: 30, hidden: true }), false), { repair: [], report: [] }, 'a new drift, a new clock');
  });
});
