/**
 * 0.8.351 (lane T-WALLS, item 4 — owed by U-VERIFY-VTT item 7): a DM's queued surge change ('surge-adjust' prompt) for a
 * player's character that has NO live doc and is not the character this screen plays was dropped on arrival —
 * `applySurgeAdjustPrompt` patched only an existing doc, then the prompt was resolved. The player's table now seeds the
 * doc the way the DM's own path does (`useTokenEffects.adjustSurges` → `pcReadOrSeed`) and applies the change.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { landQueuedSurge, type QueuedSurgeDeps } from '../../packages/client/src/utils/queuedSurgeLanding.ts';

type Live = { surgesUsed?: number; maxSurges?: number };
function fakes(docs: Record<string, Live>, baseline: Record<string, number>) {
  const writes: Array<[string, unknown]> = [];
  const seeds: string[] = [];
  const d: QueuedSurgeDeps = {
    readLive: async (id) => docs[id] ?? null,
    writeLive: async (id, patch) => { writes.push([id, patch]); docs[id] = { ...docs[id], ...patch }; },
    // The seeding the page does: a doc from the stamped surges (none → nothing seeded), then the same adjustment.
    seedAndAdjust: async (id, delta) => {
      const max = baseline[id];
      if (!max) return 'no-baseline';
      seeds.push(id);
      docs[id] = { surgesUsed: 0, maxSurges: max };
      const used = Math.max(0, Math.min(max, 0 - delta));
      if (used === 0) return 'unchanged';
      docs[id].surgesUsed = used;
      return 'applied';
    },
  };
  return { d, writes, seeds, docs };
}

describe('landQueuedSurge', () => {
  it('a character with a live doc: patched as before (V-CTABLE)', async () => {
    const f = fakes({ cLia: { surgesUsed: 1, maxSurges: 8 } }, {});
    assert.equal(await landQueuedSurge('cLia', -1, f.d), 'applied');
    assert.deepEqual(f.writes, [['cLia', { surgesUsed: 2, maxSurges: 8 }]]);
    assert.deepEqual(f.seeds, []);
  });
  it('a character with NO live doc: seeded and the −1 applied (was dropped)', async () => {
    const f = fakes({}, { cLia: 8 });
    assert.equal(await landQueuedSurge('cLia', -1, f.d), 'seeded');
    assert.deepEqual(f.seeds, ['cLia']);
    assert.deepEqual(f.docs.cLia, { surgesUsed: 1, maxSurges: 8 });
  });
  it('a +1 on a fresh character is seeded but cannot move (all surges left)', async () => {
    const f = fakes({}, { cLia: 8 });
    assert.equal(await landQueuedSurge('cLia', 1, f.d), 'seeded-unchanged');
  });
  it('no live doc and no stamped surges: nothing invented, the caller is told', async () => {
    const f = fakes({}, {});
    assert.equal(await landQueuedSurge('cLia', -1, f.d), 'no-baseline');
    assert.deepEqual(f.docs, {});
  });
  it('a malformed prompt is ignored', async () => {
    const f = fakes({}, { cLia: 8 });
    assert.equal(await landQueuedSurge(null, -1, f.d), 'ignored');
    assert.equal(await landQueuedSurge('cLia', 0, f.d), 'ignored');
  });
});

describe('VttPage: the player\'s side of the queued surge change', () => {
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  const fn = (name: string): string => {
    const i = vtt.indexOf(`function ${name}(`);
    assert.ok(i > 0, `${name} is in VttPage`);
    return vtt.slice(i, vtt.indexOf('\n}\n', i) + 2);
  };
  // 0.8.353 (V-PERM-C, item 4): the landing is CLAIMED — the selected character's change after a claim transaction, any
  // other's in the same transaction as its live-doc write (utils/queuedSurgeClaim.ts) — and the prompt is no longer
  // resolved in a `.finally` (a change that could not land was deleted, i.e. lost).
  it('the selected character still goes through its own resources (after a claim); any other through claimQueuedSurge', () => {
    const body = fn('applySurgeAdjustPrompt');
    assert.match(body, /if \(charId === selectedCharId\.value && liveLoaded\) \{\s*\/\/[^\n]*\n\s*if \(!await claimVttPrompt\(campaignId, p\.id\)\) return;/);
    assert.match(body, /await claimQueuedSurge\(charId, delta, \{[\s\S]*?claimWithPatch: \(patchOf\) => claimVttPromptWithLivePatch\(campaignId, p\.id, charId,[\s\S]*?seedLive: \(\) => seedLiveForQueuedSurge\(charId\),/);
    assert.match(body, /out === 'held-no-baseline'\) toast\.warn\(/);
  });
  it('the seed is the DM path\'s own (tokenEffects.ensureLive → pcReadOrSeed), from the token on this map or a stand-in with the sheet\'s hit points, and only with stamped surges', () => {
    const body = fn('seedLiveForQueuedSurge');
    assert.match(body, /await warmPcDefenses\(charId\);/);
    assert.match(body, /if \(!base\?\.surgesPerDay\) return false;/);
    assert.match(body, /store\.tokens\.find\(t => t\.characterId === charId\)/);
    assert.match(body, /return tokenEffects\.ensureLive\(tok\);/);
  });
  it('the queued prompts land on arrival; the landing deletes the prompt itself, only once it has landed', () => {
    assert.match(vtt, /x\.kind === 'surge-adjust' && !autoApprovedPrompts\.has\(x\.id\)[\s\S]{0,300}void applySurgeAdjustPrompt\(p\);/);
    assert.doesNotMatch(vtt, /applySurgeAdjustPrompt\(p\)\.finally\(/);
  });
  it('useTokenEffects.adjustSurges seeds a missing doc (pcReadOrSeed) with the sheet\'s surges (getPcBaseline)', () => {
    const fx = readFileSync('packages/client/src/composables/useTokenEffects.ts', 'utf8');
    assert.match(fx, /async function adjustSurges\(token: MapToken, delta: number\): Promise<boolean> \{[\s\S]*?const v = await pcReadOrSeed\(token\);/);
    assert.match(fx, /maxSurges: base\?\.surgesPerDay \?\? 0,/);
  });
});
