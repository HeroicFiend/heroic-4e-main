/**
 * 0.8.351 — lane O-TRAITS, the client half of the D-TRAITS leftovers:
 *  - the sheet prints reach (utils/weaponReach.ts): a melee weapon card, the custom print's weapon row and the MM3 stat
 *    block read "reach 2" where the weapon (its Reach property) or a feature (a weapon-property grant) gives it;
 *  - the dying chip says "conscious" for a revenant (Unnatural Vitality) — on the token, the tracker row and the panel;
 *  - a 20 on a death save with no healing surge left does nothing in sheet play (decision 14) — it used to stand the hero
 *    up at 1 hit point.
 *
 * Run: node --import tsx --test tests/unit/o-traits-1105.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ref } from 'vue';
import { encounter, monster, pc } from '../../packages/shared/tests/combat/harness.ts';
import { CONDITIONS_4E } from '../../packages/client/src/data/conditions4e.ts';
import { weaponGrantsFromText, weaponReach, withReach } from '../../packages/client/src/utils/weaponReach.ts';
import { weaponRowsFrom } from '../../packages/client/src/utils/weaponRows.ts';
import { weaponLine } from '../../packages/client/src/utils/customSheet.ts';
import { attackLine, rangeHead } from '../../packages/client/src/utils/mm3Block.ts';
import type { EncounterState } from '../../packages/shared/src/combat/types.ts';

const BLADESTORM = 'While wielding a rapier and an off-hand light blade, you gain a +1 bonus to attack rolls and damage rolls with your rapier, and any rapier you use gains the high crit property.';

// ── Reach ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('a Reach weapon reads reach 2 from its Properties (string or list); an ordinary one reads nothing', () => {
  assert.equal(weaponReach({ name: 'Glaive', weaponGroup: 'Heavy Blade, Polearm', properties: 'High Crit, Reach' })?.reach, 2);
  assert.equal(weaponReach({ name: 'Longspear', groups: ['polearm', 'spear'], properties: ['reach'] })?.reach, 2);
  assert.equal(weaponReach({ name: 'Longsword', weaponGroup: 'Heavy Blade', properties: 'Versatile' }), null);
  assert.equal(weaponReach(null), null);
});

test('a feature that gives a named weapon reach counts; a grant gated on the two hands needs both', () => {
  const grants = weaponGrantsFromText('Spear Reach Test', 'Any spear you wield gains the reach property.');
  assert.equal(grants.length, 1);
  assert.deepEqual(weaponReach({ name: 'Spear', weaponGroup: 'Spear', properties: null }, grants), { reach: 2, why: 'Spear Reach Test', fromProperty: false });
  assert.equal(weaponReach({ name: 'Longsword', weaponGroup: 'Heavy Blade', properties: null }, grants), null);
  // Bladestorm's grant is high crit, not reach: it gives no reach, and it is read as gated.
  const storm = weaponGrantsFromText('Bladestorm Technique', BLADESTORM);
  assert.equal(storm.length, 1);
  assert.deepEqual(storm[0].whileWielding, { main: ['rapier'], offHand: ['light blade'] });
  assert.equal(weaponReach({ name: 'Rapier', weaponGroup: 'Light Blade' }, storm, { name: 'Dagger', weaponGroup: 'Light Blade' }), null);
});

test('"Melee weapon" → "Melee weapon, reach 2"; other range lines and reach 1 are untouched', () => {
  const r = { reach: 2, why: 'x', fromProperty: true };
  assert.equal(withReach('Melee weapon', r), 'Melee weapon, reach 2');
  assert.equal(withReach('Melee 1', r), 'Melee 1');
  assert.equal(withReach('Close burst 1', r), 'Close burst 1');
  assert.equal(withReach('Melee weapon', null), 'Melee weapon');
  assert.equal(withReach('Melee weapon, reach 2', r), 'Melee weapon, reach 2', 'never twice');
});

test('the custom print weapon row prints the reach (from the Properties, or a feature through the dependency)', () => {
  const nums = { attack: 9, vs: 'AC', damage: '1d10+5' };
  const rows = weaponRowsFrom([
    { key: 'g', name: 'Glaive', where: 'main hand', itemId: 'g', ctx: { name: 'Glaive', groups: ['heavy blade', 'polearm'], properties: ['high crit', 'reach'] } },
    { key: 's', name: 'Spear', where: null, itemId: 's', ctx: { name: 'Spear', groups: ['spear'], properties: [] } },
    { key: 'b', name: 'Longbow', where: null, itemId: 'b', ctx: { name: 'Longbow', groups: ['bow'], properties: ['reach'] } },
  ] as never, {
    numbers: () => nums as never, isProjectile: c => (c as { groups: string[] }).groups.includes('bow'), canRangedBasic: () => false, range: () => null,
  });
  assert.equal(rows[0].reach, 2);
  assert.equal(rows[1].reach, null);
  assert.equal(rows[2].reach, null, 'a projectile weapon has no melee reach');
  assert.match(weaponLine(rows[0]), /^Glaive \(main hand\) — melee reach 2 /);
  assert.doesNotMatch(weaponLine(rows[1]), /reach/);
  const withGrant = weaponRowsFrom([{ key: 's', name: 'Spear', where: 'main hand', itemId: 's', ctx: { name: 'Spear', groups: ['spear'], properties: [] } }] as never, {
    numbers: () => nums as never, isProjectile: () => false, canRangedBasic: () => false, range: () => null, reach: () => 2,
  });
  assert.equal(withGrant[0].reach, 2);
});

test('the MM3 stat block prints the card\'s reach in the range head ("Melee weapon, reach 2 (one creature)")', () => {
  const card = { attackType: withReach('Melee weapon', { reach: 2, why: 'x', fromProperty: true }), target: 'One creature', computedAttack: 'Charisma (+16) vs. Reflex' };
  const p = { card, usage: 'encounter' } as never;
  assert.equal(rangeHead(p, 11), 'Melee weapon, reach 2 (one creature)');
  assert.equal(attackLine(p, { level: 11 }), 'Melee weapon, reach 2 (one creature); +16 vs. Reflex');
});

test('the sheet\'s power card reads the reach for weapon cards only (source anchor: useSheetPowerCards)', () => {
  const src = readFileSync(new URL('../../packages/client/src/composables/useSheetPowerCards.ts', import.meta.url), 'utf8');
  assert.match(src, /if \(rangeLine && keywords\.some\(k => \/\^weapon\$\/i\.test\(k\)\)\) rangeLine = withReach\(rangeLine, heldWeaponReach\(\)\) \?\? rangeLine;/);
});

// ── The revenant's "conscious" chip ──────────────────────────────────────────────────────────────────────────────────
type Tok = { id: string; x: number; y: number; statusEffects?: string[]; [k: string]: unknown };
async function mirrorsFor(tokens: Tok[]) {
  const { useEngineMirrors } = await import('../../packages/client/src/composables/useEngineMirrors.ts');
  const m = useEngineMirrors({
    campaignId: 'o-traits-test', uid: () => 'u1', tokens: () => tokens as never,
    pushTokenMove: async () => {}, pushTokenUpdate: async () => {},
    rebuildTokens: () => {}, doors: () => [], setDoor: () => {}, traps: () => [], setTrap: () => {},
    persistRuntime: () => {}, recordLog: async () => {}, ownerOf: () => null,
  } as never);
  return { m, settle: () => new Promise(r => setTimeout(r, 10)) };
}

function dyingRevenant(conscious: boolean): EncounterState {
  const s = encounter({ combatants: [pc('rev', { pos: { x: 2, y: 2, elev: 0 } }), monster('orc', { pos: { x: 3, y: 2, elev: 0 } })] });
  const r = s.combatants.rev;
  r.hp = -2;
  r.status.dying = true;
  r.status.dyingConscious = conscious;
  r.conditions.push({ id: 'fx-d', kind: 'dying', duration: { kind: 'permanent' } } as never);
  if (conscious) r.conditions.push({ id: 'fx-z', kind: 'dazed', duration: { kind: 'permanent' }, sourceLabel: 'Unnatural Vitality' } as never);
  else r.conditions.push({ id: 'fx-u', kind: 'unconscious', duration: { kind: 'permanent' }, sourceLabel: 'dying' } as never);
  return s;
}

test('a revenant dying but conscious carries "consciousDying" right after "dying" on its token; an unconscious one does not', async () => {
  for (const conscious of [true, false]) {
    const s = dyingRevenant(conscious);
    const tokens: Tok[] = [{ id: 'rev', x: 0, y: 0 }, { id: 'orc', x: 0, y: 0 }];
    const { m, settle } = await mirrorsFor(tokens);
    m.mirrorTokens(s, new Set(['rev']));
    await settle();
    const chips = (tokens[0].statusEffects ?? []) as string[];
    assert.ok(chips.includes('dying'), chips.join(','));
    if (conscious) assert.equal(chips.indexOf('consciousDying'), chips.indexOf('dying') + 1, chips.join(','));
    else assert.equal(chips.includes('consciousDying'), false);
  }
});

test('the "consciousDying" catalog entry says what the state is', () => {
  const c = CONDITIONS_4E.consciousDying;
  assert.ok(c);
  // 0.8.363 (E, IAPhojSU): conscious, and dazed only while the daze lasts (Superior Will can end it).
  assert.match(c.effect, /Dying but conscious/);
  assert.match(c.effect, /dazed while the daze lasts/);
  assert.match(c.effect, /failed one knocks it unconscious/);
});

test('the actor panel shows "Conscious · dazed" beside "Dying" when the model says so (source anchor)', () => {
  const vue = readFileSync(new URL('../../packages/client/src/components/proving/EngineActorPanel.vue', import.meta.url), 'utf8');
  // 0.8.363 (E, IAPhojSU): "dazed" only while a daze is on; "not dazed" once Superior Will's save ended it.
  assert.match(vue, /<span v-if="model\.consciousDying" class="eap-chip eap-chip--warn"[^>]*>\s*\{\{ model\.consciousDyingDazed === false \? 'Conscious · not dazed' : 'Conscious · dazed' \}\}/);
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(page, /consciousDyingDazed: cond\('dazed'\)/);
  assert.match(page, /consciousDying: !!me\.status\.dyingConscious,/);
});

// ── Sheet play: a 20 with no surge ───────────────────────────────────────────────────────────────────────────────────
// (B-RULES2 landed the 4e death save on the sheet in the same release — rules/deathSaves; this pins decision 14 there.)
test('sheet play: a 20 spends a surge when there is one; with none it does nothing (no free hit point)', async () => {
  const { useCombatResources } = await import('../../packages/client/src/composables/useCombatResources.ts');
  const make = (surges: number) => {
    const cr = useCombatResources(ref(null), ref(null));
    cr.maxHp.value = 40; cr.currentHp.value = -3; cr.surgesRemaining.value = surges;
    return cr;
  };
  const withSurge = make(2);
  const a = withSurge.rollDeathSave(20);
  assert.equal(a.surgeSpent, true);
  assert.equal(withSurge.surgesRemaining.value, 1);
  assert.ok(withSurge.currentHp.value > 0);
  const dry = make(0);
  const b = dry.rollDeathSave(20);
  assert.equal(b.surgeSpent, false);
  assert.equal(b.dead, false);
  assert.equal(dry.currentHp.value, -3, 'nothing happens');
});
