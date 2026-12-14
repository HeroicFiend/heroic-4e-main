// 0.8.348 (lane D-TRAITS) — (#site-help, Nov 3): "Is there a way to manually add them in?" — a trait the delve
// does not automate (a temporary-hit-point trait, an item's extra damage) applied by hand from the delve's "By hand…"
// panel (PlayableNotesPanel's manual floor). Pinned here: the floor offers Temp HP and a bonus to damage rolls on a
// clock up to "until the end of the encounter"; the effects it builds are ones the host lets a seat apply to itself
// without the DM; and they land on the real engine (temp HP on the hero, the bonus on the hero's next damage roll).
//
// Run: node --import tsx --test tests/unit/d-traits-1103-by-hand.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { suggestFromNote, withClock, isHandyEffect, isHelpfulEffect } from '../../packages/shared/src/combat/noteSuggestions.ts';
import { usePlayableNotes } from '../../packages/client/src/composables/usePlayableNotes.ts';

const panel = readFileSync(new URL('../../packages/client/src/components/proving/PlayableNotesPanel.vue', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('the manual floor offers Temp HP, Damage and a bonus to damage rolls with a clock', () => {
  assert.match(panel, /<option value="tempHp">Temp HP<\/option>/);
  assert.match(panel, /<option value="damage">Damage<\/option>/);
  assert.match(panel, /const STATS = \['attack rolls', 'damage rolls',/);
  assert.match(panel, /case 'tempHp': effect = n \? \{ kind: 'heal', tempHp: n, who: 'target' \} : null; break;/);
  assert.match(panel, /read\(`You gain a \+\$\{raw\} bonus to \$\{m\.stat\} until the end of your next turn\.`, m\.clock\)/);
});

test('a temp-HP line and a damage-bonus line by hand are effects a seat may put on itself (no DM needed)', () => {
  const temp = { kind: 'heal', tempHp: 9, who: 'target' } as const;
  assert.equal(isHandyEffect(temp as never), true);
  assert.equal(isHelpfulEffect(temp as never), true);
  const [bonus] = suggestFromNote('You gain a +4 bonus to damage rolls until the end of your next turn.', { sourceLabel: 'by hand' });
  assert.ok(bonus, 'the floor\'s sentence reads');
  const encounterLong = withClock(bonus, 'encounter');
  assert.equal(isHandyEffect(encounterLong), true);
  assert.equal(isHelpfulEffect(encounterLong), true);
});

test('on the real engine: the hero applies 9 temporary hit points and a +4 damage bonus to itself by hand', async () => {
  const { encounter, runner, pc, monster, power } = await import('../../packages/shared/tests/combat/harness.ts');
  const strike = power({ id: 'strike', name: 'Test Strike', attack: { vs: 'ac', bonus: 20, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 3, type: [] } }] });
  const r = runner(encounter({
    combatants: [
      pc('hero', { initiativeBonus: 30, pos: { x: 3, y: 3, elev: 0 }, powers: [strike] }),
      monster('foe', { initiativeBonus: 10, pos: { x: 4, y: 3, elev: 0 }, maxHp: 100 }),
    ],
  }));
  r.start();
  let cb: ((events: unknown[], v: unknown) => void) | null = null;
  const f = usePlayableNotes({ onEvents: ((fn: typeof cb) => { cb = fn; return () => {}; }) as never, mine: () => new Set(['hero']) });
  void cb;
  f.openManual('hero', 'Hero');
  const [note] = f.notes.value;
  const asOffer = (effect: unknown) => ({ key: 'm', label: 'by hand', to: 'self' as const, effect: effect as never });
  r.do(f.command(note, asOffer({ kind: 'heal', tempHp: 9, who: 'target' }), 'hero', null, false));
  assert.equal(r.at('hero').tempHp, 9);
  const [bonus] = suggestFromNote('You gain a +4 bonus to damage rolls until the end of your next turn.', { sourceLabel: 'by hand' });
  r.do(f.command(note, asOffer(withClock(bonus, 'encounter')), 'hero', null, false));
  r.d20(15);
  const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'strike', targetIds: ['foe'] });
  const bodies = events.map(e => (e as unknown as { body: { type: string; targetId?: string; amount?: number } }).body);
  const dealt = bodies.filter(b => b.type === 'DamageApplied' && b.targetId === 'foe').reduce((n, b) => n + (b.amount ?? 0), 0);
  assert.equal(dealt, 7, 'the printed 3 and the +4 applied by hand');
});
