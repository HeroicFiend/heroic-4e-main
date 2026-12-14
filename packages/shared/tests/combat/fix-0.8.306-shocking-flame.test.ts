/**
 * 0.8.306 — tracker AXv3Cy3KeI5bXs9T1HrU (filed from the campaign VTT, app 0.8.304):
 * "The Shocking Flame damage isn't being added into the damage in the VTT. Maybe add in a manual verification
 * in the VTT for the player to say they are using Flame/storm soul for genasi?"
 *
 * Printed (prod /api/builder/entry-details, ID_FMP_FEAT_643, Forgotten Realms Player's Guide; prerequisite
 * 11th level, genasi):
 *   "When manifesting firesoul or stormsoul, your melee attacks deal an extra 2 fire damage or an extra 2
 *    lightning damage, respectively. At 21st level, the extra damage increases to 4."
 *
 * The compendium already models it (`/api/interpreter/entry-bundle/ID_FMP_FEAT_643`): a `melee:damage` bucket
 * worth +Shocking Flame (2, +2 more at epic) carrying `condition="when manifesting firesoul or stormsoul"`.
 * Nothing paid it: `exportAttackRiders` drops EVERY conditional bucket as situational, so the bonus reached
 * neither the sheet's card math nor the engine's damage packet — it was only a reminder.
 *
 * The reporter's character (ticket diagnostics, `characterPayload.resolvedChoices`) picked one manifestation:
 * `Racial Trait:ID_FMP_RACIAL_TRAIT_803 → ID_FMP_RACIAL_TRAIT_520` (Elemental Manifestation → Firesoul). A
 * genasi has ONE manifestation, so that condition is not situational at all — it is settled by the build. The
 * compendium's own Firesoul rules say the same thing: its Reflex and fire-resistance lines are printed twice,
 * once with `condition="while manifesting firesoul"` and `requires="watersoul|earthsoul|stormsoul|…"`, and once
 * unconditional with `requires="!watersoul|earthsoul|…"` — the second is the single-manifestation case.
 *
 * With TWO manifestations (Dual Heritage, Extra Manifestation) the answer IS a choice made in play, and the
 * bonus stays a reminder until a seat can say which manifestation is up — the toggle the reporter asked for.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.306-shocking-flame.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { exportAttackRiders, riderApplies, type RiderWield } from '../../src/rules/attackRiders.js';
import { ridersToModifiers } from '../../src/combat/featureOverrides.js';
import type { TypedBonus } from '../../src/rules/types.js';

/** The bucket prod's interpreter bundle carries for Shocking Flame (ID_FMP_FEAT_643), verbatim. */
const SHOCKING_FLAME = (value = 2): Map<string, TypedBonus[]> => new Map([
  ['melee:damage', [{
    value, type: 'feat', source: 'Shocking Flame (Feat)',
    conditional: 'when manifesting firesoul or stormsoul',
  }]],
]);

const KI_FOCUS: RiderWield = {
  groups: [], name: 'iron body ki focus', handsRequired: null, properties: [],
  implementTypes: ['ki focus'], isImplement: true, weaponCategory: null,
};

/** The monk's Burning Brand: a melee implement attack. */
const MELEE_POWER = {
  keywords: ['fire', 'implement', 'psionic'], attackType: 'melee', usage: 'daily',
  className: 'monk', name: 'burning brand', defense: 'reflex', hitLine: '2d10 fire damage', basic: null,
};
const RANGED_POWER = { ...MELEE_POWER, attackType: 'ranged', name: 'fiery serpent' };

