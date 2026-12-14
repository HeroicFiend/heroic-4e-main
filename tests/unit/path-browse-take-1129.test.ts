/**
 * (n1WLpTbd): "there is no way to just browse the available options … every click automatically selects. If
 * you accidentally click on another option, you also lose all selected options of the previous selection." A row click
 * on the Paragon / Epic step now focuses the path (its card in the detail pane on a wide screen, its summary under the
 * row on a small one); a commit bar's Take button takes it; leaving a path whose own choices are answered asks first,
 * through the site's confirm dialog.
 *
 * Run: node --import tsx --test tests/unit/path-browse-take-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { filledPathChoices, pathCommitAction, pathSwitchConfirm } from '../../packages/client/src/utils/pathPick.ts';

test('the answered choices of the taken path\'s own tree are counted; other trees and blanks are not', () => {
  const resolved = {
    'Ability:ID_FMP_EPIC_DESTINY_9:0': 'Strength',
    'Power:ID_FMP_CLASS_FEATURE_2172:1': 'ID_FMP_POWER_1',
    'Feat:ID_FMP_CLASS_1:0': 'ID_FMP_FEAT_1',
    'Skill:ID_FMP_CLASS_FEATURE_2172:2': '',
  };
  assert.equal(filledPathChoices(resolved, ['ID_FMP_PARAGON_PATH_1', 'ID_FMP_CLASS_FEATURE_2172']), 1);
  assert.equal(filledPathChoices(resolved, ['ID_FMP_EPIC_DESTINY_9']), 1);
  assert.equal(filledPathChoices(resolved, []), 0);
  assert.equal(filledPathChoices(null, ['x']), 0);
});

test('the commit bar takes, replaces, or (on the taken path) removes', () => {
  assert.equal(pathCommitAction('A', null), 'take');
  assert.equal(pathCommitAction('B', 'A'), 'replace');
  assert.equal(pathCommitAction('A', 'A'), 'taken');
});

test('a swap that would lose answered choices asks; one that loses nothing does not', () => {
  assert.equal(pathSwitchConfirm('paragon path', 'Battlemind Champion', 'Iron Vanguard', 0), null);
  const ask = pathSwitchConfirm('paragon path', 'Battlemind Champion', 'Iron Vanguard', 2);
  assert.ok(ask);
  assert.equal(ask!.title, 'Change paragon path?');
  assert.match(ask!.message, /Taking Iron Vanguard replaces Battlemind Champion, and the 2 choices you made for Battlemind Champion will be cleared\./);
  assert.equal(ask!.confirmLabel, 'Take Iron Vanguard');
  const rm = pathSwitchConfirm('epic destiny', 'Demigod', null, 1);
  assert.equal(rm!.title, 'Remove epic destiny?');
  assert.match(rm!.message, /clears the 1 choice you made for Demigod/);
});

test('both steps: a row click focuses (never sets the path), Take commits through the confirm dialog, no native confirm()', () => {
  for (const [file, focus, take, setter] of [
    ['ParagonStep.vue', 'focusPath', 'takePath', 'setParagonPath'],
    ['EpicStep.vue', 'focusDestiny', 'takeDestiny', 'setEpicDestiny'],
  ] as const) {
    const s = fs.readFileSync(new URL(`../../packages/client/src/components/builder/steps/${file}`, import.meta.url), 'utf8');
    assert.match(s, new RegExp(`@click="${focus}\\(`), file);
    const focusBody = s.slice(s.indexOf(`function ${focus}(`), s.indexOf(`function ${focus}(`) + 500);
    assert.doesNotMatch(focusBody.split('\n}\n')[0], new RegExp(setter), `${file}: a row click must not take`);
    const takeBody = s.slice(s.indexOf(`async function ${take}(`), s.indexOf(`async function ${take}(`) + 600);
    assert.ok(takeBody.indexOf('confirmDialog(') > 0 && takeBody.indexOf('confirmDialog(') < takeBody.indexOf(`store.${setter}(`), `${file}: ask before taking`);
    assert.match(s, /useConfirmDialog\(\)/);
    assert.doesNotMatch(s, /window\.confirm\(|[^.\w]confirm\(/);
    assert.match(s, /class="path-commit-bar"/);
  }
});
