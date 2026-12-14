/**
 * 0.8.351 (lane U-VERIFY-VTT, item 7): V-CTABLE's queued surge change for a character the DM cannot write (not linked
 * to the campaign yet) — PartyPanel.adjustSurges emits `queue-surge-adjust` when there is no live doc — was out of reach
 * from the Party panel: the whole DM actions block, the −1/+1 included, renders only with the character's live vitals,
 * which an unlinked character never has. Found headless on the emulators (scripts/qa-tmp/u-verify-vtt-1105-emu.mjs,
 * SUITE=table): the panel listed "Lia Unlinked" with no −1 button anywhere.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync('packages/client/src/components/vtt/PartyPanel.vue', 'utf8');

describe('Party panel: the surge −1/+1 for an unlinked character', () => {
  it('the full actions block still needs the live vitals', () => {
    assert.match(src, /<div v-if="expanded === m\.charId && vitals\.get\(m\.charId\)" class="pp-actions">/);
  });
  it('an expanded row without vitals gets its own −1/+1, through adjustSurges (which queues the prompt)', () => {
    const block = src.match(/<div v-if="expanded === m\.charId && !vitals\.get\(m\.charId\)"[^>]*data-testid="pp-unlinked-surges">([\s\S]*?)<\/div>\s*<\/div>/);
    assert.ok(block, 'the fallback block is in the template');
    assert.match(block![1], /@click="adjustSurges\(m\.charId, -1\)"/);
    assert.match(block![1], /@click="adjustSurges\(m\.charId, 1\)"/);
  });
  it('adjustSurges queues the change when there is no live doc (V-CTABLE\'s path the fallback reaches)', () => {
    assert.match(src, /if \(!v\) \{ emit\('queue-surge-adjust', charId, delta\); return; \}/);
  });
});