describe('0.8.306 A — a condition the CHARACTER settles is resolved at save, not left as a reminder', () => {
  it('a genasi with one manifestation pays Shocking Flame on every melee attack', () => {
    const riders = exportAttackRiders(SHOCKING_FLAME(), null, KI_FOCUS,
      undefined, { manifestations: ['firesoul'] });
    assert.equal(riders.length, 1, JSON.stringify(riders));
    assert.equal(riders[0].t, 'damage');
    assert.equal(riders[0].v, 2);
    assert.deepEqual(riders[0].kinds, ['melee']);
    // AND the engine-less readers (the sheet's card math, the delve's quick math) match it per power
    assert.equal(riderApplies(riders[0], MELEE_POWER), true);
    assert.equal(riderApplies(riders[0], RANGED_POWER), false, 'the feat says melee attacks');
  });

  it('the same rider is restored as the engine\'s own modifier, so the delve adds it too', () => {
    const mods = ridersToModifiers(exportAttackRiders(SHOCKING_FLAME(), null, KI_FOCUS,
      undefined, { manifestations: ['firesoul'] }));
    assert.equal(mods.length, 1, JSON.stringify(mods));
    assert.equal(mods[0].applies, 'damage');
    assert.equal(mods[0].value, 2);
    assert.equal(mods[0].source, 'Shocking Flame (Feat)');
    // The predicate is the printed scope: melee attacks (the implement slot it was stamped off adds no scope
    // of its own, because the bucket named no wield).
    assert.deepEqual(mods[0].predicate, { kind: 'attackType', any: ['melee'] });
  });

  it('epic\'s larger number rides the same path', () => {
    const riders = exportAttackRiders(SHOCKING_FLAME(4), null, KI_FOCUS,
      undefined, { manifestations: ['firesoul'] });
    assert.equal(riders[0]?.v, 4);
  });

  it('a genasi whose manifestation the feat does not name is not paid', () => {
    // Watersoul is not one of the two the feat prints.
    const riders = exportAttackRiders(SHOCKING_FLAME(), null, KI_FOCUS,
      undefined, { manifestations: ['watersoul'] });
    assert.deepEqual(riders, []);
  });

  it('two manifestations stay a choice made in play, so the stamp does not decide for the seat', () => {
    // Dual Heritage / Extra Manifestation: the genasi picks which one is up. 0.8.306 left the bonus a reminder
    // until a seat could say so; 0.8.317 (E1) gives the seat that say — one rider PER manifestation, each a
    // toggle in play ("the manual verification in the VTT" the report asked for). Each rider names ITS
    // manifestation; the damage type that manifestation deals is read off the feat's own text where the seat
    // has it (E1 fix round — `manifestationDamageTypes`, not a table of this card's pairs).
    // The sheet's own card math still does not count either: it is a choice made at the table.
    const riders = exportAttackRiders(SHOCKING_FLAME(), null, KI_FOCUS,
      undefined, { manifestations: ['firesoul', 'stormsoul'] });
    assert.deepEqual(riders.map(r => ({ man: r.man, v: r.v })), [
      { man: 'firesoul', v: 2 },
      { man: 'stormsoul', v: 2 },
    ]);
    for (const r of riders) assert.equal(riderApplies(r, { keywords: MELEE_POWER.keywords, attackType: 'melee', usage: 'daily', className: 'monk', name: 'burning brand', defense: 'reflex', hitLine: '' }), false);
    // …and so does a build the stamp knows nothing about (an older save, or a non-genasi carrying the bucket).
    assert.deepEqual(exportAttackRiders(SHOCKING_FLAME(), null, KI_FOCUS), []);
  });

  it('every other situational condition is still a reminder, exactly as before', () => {
    const charging = new Map<string, TypedBonus[]>([
      ['melee:damage', [{ value: 2, type: 'feat', source: 'Probe (Feat)', conditional: 'when charging' }]],
    ]);
    assert.deepEqual(exportAttackRiders(charging, null, KI_FOCUS, undefined, { manifestations: ['firesoul'] }), []);
    // …including one that merely MENTIONS a manifestation beside something else the stamp cannot settle.
    const mixed = new Map<string, TypedBonus[]>([
      ['melee:damage', [{ value: 2, type: 'feat', source: 'Probe (Feat)', conditional: 'while manifesting firesoul and bloodied' }]],
    ]);
    assert.deepEqual(exportAttackRiders(mixed, null, KI_FOCUS, undefined, { manifestations: ['firesoul'] }), []);
  });
});
