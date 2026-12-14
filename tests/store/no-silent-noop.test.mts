/**
 * "No silent no-op" build audit (quality-sweep W1, 2026-08-02).
 *
 * The last ~70 community reports share one failure mode: a picked feat,
 * item, or feature that leaves NO footprint anywhere — no applied effects,
 * no bonus in any pool, no pending choice, no reminder text. A user's
 * Elemental Empowerment, a user's Moonbow Dedicate, the White Lotus pair —
 * all would have been caught by this invariant.
 *
 * For every build in the matrix: every selected feat must leave a
 * footprint (appliedEntries effects, statBonuses source match, pending
 * selection, or textProperties mention), unless allowlisted as a
 * wield-properties/card-side feat the context genuinely can't see.
 *
 * Also asserts the W2 alias fixes stay alive: Dwarven Durability's surge
 * value, Tome Expertise's bare-'tome' bucket, Brutal Teamwork's
 * conditional damage.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

// Feats whose effects live outside the evaluated context by design:
// superior-implement / dual-wield properties fold at card time (wield
// channel), not into ctx.statBonuses.
const FOOTPRINT_ALLOWLIST = new Set<string>([
  'Dual Implement Spellcaster',
  // Superior Implement Training variants match by prefix below.
]);
const allowlisted = (name: string) =>
  FOOTPRINT_ALLOWLIST.has(name) || name.startsWith('Superior Implement Training');

interface MatrixBuild {
  key: string;
  race: string;
  cls: string;
  level: number;
  feats: Array<{ internalId: string; name: string }>;
}

const MATRIX: MatrixBuild[] = [
  {
    key: 'dwarf-cleric-6',
    race: 'ID_FMP_RACE_2', cls: 'ID_FMP_CLASS_2', level: 6,
    feats: [
      { internalId: 'ID_FMP_FEAT_196', name: 'Dwarven Durability' },
      { internalId: 'ID_FMP_FEAT_1101', name: 'Undead Hunter' },
      { internalId: 'ID_FMP_FEAT_171', name: 'Toughness' },
    ],
  },
  {
    key: 'human-fighter-8',
    race: 'ID_FMP_RACE_7', cls: 'ID_FMP_CLASS_3', level: 8,
    feats: [
      { internalId: 'ID_INTERNAL_FEAT_WEAPON_FOCUS_(HEAVY_BLADE)', name: 'Weapon Focus (Heavy Blade)' },
      { internalId: 'ID_FMP_FEAT_762', name: 'Brutal Teamwork' },
    ],
  },
  {
    key: 'genasi-wizard-12',
    race: 'ID_FMP_RACE_33', cls: 'ID_FMP_CLASS_9', level: 12,
    feats: [
      { internalId: 'ID_FMP_FEAT_1132', name: 'Elemental Empowerment' },
      { internalId: 'ID_FMP_FEAT_3736', name: 'Tome Expertise' },
    ],
  },
];

async function buildStore(b: MatrixBuild) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  await store.setRace(b.race);
  await store.setClass(b.cls);
  store.setLevel(b.level);
  const api = await import('../../packages/client/src/api/interpreter.js');
  for (const f of b.feats) await api.loadEntryBundle(f.internalId);
  await store.setSelectedFeats(b.feats.map((f, i) => ({ id: `f${i}`, ...f })));
  store.recompute();
  return store;
}

function footprintOf(store: any, f: { internalId: string; name: string }): string | null {
  const ctx = store.context;
  const applied = (ctx.appliedEntries ?? []).find(
    (a: any) => a.entryId === f.internalId || a.entryName === f.name);
  if (applied && (applied.effects ?? []).length > 0) return 'effects';
  for (const arr of ctx.statBonuses.values()) {
    if (arr.some((x: any) => String(x.source ?? '').includes(f.name))) return 'bonus';
  }
  if ((ctx.pendingSelections ?? []).some((s: any) => s.sourceEntryId === f.internalId)) return 'pending';
  for (const [, v] of ctx.textProperties ?? []) {
    if (String(v).includes(f.name)) return 'text';
  }
  return null;
}

for (const b of MATRIX) {
  test(`no-silent-noop: ${b.key}`, async () => {
    const store = await buildStore(b);
    const misses: string[] = [];
    for (const f of b.feats) {
      if (allowlisted(f.name)) continue;
      const fp = footprintOf(store, f);
      if (!fp) misses.push(f.name);
    }
    assert.deepEqual(misses, [], `feats with NO footprint on ${b.key}: ${misses.join(', ')}`);
  });
}

test('W2 regression: Dwarven Durability raises surge value', async () => {
  const store = await buildStore(MATRIX[0]);
  const hp = store.hp;
  // Dwarven Durability: surge value gains the Con modifier — surgeValue
  // must exceed the bare floor(hp/4) whenever Con mod > 0.
  const conMod = Math.floor(((store.context.abilities.Con ?? 10) - 10) / 2);
  if (conMod > 0) {
    assert.ok(store.surgeValue > Math.floor(hp / 4),
      `surge value ${store.surgeValue} should exceed floor(hp/4)=${Math.floor(hp / 4)}`);
  }
  const pool = store.context.statBonuses.get('Healing Surge Value') ?? [];
  assert.ok(pool.some((x: any) => String(x.source).includes('Dwarven Durability')),
    'Dwarven Durability present in the Healing Surge Value pool');
});

test('W2 regression: bare-skill statadds land in <Skill> Misc, ability-typed stay', async () => {
  // Unit-level check on the handler, no network needed.
  const { handleStatadd } = await import('../../packages/shared/src/interpreter/handlers/statadd.js');
  const { createContext } = await import('../../packages/shared/src/interpreter/index.js');
  const ctx = createContext(1);
  const feat = handleStatadd(
    { tag: 'statadd', attrs: { name: 'Athletics', type: 'Feat', value: '+2' } } as any, ctx, 'Test Feat');
  assert.equal((feat as any).stat, 'Athletics Misc');
  const abil = handleStatadd(
    { tag: 'statadd', attrs: { name: 'Intimidate', type: 'Ability', value: '+Strength modifier' } } as any, ctx, 'Strong-Arm');
  assert.equal((abil as any).stat, 'Intimidate');
  const dmg = handleStatadd(
    { tag: 'statadd', attrs: { name: 'Damage', value: '+2', condition: 'adjacent to an ally' } } as any, ctx, 'Bold Company');
  assert.equal((dmg as any).stat, ':damage');
});

test('W2 regression: bare implement-type and defense bucket tokens match', async () => {
  const { bucketApplies } = await import('../../packages/shared/src/powerMath.js');
  const tomePower = { keywords: ['implement'], attackLine: 'Intelligence vs. Will', hitLine: null, attackType: 'ranged', className: 'Wizard' } as any;
  const tomeWield = { name: 'Golden Spade Tome', groups: [], isImplement: true, implementTypes: ['tome'] } as any;
  assert.ok(bucketApplies(['tome', 'implement'], tomePower, tomeWield), 'bare tome token matches tome implement');
  assert.ok(bucketApplies(['will'], tomePower, tomeWield), 'will token matches vs-Will power');
  assert.ok(!bucketApplies(['reflex'], tomePower, tomeWield), 'reflex token rejects vs-Will power');
});
