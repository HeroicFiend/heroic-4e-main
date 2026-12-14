import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveRetrainNodes,
  buildDependencyGraph,
  canRetrain,
  getCascadeRemovals,
  getRetrainWarnings,
} from '../../packages/shared/src/rules/retraining.ts';

// Helper: derive nodes then build the reverse-edge graph in one shot, the way
// the store/composable wires it.
function graphFor(input: Parameters<typeof deriveRetrainNodes>[0]) {
  return buildDependencyGraph(deriveRetrainNodes(input));
}

test('feat chain: Improved Weapon Focus depends on Weapon Focus', () => {
  const nodes = deriveRetrainNodes({
    feats: [
      { id: 'wf', name: 'Weapon Focus', prereqText: 'Str 17' },
      { id: 'iwf', name: 'Improved Weapon Focus', prereqText: '21st level, Weapon Focus, Str 17' },
    ],
    skills: [],
  });
  const iwf = nodes.find(n => n.id === 'iwf')!;
  assert.deepEqual(iwf.dependsOn, ['wf']);
  const wf = nodes.find(n => n.id === 'wf')!;
  assert.deepEqual(wf.dependsOn, []);
});

test('canRetrain blocks removing a feat another feat depends on', () => {
  const graph = graphFor({
    feats: [
      { id: 'wf', name: 'Weapon Focus', prereqText: 'Str 17' },
      { id: 'iwf', name: 'Improved Weapon Focus', prereqText: 'Weapon Focus, Str 17' },
    ],
    skills: [],
  });
  const blocked = canRetrain('wf', graph);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.blockers.length, 1);
  assert.equal(blocked.blockers[0].id, 'iwf');

  // The dependent itself is free to retrain.
  assert.equal(canRetrain('iwf', graph).allowed, true);
});

test('cascade removal lists the full downstream chain', () => {
  const graph = graphFor({
    feats: [
      { id: 'wf', name: 'Weapon Focus', prereqText: null },
      { id: 'iwf', name: 'Improved Weapon Focus', prereqText: 'Weapon Focus' },
      { id: 'swf', name: 'Superior Weapon Focus', prereqText: 'Improved Weapon Focus' },
    ],
    skills: [],
  });
  const cascade = getCascadeRemovals('wf', graph);
  assert.deepEqual(new Set(cascade), new Set(['iwf', 'swf']));
});

test('skill dependency: a feat requiring "trained in Arcana" blocks retraining Arcana', () => {
  const graph = graphFor({
    feats: [
      { id: 'ai', name: 'Arcane Initiate', prereqText: 'Trained in Arcana' },
    ],
    skills: [
      { id: 'skill:Arcana', name: 'Arcana' },
      { id: 'skill:Athletics', name: 'Athletics' },
    ],
  });
  assert.equal(canRetrain('skill:Arcana', graph).allowed, false);
  // A skill nothing depends on is retrainable.
  assert.equal(canRetrain('skill:Athletics', graph).allowed, true);
});

test('free-standing feat has no blockers', () => {
  const graph = graphFor({
    feats: [
      { id: 'tough', name: 'Toughness', prereqText: null },
      { id: 'wf', name: 'Weapon Focus', prereqText: 'Str 17' },
    ],
    skills: [],
  });
  assert.equal(canRetrain('tough', graph).allowed, true);
  assert.equal(getRetrainWarnings('tough', graph).length, 0);
});

test('warnings describe the blocking dependents', () => {
  const graph = graphFor({
    feats: [
      { id: 'wf', name: 'Weapon Focus', prereqText: null },
      { id: 'iwf', name: 'Improved Weapon Focus', prereqText: 'Weapon Focus' },
    ],
    skills: [],
  });
  const warns = getRetrainWarnings('wf', graph);
  assert.equal(warns.length, 1);
  assert.equal(warns[0].severity, 'error');
  assert.match(warns[0].detail ?? '', /Improved Weapon Focus/);
});

test('short skill/feat names (< 3 chars) never spuriously match', () => {
  const nodes = deriveRetrainNodes({
    feats: [
      { id: 'a', name: 'XY', prereqText: null },
      { id: 'b', name: 'Some Feat', prereqText: 'requires xy somewhere and XY too' },
    ],
    skills: [],
  });
  assert.deepEqual(nodes.find(n => n.id === 'b')!.dependsOn, []);
});

test('substring-but-not-whole-word does not link (Focus vs Weapon Focus)', () => {
  const nodes = deriveRetrainNodes({
    feats: [
      { id: 'wf', name: 'Weapon Focus', prereqText: null },
      // A prereq that says "Focus" alone must NOT link to "Weapon Focus".
      { id: 'x', name: 'Other', prereqText: 'requires Focus training' },
    ],
    skills: [],
  });
  assert.deepEqual(nodes.find(n => n.id === 'x')!.dependsOn, []);
});
