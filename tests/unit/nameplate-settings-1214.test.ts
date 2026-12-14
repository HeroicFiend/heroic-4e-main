/**
 * 0.8.369 (labels after a lost context, the settings side): the table's nameplate settings (shown or not, the DM's
 * colour) reach the map engine when it starts, not only when the settings change. The session listener starts with the
 * page and the engine only after the campaign has loaded, so the one change the watcher saw usually came while there was
 * no engine yet: a seat that joined or reloaded drew the default plates whatever the DM had set.
 *
 * Run: node --import tsx --test tests/unit/nameplate-settings-1214.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';

const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');

describe('nameplate settings reach the engine (VttPage)', () => {
  it('one function reads the session and hands the style to the engine', () => {
    const fn = vtt.slice(vtt.indexOf('function applyNameplateStyle('), vtt.indexOf('function applyNameplateStyle(') + 400);
    assert.match(fn, /vttSession\.session\.value/);
    assert.match(fn, /engine\?\.setNameplateStyle\(\{ show: s\?\.nameplatesEnabled \?\? true, color: s\?\.nameplateColor \?\? null \}\)/);
  });

  it('the settings watcher uses it, and so does the engine start-up', () => {
    const watcher = vtt.slice(vtt.indexOf('() => [vttSession.session.value?.nameplatesEnabled'), vtt.indexOf('// Watch session for lighting changes'));
    assert.match(watcher, /applyNameplateStyle\(\);/);
    const init = vtt.slice(vtt.indexOf('async function initEngine('), vtt.indexOf('// ── Map Loading'));
    const call = init.indexOf('applyNameplateStyle();');
    assert.ok(call > 0, 'initEngine applies the nameplate style');
    assert.ok(call < init.indexOf('store.setMode(\'play\')'), 'before the table starts drawing');
  });
});
