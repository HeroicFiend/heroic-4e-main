/**
 * Lane 5 probe (0.8.314) — statBlockOverrides (packages/client/src/stores/builder-v3.ts). The store is a giant
 * Vue/Pinia setup function with Firebase side effects, so it cannot be imported bare into a node:test run (see
 * tests/unit/import-dnd4e-statlink.test.ts for the established pattern of reading the source as text instead).
 * This probe (1) replicates the EXACT save/load object-construction lines and proves them undefined-safe and
 * key-exact via a JSON round trip, (2) greps the live source to catch drift between that replica and the real
 * code, and (3) proves the real CONSUMER (mm3Block.ts) ignores a stale override key without throwing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { classifyTrait, hitLine, traitItems, traitKey, type CharacterStatBlockData, type Mm3Overrides, type StatBlockPower } from '../../packages/client/src/utils/mm3Block.ts';

const STORE_SRC = readFileSync(fileURLToPath(new URL('../../packages/client/src/stores/builder-v3.ts', import.meta.url)), 'utf8');

// ── (1) the save-payload shape, replicated verbatim from builder-v3.ts:3860-3863 ──
function saveShape(sbo: { hidden: string[]; shown: string[]; text: Record<string, string> }) {
  return {
    statBlockOverrides: {
      hidden: [...sbo.hidden],
      shown: [...sbo.shown],
      text: { ...sbo.text },
    },
  };
}
// ── the load shape, replicated verbatim from builder-v3.ts:4108-4109 ──
function loadShape(payload: { statBlockOverrides?: { hidden?: string[]; shown?: string[]; text?: Record<string, string> } }) {
  const sbo = payload.statBlockOverrides;
  return { hidden: [...(sbo?.hidden ?? [])], shown: [...(sbo?.shown ?? [])], text: { ...(sbo?.text ?? {}) } };
}

test('sentinel: the live store source still carries the exact save/load lines this probe replicates (catches drift)', () => {
  assert.ok(STORE_SRC.includes('hidden: [...statBlockOverrides.value.hidden],'), 'save-side hidden line moved or changed shape');
  assert.ok(STORE_SRC.includes('shown: [...statBlockOverrides.value.shown],'), 'save-side shown line moved or changed shape');
  assert.ok(STORE_SRC.includes('text: { ...statBlockOverrides.value.text },'), 'save-side text line moved or changed shape');
  assert.ok(STORE_SRC.includes("statBlockOverrides.value = { hidden: [...(sbo?.hidden ?? [])], shown: [...(sbo?.shown ?? [])], text: { ...(sbo?.text ?? {}) } };"), 'load-side line moved or changed shape');
  assert.ok(STORE_SRC.includes('statBlockOverrides.value = { hidden: [], shown: [], text: {} };'), 'reset-side line moved or changed shape');
});

test('empty overrides: the save payload has exactly hidden/shown/text, no undefined anywhere, JSON round-trips losslessly', () => {
  const saved = saveShape({ hidden: [], shown: [], text: {} });
  assert.deepEqual(Object.keys(saved.statBlockOverrides).sort(), ['hidden', 'shown', 'text']);
  const json = JSON.stringify(saved);
  assert.ok(!json.includes('undefined'), 'no "undefined" token leaks into the serialised JSON');
  assert.deepEqual(JSON.parse(json), saved, 'JSON round-trip is lossless');
});

test('populated overrides (hidden, shown, text all set): same guarantees — exact keys, no undefined, lossless round trip', () => {
  const sbo = {
    hidden: [traitKey('Racial', 'Battle Ready'), 'power:uuid-1'],
    shown: [traitKey('Class', 'Combat Challenge')],
    text: { 'power:uuid-1#hit': '2d6+5 damage.', [traitKey('Racial', 'X')]: 'Reworded.' },
  };
  const saved = saveShape(sbo);
  assert.deepEqual(Object.keys(saved.statBlockOverrides).sort(), ['hidden', 'shown', 'text']);
  const json = JSON.stringify(saved);
  assert.ok(!json.includes('undefined'));
  const roundTripped = JSON.parse(json);
  assert.deepEqual(roundTripped, saved);
  // The load side reconstructs the identical value from that payload.
  const loaded = loadShape(roundTripped);
  assert.deepEqual(loaded, sbo);
});

test('a payload missing statBlockOverrides entirely (older cloud document) loads to the same empty shape as a reset — no throw', () => {
  assert.deepEqual(loadShape({}), { hidden: [], shown: [], text: {} });
});

test('a payload with a null-ish statBlockOverrides.text (corrupt document) loads to {} rather than throwing', () => {
  const loaded = loadShape({ statBlockOverrides: { hidden: undefined as unknown as string[], shown: undefined as unknown as string[], text: undefined as unknown as Record<string, string> } });
  assert.deepEqual(loaded, { hidden: [], shown: [], text: {} });
});

// ── (3) the real consumer: a text override key for an id that no longer exists ──
test('a text override keyed to a power/trait id that no longer exists on the sheet is ignored without throwing', () => {
  const strike: StatBlockPower = { usage: 'at-will', card: { name: 'Eldritch Strike', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Melee weapon', computedHit: '1d10+8 damage.' } };
  const overrides: Mm3Overrides = {
    // Keys for a power that was retrained away and a trait that was removed — neither exists on the sheet below.
    text: { 'power:ID_STALE_POWER_999#hit': 'stale override text', [traitKey('Racial', 'Removed Trait')]: 'stale trait text' },
    hidden: ['power:ID_STALE_POWER_999'],
    shown: [traitKey('Racial', 'Removed Trait')],
  };
  assert.doesNotThrow(() => hitLine(strike, { overrides }));
  // The real card's own Hit line is untouched — the stale key never matches this power's key.
  assert.equal(hitLine(strike, { overrides }), '1d10+8 damage.');

  const data: CharacterStatBlockData = {
    name: 'X', level: 1, tier: 'heroic', race: null, className: null, size: 'Medium', languages: [],
    hp: 10, bloodied: 5, surges: 5, surgeValue: 3, ac: 10, fort: 10, ref: 10, will: 10, speed: 6, initiativeStr: '+0',
    passivePerception: 10, passiveInsight: 10, resistances: [],
    abilities: [], skills: [],
    traits: [{ label: 'Racial Traits', items: [{ name: 'Still Here', detail: 'A rule with no drop pattern.' }] }],
    feats: [], equipment: [], powers: [strike], overrides,
  };
  assert.doesNotThrow(() => traitItems(data));
  // The stale "shown" key does not resurrect anything — it just doesn't match any trait on the sheet.
  assert.deepEqual(traitItems(data).map(t => t.name), ['Still Here']);
});

test('classifyTrait itself never throws on odd/missing detail text', () => {
  assert.doesNotThrow(() => classifyTrait({ name: 'X' }));
  assert.doesNotThrow(() => classifyTrait({ name: 'X', detail: null as unknown as string }));
  assert.doesNotThrow(() => classifyTrait({ name: 'X', detail: '' }));
});
