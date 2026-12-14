/**
 * 0.8.363 (rwRO9d6l, sTxamgem; hjjxujOo): the selected hero's held features at the campaign
 * table — read by the same loader and compiler the delve seats the hero with (proving/heroSetup `loadHeroSources`,
 * shared `compileFeature`), so the Features group (utils/tableFeatures) and the runepriest's rune choice agree with the
 * engine table. Loaded once per character and level, in the background; nothing on the table waits for it.
 */
import { ref, shallowRef, computed, watch, type Ref } from 'vue';
import { compileFeature, type FeatureCompileCtx } from '@heroic4e/shared/combat/compileFeature.js';
import type { AbilityKey } from '@heroic4e/shared/combat/types.js';
import { tableFeaturesFrom, type TableFeatureSource, type TableFeature } from '../utils/tableFeatures.js';

type RiderOption = { feature: string; text: string };
interface HeroSetupModule {
  loadHeroSources: (payload: unknown, level: number) => Promise<{ features: Array<TableFeatureSource & { hasBuilderRules?: boolean; builderRuleTags?: string[]; level?: number | null; owner?: string | null; choice?: string | null; associatedPowers?: string[] }> }>;
  featureRiderOptions: (fields: Record<string, string> | null | undefined, features: ReadonlyArray<{ name: string; text?: string | null }>) => RiderOption[];
  withRiderOption: <T extends { hitLine?: string | null; effectLine?: string | null }>(input: T, option: { text: string }, level: number) => T;
}

const ABILITY_KEYS: AbilityKey[] = ['str', 'con', 'dex', 'int', 'wis', 'cha'];

export function useTableFeatures(opts: {
  /** The selected character's saved build (payload). */
  build: Ref<unknown | null | undefined>;
  level: Ref<number>;
  /** Ability scores, keyed "Str" / "Strength" / "str". */
  abilities: Ref<Record<string, number> | undefined>;
  className: Ref<string | null | undefined>;
  /** The cards already on the power bar (a feature printed as a power stays a power). */
  barNames: Ref<string[]>;
}) {
  const mod = shallowRef<HeroSetupModule | null>(null);
  const sources = ref<Array<TableFeatureSource & { hasBuilderRules?: boolean; builderRuleTags?: string[] }>>([]);
  const loading = ref(false);
  let token = 0;

  watch(() => [opts.build.value, opts.level.value] as const, async ([build, level]) => {
    const mine = ++token;
    if (!build) { sources.value = []; return; }
    loading.value = true;
    try {
      const m = mod.value ?? (await import('../proving/heroSetup.js')) as unknown as HeroSetupModule;
      mod.value = m;
      const s = await m.loadHeroSources(build, level || 1);
      if (mine === token) sources.value = s.features ?? [];
    } catch {
      if (mine === token) sources.value = [];
    } finally {
      if (mine === token) loading.value = false;
    }
  }, { immediate: true });

  const ctx = computed((): FeatureCompileCtx => {
    const ab = opts.abilities.value ?? {};
    const abilities = {} as Record<AbilityKey, number>;
    for (const k of ABILITY_KEYS) {
      const cap = k.charAt(0).toUpperCase() + k.slice(1);
      const full = { str: 'Strength', con: 'Constitution', dex: 'Dexterity', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' }[k];
      abilities[k] = ab[cap] ?? ab[full] ?? ab[k] ?? 10;
    }
    return {
      level: opts.level.value || 1,
      abilities,
      className: (opts.className.value ?? '').toLowerCase() || null,
      featureNames: sources.value.map(f => f.name.toLowerCase()),
      featNames: sources.value.filter(f => f.kind === 'feat').map(f => f.name.toLowerCase()),
    };
  });

  /** Each held feature compiled once per character and level (the bar's cards changing does not recompile them). */
  const compiled = computed(() => {
    const c = ctx.value;
    return sources.value.map((s) => {
      try {
        return { source: s, c: compileFeature({ id: s.id, name: s.name, kind: s.kind, text: s.text, hasBuilderRules: s.hasBuilderRules, ...(s.builderRuleTags ? { builderRuleTags: s.builderRuleTags } : {}) }, c) };
      } catch { return null; }
    }).filter((x): x is NonNullable<typeof x> => !!x);
  });
  /** The Features group. */
  const features = computed((): TableFeature[] => tableFeaturesFrom(compiled.value, opts.barNames.value));

  /** hjjxujOo: the per-use alternatives a card offers this hero (Rune of Destruction / Rune of Protection), read the way
   *  the delve's seat reads them (heroSetup `featureRiderOptions`): two or more = the player picks one at each use. */
  function riderOptions(fields: Record<string, string> | null | undefined): RiderOption[] {
    if (!mod.value || !fields) return [];
    try { return mod.value.featureRiderOptions(fields, sources.value); } catch { return []; }
  }

  /** The card's fields with the chosen alternative's line placed where the seat places it (heroSetup `withRiderOption`:
   *  under the Hit on a card with a Hit and no Effect, under the Effect otherwise) and every alternative's own key
   *  removed, so nothing reads the other rune's line. */
  function placeRider(fields: Record<string, string>, option: RiderOption, all: RiderOption[]): Record<string, string> {
    if (!mod.value) return fields;
    const placed = mod.value.withRiderOption({ hitLine: fields['Hit'] ?? null, effectLine: fields['Effect'] ?? null }, option, opts.level.value || 1);
    const drop = new Set(all.map(o => o.feature.trim().toLowerCase()));
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(fields)) if (!drop.has(k.trim().toLowerCase())) out[k] = v;
    if (placed.hitLine != null) out['Hit'] = placed.hitLine;
    if (placed.effectLine != null) out['Effect'] = placed.effectLine;
    return out;
  }

  /** A held feature's own text, by name (the rune state a rune choice enters). */
  function featureText(name: string): string | null {
    const lower = name.trim().toLowerCase();
    return sources.value.find(f => f.name.trim().toLowerCase() === lower)?.text ?? null;
  }

  /** 0.8.369 (o7TiR8HM): the hero's standing flags — every `features` flag its held features compile to (shared
   *  compileFeature, the compiler the delve seats the hero with): Mark of Warding's `powerDefenseBonusUp:1` among them. The
   *  table's reader of a card's own-side effects (utils/powerOwnEffects) raises a defence bonus by it where the engine does. */
  const standingFlags = computed((): string[] => [...new Set(compiled.value.flatMap(x => x.c.features ?? []))]);

  return { features, loading, riderOptions, placeRider, featureText, standingFlags };
}
