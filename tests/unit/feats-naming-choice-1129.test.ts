/**
 * (GYJHeDpA, reopened as a request): "Feats with a subfeature as a prerequisite should also be listed in a
 * similar way. Such as how 'Harrying Step' requires 'persistent harrier'." Under 0.8.360's "Powers this changes", the
 * sidebar lists the feats whose printed prerequisite names the class choice being read; each row opens the feat. No new
 * endpoint: the feat picker's `search` already matches prerequisite text (checked against production 2026-11-29:
 * search=Persistent Harrier answers 8 rows, 3 of them printing "persistent harrier power"; Covenant of Wrath 24 rows, 9).
 *
 * Run: node --import tsx --test tests/unit/feats-naming-choice-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { choicePrereqName, prereqNamesChoice, featsNamingChoice } from '../../packages/client/src/utils/featsNamingChoice.ts';

const ANSWER = [
  { id: 'a', name: 'Harrying Step', tier: 'heroic', printPrereqs: 'Battlemind, blurred step power, persistent harrier power' },
  { id: 'b', name: "Harrier's Control", tier: 'paragon', printPrereqs: '11th level, battlemind, persistent harrier power' },
  { id: 'c', name: 'Some Feat', tier: 'heroic', printPrereqs: 'Battlemind' }, // matched the search on its benefit text only
  { id: 'a', name: 'Harrying Step', tier: 'heroic', printPrereqs: 'Battlemind, blurred step power, persistent harrier power' },
];

test('the rows whose printed prerequisite names the choice, alphabetical, once each', () => {
  const rows = featsNamingChoice('Persistent Harrier', ANSWER);
  assert.deepEqual(rows.map(r => r.name), ["Harrier's Control", 'Harrying Step']);
  assert.equal(rows[0].prereqs, '11th level, battlemind, persistent harrier power');
});

test('a whole phrase only; hybrid and parenthesised choice names read as the prerequisites print them', () => {
  assert.equal(prereqNamesChoice('Invoker, Covenant of Wrath class feature', 'Covenant of Wrath'), true);
  assert.equal(prereqNamesChoice('Invoker, Covenant of Wrathful Fury', 'Covenant of Wrath'), false);
  assert.equal(prereqNamesChoice('Warlock, Infernal Pact', 'Hybrid Infernal Pact'), true);
  assert.equal(choicePrereqName('Combat Superiority (Hybrid)'), 'Combat Superiority');
  assert.equal(prereqNamesChoice('anything', 'ab'), false, 'too short to mean anything');
  assert.equal(prereqNamesChoice(null, 'Persistent Harrier'), false);
});

test('the drawer asks the existing feat picker and shows the list under the keyed power lines, rows opening the feat', () => {
  const drawer = fs.readFileSync(new URL('../../packages/client/src/components/builder/EntryDetailDrawer.vue', import.meta.url), 'utf8');
  assert.match(drawer, /fetch\(`\$\{BASE\}\/api\/builder\/feats\?\$\{params\.toString\(\)\}`\)/);
  assert.match(drawer, /void loadPrereqFeats\(detail\.value\.id, detail\.value\.name\);/);
  assert.match(drawer, /data-testid="prereq-feats"/);
  assert.match(drawer, /@click="openRelatedPower\(f\)"/);
  assert.ok(drawer.indexOf('data-testid="prereq-feats"') > drawer.indexOf('Powers this changes'));
});
