/**
 * 0.8.348 — lane D-LEADERS: Fight On's extra Inspiring Word on the character sheet's card (the delve has counted it since
 * 0.8.331; the sheet printed only the card's Special).
 *
 * PRINTED TEXT (prod compendium, read 2026-11-03)
 *   Inspiring Word (Warlord, bd222769-cfa8-43af-966e-389742f32c76), Special: "You can use this power twice per encounter,
 *     but only once per round. At 16th level, you can use inspiring word three times per encounter."
 *   Fight On (feat, 501d4e9a-2c20-4db2-b3e4-db899a38417c): "You can use your inspiring word one additional time per
 *     encounter."
 *
 * Run: node --import tsx --test tests/unit/d-leaders-1103-fight-on.test.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { encounterUsesLine, printedEncounterUses } from '../../packages/client/src/utils/encounterUses.ts';

const SPECIAL = 'You can use this power twice per encounter, but only once per round. At 16th level, you can use inspiring word three times per encounter.';
const FIGHT_ON = { name: 'Fight On', text: 'You can use your inspiring word one additional time per encounter.' };

describe('D-LEADERS — the sheet counts Fight On on Inspiring Word', () => {
  it('the card alone: 2 per encounter (once per round) before 16th level, 3 from 16th', () => {
    assert.deepEqual(printedEncounterUses('Inspiring Word', SPECIAL, 15), { uses: 2, oncePer: 'round' });
    assert.deepEqual(printedEncounterUses('Inspiring Word', SPECIAL, 16), { uses: 3, oncePer: 'round' });
  });
  it('with Fight On: 3 at 15th, 4 at 16th — the line names the feat and keeps the once-per-round limit', () => {
    const l15 = encounterUsesLine('Inspiring Word', SPECIAL, 15, [FIGHT_ON]);
    assert.ok(l15);
    assert.equal(l15.label, 'Uses per encounter');
    assert.match(l15.text, /^3 \(2 on the card at level 15, \+1 Fight On\), only once per round\.$/);
    assert.match(encounterUsesLine('Inspiring Word', SPECIAL, 16, [FIGHT_ON])!.text, /^4 /);
    assert.match(encounterUsesLine('Inspiring Word (Hybrid)', SPECIAL, 15, [FIGHT_ON])!.text, /^3 /);
  });
  it('no line without a feat that adds uses, and none on another card', () => {
    assert.equal(encounterUsesLine('Inspiring Word', SPECIAL, 15, [{ name: 'Toughness', text: 'You gain additional hit points equal to 5 per tier.' }]), null);
    assert.equal(encounterUsesLine('Healing Word', SPECIAL.replace('inspiring word', 'healing word'), 15, [FIGHT_ON]), null);
  });
});
