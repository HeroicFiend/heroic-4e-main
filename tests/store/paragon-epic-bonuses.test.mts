/**
 * Paragon-path / epic-destiny bonuses reach the power-card math (
 * 2026-07-31): Academy Master's Fundamental Mastery must land on arcane
 * at-will damage, Elemental Empowerment on keyworded wizard powers, and an
 * Emergent Primordial rebirth choice must produce BOTH the resistance and
 * the "<type>:damage" bucket (its data writes the reversed "damage:<type>"
 * idiom, which the statadd handler now normalizes).
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const WIZARD = 'ID_FMP_CLASS_9';
const HUMAN = 'ID_FMP_RACE_7';
const ACADEMY_MASTER = 'ID_FMP_PARAGON_PATH_351';
const EMERGENT_PRIMORDIAL = 'ID_FMP_EPIC_DESTINY_969';
const ELEMENTAL_EMPOWERMENT = 'ID_FMP_FEAT_1132';
const REBIRTH_THUNDER = 'ID_INTERNAL_CLASS_FEATURE_PRIMORDIAL_REBIRTH_RESIST_(THUNDER)';

async function freshStore() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  return store;
}

test('L21 wizard: Academy Master, Elemental Empowerment, and rebirth choice all reach card math', async () => {
  const store = await freshStore();
  await store.setRace(HUMAN);
  await store.setClass(WIZARD);
  store.setLevel(21);
  await store.setParagonPath(ACADEMY_MASTER);
  await store.setEpicDestiny(EMERGENT_PRIMORDIAL);
  // The shim replays GET bundles only — warm the cache so setSelectedFeats'
  // batch POST finds everything cached.
  const api = await import('../../packages/client/src/api/interpreter.js');
  await api.loadEntryBundle(ELEMENTAL_EMPOWERMENT);
  await store.setSelectedFeats([{ id: 'ee', internalId: ELEMENTAL_EMPOWERMENT, name: 'Elemental Empowerment' }]);
  store.setAbilities({ Str: 14, Con: 10, Dex: 10, Int: 20, Wis: 10, Cha: 10 });
  store.recompute();

  // Fundamental Mastery (Academy Master L16 feature): arcane at-will damage +3.
  const fm = store.context.statBonuses.get('arcane,at-will:damage');
  assert.ok(fm?.some((b: any) => b.value === 3), 'Fundamental Mastery +3 in the arcane,at-will:damage bucket');

  // Elemental Empowerment: Str mod on the five keyword buckets, wizard-scoped.
  // Assert against the FINAL Str modifier — ability-mod-valued bucket bonuses
  // now defer to finalize (they used to pay the stale mid-walk modifier:
  // A user's L30 Genasi got +7 from a Str 26 build).
  const strMod = Math.floor(((store.context.abilities.Str ?? 10) - 10) / 2);
  assert.ok(strMod >= 2, `sanity: Str mod ${strMod} at least the base +2`);
  for (const kw of ['acid', 'cold', 'fire', 'lightning', 'thunder']) {
    const b = store.context.statBonuses.get(`${kw},ID_FMP_CLASS_9:damage`);
    assert.ok(b?.some((x: any) => x.value === strMod), `Elemental Empowerment +${strMod} in ${kw} bucket`);
  }

  // Emergent Primordial rebirth choice surfaces as a pending selection…
  const pend = [...((store as any).pendingSelections ?? [])];
  const resist = pend.find((s: any) => String(s.category ?? '').includes('EMERGENTPRIMORDIALRESISTCHOICE'));
  assert.ok(resist, 'rebirth resist/damage-type choice is pending');

  // …and resolving it produces the resistance AND the damage bucket.
  await store.resolveChoice(`${resist.selectionType}:${resist.sourceEntryId}`, REBIRTH_THUNDER);
  store.recompute();
  assert.equal(store.context.stats.get('resist:thunder'), 15, 'resist 15 thunder');
  const thunder = store.context.statBonuses.get('thunder:damage');
  assert.ok(thunder?.some((b: any) => b.value === 3), 'rebirth +3 in the thunder:damage bucket');

  // The workup a card would compute for a thunder at-will carries all three.
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const wu = usePowerMath().workupFor({
    id: 'x', name: 'Thunderwave',
    keywords: ['Arcane', 'Implement', 'Evocation', 'Thunder'],
    attackType: 'Close blast 3',
    fields: { 'Attack': 'Intelligence vs. Fortitude', 'Hit': '1d6 + Intelligence modifier thunder damage.' },
    className: 'Wizard', usage: 'At-Will',
  });
  const labels = (wu.damage?.terms ?? []).map(t => t.label).join(' | ');
  assert.ok(labels.includes('Fundamental Mastery'), `FM in damage terms (${labels})`);
  assert.ok(labels.includes('Elemental Empowerment'), `EE in damage terms (${labels})`);
  assert.ok(labels.includes('Primordial Rebirth'), `rebirth in damage terms (${labels})`);
});
