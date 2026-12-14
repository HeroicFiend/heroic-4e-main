/**
 * 0.8.363 (lane T1, item 2 — the gap lane D left): the campaign page's log shows the DM team their DM-only lines with the
 * same "DM only" badge as the table; a player's page never asks for them.
 *
 * Run: node --import tsx --test tests/unit/r363-t1-campaign-log.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { ref, computed, readonly } from 'vue';
import { mergeAudienceLog } from '../../packages/client/src/utils/logAudience.ts';

function harness() {
  const src = readFileSync(new URL('../../packages/client/src/composables/useCampaignLog.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const listeners: Record<string, ((e: unknown[]) => void) | null> = { log: null, dmLog: null };
  const modules: Record<string, unknown> = {
    vue: { ref, computed, readonly },
    '../firebaseCampaigns.js': {
      watchCampaignLog: (_c: string, _n: number, cb: (e: unknown[]) => void) => { listeners.log = cb; return () => { listeners.log = null; }; },
      watchDmLog: (_c: string, _n: number, cb: (e: unknown[]) => void) => { listeners.dmLog = cb; return () => { listeners.dmLog = null; }; },
      addLogEntry: async () => 'x',
    },
    '../stores/auth.js': { useAuthStore: () => ({ currentUser: { uid: 'dm' }, userProfile: { username: 'Dana' } }) },
    '../utils/logAudience.js': { mergeAudienceLog },
  };
  const exports: Record<string, unknown> = {};
  new Function('require', 'exports', code)((m: string) => {
    if (!(m in modules)) throw new Error(`unexpected import ${m}`);
    return modules[m];
  }, exports);
  return { useCampaignLog: exports.useCampaignLog as (cid: string) => any, listeners };
}
const at = (s: number) => ({ toMillis: () => s * 1000 });

test("the DM's campaign log merges their own lines (DM only) and the full form of a masked line (in its place)", () => {
  const h = harness();
  const log = h.useCampaignLog('c1');
  log.start(50);
  log.setDmLines(true);
  h.listeners.log!([
    { id: 'a', type: 'note', message: 'The party enters the hall.', timestamp: at(1) },
    { id: 'b', type: 'attack', message: 'Kael hits Creature A.', timestamp: at(3) },
  ]);
  h.listeners.dmLog!([
    { id: 'x', type: 'note', message: 'Hobgoblin Grunt added to the map (hidden from the players).', timestamp: at(2), replaces: null },
    { id: 'b', type: 'attack', message: 'Kael hits Kobold Skirmisher.', timestamp: at(3), replaces: 'b' },
  ]);
  assert.deepEqual(log.entries.value.map((e: any) => [e.message, e.audience ?? 'everyone']), [
    ['The party enters the hall.', 'everyone'],
    ['Hobgoblin Grunt added to the map (hidden from the players).', 'dm'],
    ['Kael hits Kobold Skirmisher.', 'pair'],
  ]);
  log.setDmLines(false);
  assert.equal(h.listeners.dmLog, null, 'the DM listener stops when the viewer no longer runs the table');
  assert.deepEqual(log.entries.value.map((e: any) => e.message), ['The party enters the hall.', 'Kael hits Creature A.']);
});

test("a player's campaign log never listens to the DM's lines", () => {
  const src = readFileSync(new URL('../../packages/client/src/components/campaign/CampaignLog.vue', import.meta.url), 'utf8');
  assert.match(src, /watch\(\(\) => props\.isDm, \(dm\) => setDmLines\(dm\), \{ immediate: true \}\);/);
  assert.match(src, /v-if="isDm && entry\.audience === 'dm'" class="log-dm-badge" data-testid="log-dm-only"/);
  const h = harness();
  const log = h.useCampaignLog('c1');
  log.start(50);
  log.setDmLines(false);
  assert.equal(h.listeners.dmLog, null);
});
