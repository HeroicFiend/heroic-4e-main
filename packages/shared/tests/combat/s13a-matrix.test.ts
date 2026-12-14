/**
 * S13a — what the class matrix found when every one of the 46 classes played a full delve at Adventurer L5
 * (UPDATE-1-PLAN Phase 13). Each row is a family the grammar or the engine read wrong on a real seat:
 *
 *   - the rogue (Acrobatic Strike): "If you are grabbed, you escape the grab." compiled as a GRAB on the reader
 *     and the escape as a note — the seat left room 1 grabbed by nobody and every Explore step was refused.
 *     The escape is the end of the grabbed condition; a conditional head whose body did not compile is reported
 *     as its body, never compiled by its own words; the engine's end of a grab releases the grabber's hold
 *     (ENGINE_SCHEMA 12).
 *   - the vampire (Child of the Night, the Aberrant Mark feats): the trigger rows live in
 *     compile-feature-triggers.test.ts (S13a describe).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText } from '../../src/combat/effectText.js';
import { cell, encounter, has, monster, pc, runner } from './harness.js';

const one = (text: string, who: 'self' | 'target' = 'target') => parseEffectText(text, { who, keywords: [], sourceLabel: 'row' });

describe('S13a — escaping a grab is the end of the grabbed condition, never a grab', () => {
  it('"If you are grabbed, you escape the grab." (Acrobatic Strike) is a conditional end of the grab on the actor', () => {
    const r = one('If you are grabbed, you escape the grab.');
    assert.deepEqual(r.notAutomated, []);
    assert.deepEqual(r.effects, [{ kind: 'when', predicate: { kind: 'self.has', condition: 'grabbed' }, then: [{ kind: 'endEffects', which: ['grabbed'], who: 'self' }] }]);
  });
  it('"You escape the grab." and "the target escapes any grab" name their subject', () => {
    assert.deepEqual(one('You escape the grab.').effects, [{ kind: 'endEffects', which: ['grabbed'], who: 'self' }]);
    assert.deepEqual(one('The target escapes any grab.').effects, [{ kind: 'endEffects', which: ['grabbed'], who: 'target' }]);
    assert.deepEqual(one('You can immediately escape the grab.').effects, [{ kind: 'endEffects', which: ['grabbed'], who: 'self' }]);
  });
  it('a conditional head that reads with a body that does not is reported as its body, not compiled by the head\'s words', () => {
    const r = one('If you are grabbed, you may recite the grabber\'s lineage.');
    assert.deepEqual(r.effects, []);
    assert.equal(r.notAutomated.length, 1);
    assert.match(r.notAutomated[0], /recite/);
  });
  it('"You are grabbed." and "the target is grabbed" still grab', () => {
    assert.deepEqual(one('You are grabbed.').effects, [{ kind: 'grab', who: 'self' }]);
    assert.deepEqual(one('The target is grabbed.').effects, [{ kind: 'grab', who: 'target' }]);
  });
});

describe('S13a — the engine: an escape effect ends the grab AND the grabber\'s hold (ENGINE_SCHEMA 12)', () => {
  it('the grabbed creature is free and the grabber grabs nobody', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'grab' }, sourceId: 'orc' });
    assert.equal(has(r.at('hero'), 'grabbed'), true);
    assert.deepEqual(r.at('orc').status.grabbing, ['hero']);
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'endEffects', which: ['grabbed'], who: 'self' }, sourceId: 'hero' });
    assert.ok(events.some(e => e.body.type === 'ConditionEnded' && e.body.kind === 'grabbed'), JSON.stringify(events.map(e => e.body.type)));
    assert.equal(has(r.at('hero'), 'grabbed'), false);
    assert.deepEqual(r.at('orc').status.grabbing, []);
    const mv = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'walk' });
    assert.equal(mv.legality.legal, true, JSON.stringify(mv.legality));
  });
});
