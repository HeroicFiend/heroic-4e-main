/**
 * 0.8.353 (P-PRINT3 item 4; owed from P-PRINT2 — a user's Mark of the Vigilante, tracker rVbW4vGDYo5ojsYDCW32): a
 * REAL Vigilante-theme character, built through the builder store, not a card handed to a test hero.
 *
 * A level-1 human fighter with the Vigilante theme (prod ID_TIV_THEME_DRAGON_MAGAZINE_426-4, Dragon 426; its level-1
 * feature ID_TIV_THEME_FEATURE_DRAGON_426-4-1 grants the power b3d982e1… "Mark of the Vigilante", checked against
 * /api/entries on 2026-11-06), through:
 *   1. the store (restoreFromPayload) — the theme grants the power and the sheet lists it;
 *   2. the delve's headless derivation → the seat's power details → buildHeroSetup (the path a delve Start takes) — the
 *      seat carries the card compiled whole (stance, the offered mark, the guard against opportunity attacks; nothing
 *      left by hand);
 *   3. the engine's view of the seated hero — the card is a usable power, and its bar button is a plain "Use" (the bar
 *      lists the sheet's own powers by id, so the button exists when the sheet and the seat both carry the card);
 *   4. the printed sheet's power line (useSheetData's powersByUsage is what SheetPrintPage prints).
 * The browser half (the button on the bar in a live practice delve) is scripts/qa-tmp/vigilante-build-delve-1106.mjs.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/p-print3-vigilante-1106.test.mts
 *      (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets')) return;
  realWarn(...args);
};

const VIGILANTE = 'ID_TIV_THEME_DRAGON_MAGAZINE_426-4';
const POWER_ID = 'ID_TIV_POWER_DRAGON_426-4-1-1';
const PAYLOAD = {
  version: 3, level: 1, classInternalId: 'ID_FMP_CLASS_3', raceInternalId: 'ID_FMP_RACE_7', themeName: VIGILANTE,
  baseAbilities: { Str: 18, Con: 14, Dex: 14, Int: 10, Wis: 12, Cha: 8 },
  resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {}, selectedEquipment: [],
};

const isVigilante = (p: Any) => p?.internalId === POWER_ID || /^Mark of the Vigilante$/i.test(String(p?.name ?? ''));

test('the store: the Vigilante theme grants Mark of the Vigilante, and the sheet lists it', async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload(structuredClone(PAYLOAD), 'P-PRINT3 Vigilante', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 60 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  assert.equal(store.themeName, VIGILANTE);
  const granted = [...(store.grantedIds ?? [])] as string[];
  assert.ok(granted.includes(POWER_ID), `the theme's power is granted (${granted.filter(id => /POWER/.test(id)).join(', ')})`);

  // What the print sheet prints: useSheetData's powers (the sheet reads the store).
  const { useSheetData } = await import('../../packages/client/src/composables/useSheetData.js');
  const sheet: Any = useSheetData();
  const all = [...sheet.powers.value] as Any[];
  const card = all.find(isVigilante);
  assert.ok(card, `the sheet lists the card (${all.map((p: Any) => p.name).join(', ')})`);
  const groups = sheet.powersByUsage.value as Any;
  const where = Object.entries(groups).find(([, list]) => (list as Any[]).some(isVigilante));
  assert.ok(where, `the card prints under a usage heading (${Object.keys(groups).join(', ')})`);
});

test('the seat: the card is compiled whole and the hero can use it from the bar', async () => {
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { loadHeroSources, buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
  const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.js');
  const derived: Any = await deriveCharacterSnapshot(structuredClone(PAYLOAD));
  assert.equal(derived.status, 'resolved', JSON.stringify(derived.warnings ?? derived));
  const grantedIds = (derived.stamp.grantedPowers ?? []).map((p: Any) => p.internalId ?? p.id ?? p);
  assert.ok((derived.stamp.grantedPowers ?? []).some(isVigilante), `the stamp carries the granted power (${grantedIds.join(', ')})`);
  const [details, sources] = await Promise.all([fetchPowerDetails(derived.payload, derived.stamp.grantedPowers), loadHeroSources(derived.payload, 1)]);
  const built: Any = buildHeroSetup({ name: 'Vigilante', level: 1, className: 'Fighter', payload: derived.payload }, derived.stamp, details,
    { id: 'seat-1', characterId: 'c1', uid: 'u1', name: 'Vigilante' } as Any, sources);
  const def = (built.setup.powers ?? []).map((p: Any) => p.def ?? p).find(isVigilante);
  assert.ok(def, `the seat carries the card (${(built.setup.powers ?? []).map((p: Any) => (p.def ?? p).name).join(', ')})`);
  assert.deepEqual(def.effect.map((e: Any) => e.kind), ['stance', 'grantTrigger', 'defenseBonus'], 'stance, the offered mark, the OA guard');
  const byHand = (built.lines ?? []).filter((l: Any) => /Vigilante/i.test(String(l.source ?? l.name ?? '')) && l.verdict !== 'automated');
  assert.equal(byHand.length, 0, `no line of the card left by hand: ${JSON.stringify(byHand).slice(0, 300)}`);

  // Seated: the engine's view of the hero lists the card as usable, and the bar's button for it is a plain "Use".
  const { encounter, monster, pc, runner, arena } = await import('../../packages/shared/tests/combat/harness.ts');
  const { view } = await import('../../packages/shared/src/combat/view.js');
  const { powerButtonLabel } = await import('../../packages/client/src/components/proving/engineUi.js');
  const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
    pc('hero', { ...built.setup, id: 'hero', side: 'party', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30 }),
    monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 300 }),
  ] }));
  r.start();
  const me = view(r.state, 'party').combatants.find((c: Any) => c.id === 'hero') as Any;
  const vp = (view(r.state, 'party').powers ?? me?.powers ?? []).find((p: Any) => p.id === def.id) as Any;
  assert.ok(vp, 'the view lists the card for the hero');
  assert.equal(vp.usable, true, `usable on the hero's turn (${vp.whyNot ?? ''})`);
  const button = powerButtonLabel(vp, null);
  assert.equal(button.enabled, true, JSON.stringify(button));
  // Taking it from that button puts the stance up.
  r.do({ type: 'UsePower', actorId: 'hero', powerId: def.id });
  assert.ok(r.state.combatants.hero.conditions.some((c: Any) => c.kind === 'stance'), 'the stance is up');
});
