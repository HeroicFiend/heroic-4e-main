/**
 * 0.8.285 — .dnd4e import: sub-powers and class-granted feature powers never take a numbered slot.
 *
 * (D&D 4e Discord, 2026-09-13), an imported Warden: Form of the Relentless Panther (a level-1
 * daily) grants "Form of the Relentless Panther Attack" — an Encounter attack with no class and no level —
 * which the Character Builder tallies as its own Power row. The importer slotted it as the level-1
 * ENCOUNTER pick (unleveled rows sort first), so the real level-1 encounter fell into a slot the build had
 * not earned. The same file's Warden's Fury and Warden's Grasp (unleveled at-will class features the Warden
 * class grants) took both at-will slots, and the real at-wills had nowhere to go.
 *
 * The bundle for the class decides the second case: a feature power the class grants (Warden's Fury) is
 * the replay's; one it does not grant (Shade Form on the Assassin, 0.8.279) stays a pick.
 *
 * Run: node --import tsx --test tests/unit/import-dnd4e-subpowers.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isGrantedPower, isSubPower, assignPowerSlots, type GrantSources } from '../../packages/client/src/utils/importPowerSlots.ts';

const WARDEN: GrantSources = {
  raceTheme: new Set(['goliath']),
  pathDestiny: new Set(),
  classGranted: new Set(['ID_FMP_POWER_5093', 'ID_FMP_POWER_5094']),
};
const ASSASSIN: GrantSources = {
  raceTheme: new Set(['revenant']),
  pathDestiny: new Set(),
  classGranted: new Set(['ID_FMP_POWER_9400', 'ID_FMP_POWER_9401']),
};

const ROWS = {
  pantherForm: { internalId: 'ID_FMP_POWER_5104', name: 'Form of the Relentless Panther', className: 'Warden', powerType: 'Attack', level: 1 },
  pantherAttack: { internalId: 'ID_FMP_POWER_7314', name: 'Form of the Relentless Panther Attack', className: null, powerType: null, level: null },
  wardensFury: { internalId: 'ID_FMP_POWER_5093', name: "Warden's Fury", className: 'Warden', powerType: 'Feature', level: null },
  wardensGrasp: { internalId: 'ID_FMP_POWER_5094', name: "Warden's Grasp", className: 'Warden', powerType: 'Feature', level: null },
  thornStrike: { internalId: 'ID_FMP_POWER_5085', name: 'Thorn Strike', className: 'Warden', powerType: 'Attack', level: 1 },
  weightOfEarth: { internalId: 'ID_FMP_POWER_5086', name: 'Weight of Earth', className: 'Warden', powerType: 'Attack', level: 1 },
  thunderRam: { internalId: 'ID_FMP_POWER_5095', name: 'Thunder Ram Assault', className: 'Warden', powerType: 'Attack', level: 1 },
  shadeForm: { internalId: 'ID_FMP_POWER_9402', name: 'Shade Form', className: 'Assassin', powerType: 'Feature', level: null },
  shroud: { internalId: 'ID_FMP_POWER_9400', name: "Assassin's Shroud", className: 'Assassin', powerType: 'Feature', level: null },
};

test('a power with neither class nor level is a sub-power of another power', () => {
  assert.equal(isSubPower(ROWS.pantherAttack), true);
  assert.equal(isSubPower(ROWS.pantherForm), false);
  assert.equal(isSubPower(ROWS.wardensFury), false, 'a class-feature power carries its class; the grant bundle decides it');
});

test('the class bundle decides feature powers: granted ones are grants, ungranted ones stay picks', () => {
  assert.equal(isGrantedPower(ROWS.wardensFury, WARDEN), true);
  assert.equal(isGrantedPower(ROWS.wardensGrasp, WARDEN), true);
  assert.equal(isGrantedPower(ROWS.thornStrike, WARDEN), false, 'a leveled pick is never a grant');
  assert.equal(isGrantedPower(ROWS.shroud, ASSASSIN), true);
  assert.equal(isGrantedPower(ROWS.shadeForm, ASSASSIN), false, 'Shade Form is not in the Assassin bundle (0.8.279) — kept as a pick');
  assert.equal(isGrantedPower(ROWS.wardensFury, { raceTheme: new Set(), pathDestiny: new Set() }), false, 'no bundle: the older rules alone');
});

test("the Warden's real picks land in the earned slots once grants and sub-powers are skipped", () => {
  const tallied = [ROWS.pantherForm, ROWS.pantherAttack, ROWS.wardensFury, ROWS.wardensGrasp, ROWS.thornStrike, ROWS.weightOfEarth, ROWS.thunderRam];
  const picks = tallied.filter(r => !isSubPower(r) && !isGrantedPower(r, WARDEN));
  const usage = (r: { powerType: string | null; name: string }) => r.name.startsWith('Form of') ? 'Daily' : r.name === 'Thunder Ram Assault' ? 'Encounter' : 'At-Will';
  const slots = assignPowerSlots(picks.map(r => ({ id: r.internalId, internalId: r.internalId, name: r.name, level: r.level, usage: usage(r) })));
  assert.equal(slots['Encounter:0']?.name, 'Thunder Ram Assault', 'the level-1 encounter pick is slot 0, not the panther sub-power');
  assert.equal(slots['Encounter:1'], undefined);
  assert.deepEqual([slots['At-Will:0']?.name, slots['At-Will:1']?.name].sort(), ['Thorn Strike', 'Weight of Earth']);
  assert.equal(slots['At-Will:2'], undefined, "Warden's Fury and Grasp take no at-will slot");
  assert.equal(slots['Daily:0']?.name, 'Form of the Relentless Panther');
});
