/**
 * 0.8.353 (F-SCHED2 — F-MISC's owed gap): the DM's misc numbers on an ENGINE-played monster's attack at a campaign
 * table. The numbers live on the host's tab (useTableEngine.brainMisc) and ride the brain's command as
 * `miscAttack` / `miscDamage` (miscUi.brainMiscCommand) through useEncounterHost's `brainCommand` hook.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { brainMiscCommand, brainMiscLine, isAttackUse } from '../../packages/client/src/components/proving/miscUi.js';
import type { Command, EncounterState } from '../../packages/shared/src/combat/types.js';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const state = {
  combatants: {
    orc: { id: 'orc', powers: [
      { def: { id: 'claw', attack: { vs: 'ac', bonus: 5 } } },
      { def: { id: 'roar' } },
    ] },
  },
} as unknown as EncounterState;

test('an attack use: Attack, Charge, or a UsePower whose card attacks', () => {
  assert.equal(isAttackUse({ type: 'Attack', actorId: 'orc', powerId: 'claw', targetIds: ['hero'] } as Command, state), true);
  assert.equal(isAttackUse({ type: 'UsePower', actorId: 'orc', powerId: 'claw', targetIds: ['hero'] } as Command, state), true);
  assert.equal(isAttackUse({ type: 'UsePower', actorId: 'orc', powerId: 'roar' } as Command, state), false, 'a utility card');
  assert.equal(isAttackUse({ type: 'Charge', actorId: 'orc', targetId: 'hero', path: [], powerId: 'claw' } as unknown as Command, state), true);
  assert.equal(isAttackUse({ type: 'Move', actorId: 'orc', path: [], mode: 'walk' } as unknown as Command, state), false);
  assert.equal(isAttackUse({ type: 'EndTurn', actorId: 'orc' } as Command, state), false);
});

test('the brain\'s attack gets the DM\'s numbers merged into its options; anything else is untouched', () => {
  const misc = { attack: 2, damage: -1, keep: false };
  const atk = { type: 'Attack', actorId: 'orc', powerId: 'claw', targetIds: ['hero'], options: { manualOverrides: {} } } as unknown as Command;
  const out = brainMiscCommand(atk, state, misc) as { options: Record<string, unknown> };
  assert.deepEqual(out.options, { manualOverrides: {}, miscAttack: 2, miscDamage: -1 });
  const roar = { type: 'UsePower', actorId: 'orc', powerId: 'roar' } as Command;
  assert.equal(brainMiscCommand(roar, state, misc), roar, 'a utility card is not an attack: the one-shot waits');
  assert.equal(brainMiscCommand(atk, state, null), atk);
  assert.equal(brainMiscCommand(atk, state, { attack: 0, damage: 0, keep: true }), atk);
});

test('the panel line names the numbers and whether they last', () => {
  assert.equal(brainMiscLine({ attack: 2, damage: 0, keep: false }), '+2 attack · next attack');
  assert.equal(brainMiscLine({ attack: -1, damage: 3, keep: true }), '−1 attack, +3 damage · every attack until cleared');
  assert.equal(brainMiscLine({ attack: 0, damage: 0, keep: true }), '');
  assert.equal(brainMiscLine(undefined), '');
});

test('wiring: the host loop sends the hooked command and settles it; the table engine and "one action" use it', () => {
  const host = read('../../packages/client/src/composables/useEncounterHost.ts');
  assert.match(host, /const out = deps\.brainCommand && state\.value \? deps\.brainCommand\(cmd, state\.value\) : \{ command: cmd \};\s*const res = await dispatch\(out\.command, \{ rationale: step\.rationale \}\);\s*out\.settle\?\.\(res\.legality\.legal\);/);
  const table = read('../../packages/client/src/composables/useTableEngine.ts');
  assert.match(table, /const out = brainCommand\(step\.command, s\);\s*const ok = await dmSend\(out\.command\);\s*out\.settle\?\.\(ok\);/, '"Engine: one action" carries them');
  assert.match(table, /settle: \(legal\) => \{ if \(legal && !misc\.keep && brainMisc\.value\[id\] === misc\) setBrainMisc\(id, 0, 0, false\); \}/, 'a one-shot is used up only by an accepted attack');
  assert.match(table, /brainMisc, setBrainMisc, brainCommand,/);
  const vtt = read('../../packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /brainCommand: \(cmd, state\) => \(isDelve\.value \? \{ command: cmd \} : tableEngine\.brainCommand\(cmd, state\)\),/, 'a delve has no DM: tables only');
  const panel = read('../../packages/client/src/components/vtt/TableEnginePanel.vue');
  assert.match(panel, /<div v-if="focusBrain" class="tep__brainmisc" data-testid="table-engine-brain-misc">/);
  assert.match(panel, /e\.setBrainMisc\(f\.id, brainAtk\.value, brainDmg\.value, brainKeep\.value\)/);
});
