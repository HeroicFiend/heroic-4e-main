import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewSignatureForCommand } from '../../packages/client/src/components/proving/partnerPreview.ts';
import { conjurationAttackCommand } from '../../packages/client/src/components/proving/conjurationTargets.ts';
import type { Command } from '../../packages/shared/src/combat/types.ts';

/**
 * 0.8.353 (lane U-VERIFY-DELVE, O-CONJ-D's "not driven in a browser" line). In a live practice delve a seat WITHOUT the
 * host lease primed an at-will and tapped an enemy's Intellect Prism: its Targets card showed the prism with no roll
 * preview and no "20 hit points left · your hit: about …" line, while the host's own seat showed both. The seat's
 * preview cache keyed only Attack and AttackObject (`previewSignatureForCommand` returned null for AttackConjuration),
 * so `requestPreview` never asked the host and `previewCached` never answered.
 */

const target = { tokenId: 'conj:prism-1', conjurationId: 'prism-1', label: 'Intellect Prism', ownerId: 'psion', cell: { x: 5, y: 5 } };

test('an attack on an enemy conjuration has a preview key (the non-host seat asks the host)', () => {
  const cmd = conjurationAttackCommand('fighter', 'cleave', target as never);
  assert.equal(cmd.type, 'AttackConjuration');
  const key = previewSignatureForCommand(cmd, 2, 'fighter');
  assert.equal(typeof key, 'string');
});

test('the key changes with the conjuration, the power, the round and the turn', () => {
  const a = conjurationAttackCommand('fighter', 'cleave', target as never);
  const b = conjurationAttackCommand('fighter', 'cleave', { ...target, conjurationId: 'prism-2' } as never);
  const c = conjurationAttackCommand('fighter', 'mba', target as never);
  const k = previewSignatureForCommand(a, 2, 'fighter');
  assert.notEqual(k, previewSignatureForCommand(b, 2, 'fighter'));
  assert.notEqual(k, previewSignatureForCommand(c, 2, 'fighter'));
  assert.notEqual(k, previewSignatureForCommand(a, 3, 'fighter'));
  assert.notEqual(k, previewSignatureForCommand(a, 2, 'orc'));
});

test('a conjuration attack never shares a key with an object attack of the same id', () => {
  const cj = conjurationAttackCommand('fighter', 'cleave', target as never);
  const obj: Command = { type: 'AttackObject', actorId: 'fighter', powerId: 'cleave', objectId: 'prism-1' };
  assert.notEqual(previewSignatureForCommand(cj, 2, 'fighter'), previewSignatureForCommand(obj, 2, 'fighter'));
});
