import { effectScope, nextTick, proxyRefs } from 'vue';
import { createBuilderV3State } from '../stores/builder-v3.js';
import { createCharacterSnapshotData, type SnapshotFailure } from '../api/characterSnapshotData.js';
import { HOMEBREW_PREFIX, carryHomebrewSnapshot, checkHomebrewReferences, homebrewSnapshotSources } from './homebrewSnapshotSources.js';

type BuilderState = ReturnType<typeof createBuilderV3State>;
export type CharacterSnapshotResult =
  | { status: 'resolved'; payload: Record<string, unknown>; stamp: ReturnType<BuilderState['cachedStatsSnapshot']>;
      /** Enrichment reads that failed. The derivation stands — the character
       *  kept what it was saved with — but the seat says so on the sheet. */
      warnings?: SnapshotFailure[] }
  | { status: 'unresolved'; reasons: SnapshotFailure[] };

/** Derive through the same builder, without selecting/altering any Pinia store. */
export async function deriveCharacterSnapshot(
  input: Record<string, unknown>,
  options: { fetch?: typeof fetch; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<CharacterSnapshotResult> {
  const scope = effectScope(true);
  let runtime: ReturnType<typeof createCharacterSnapshotData> | undefined;
  try {
    const payload = structuredClone(input);
    // Snapshot entry bodies are not user selections. Unused/empty snapshots are harmless; a referenced pack
    // entry is served from the snapshot (homebrewSnapshotSources); an overlay still needs isolated support.
    const homebrewEntries = checkHomebrewReferences(payload);
    const { overlayTargets } = homebrewSnapshotSources(payload);
    runtime = createCharacterSnapshotData({ ...options, homebrewEntries, checkEntry(entry) {
      // An API bundle never carries homebrew; an overlay's target inside one means the overlay applies.
      if (entry.internalId.startsWith(HOMEBREW_PREFIX) || overlayTargets.has(entry.internalId)) {
        throw new Error('Referenced homebrew or overlay requires isolated source support');
      }
    } });
    const state = scope.run(() => proxyRefs(createBuilderV3State(runtime)))!;
    await state.init();
    if (!state.ready) throw new Error(state.error ?? 'Builder initialization failed');
    if (!await state.restoreFromPayload(payload, '', null)) throw new Error(state.error ?? 'Builder restoration failed');
    await runtime.drain(nextTick);
    state.recompute();
    await runtime.drain(nextTick);
    if (runtime.failures.length) return { status: 'unresolved', reasons: structuredClone(runtime.failures) };
    // The headless serializer has no homebrew cache to snapshot from, so the derived payload would drop the
    // embedded bodies — and the run CLONE is written from this payload, so its own Start-time derivation
    // found nothing to serve ("is not in the character's saved snapshot", 0.8.280 on the live site). The
    // save's snapshot rides along unchanged.
    const serialized = carryHomebrewSnapshot(payload, state.serializePayload());
    // 0.8.353 (B-HYB3): the assassin poisons the build knows ride with the stamp (a run clone's lobby prompt reads it).
    const poisonUse = typeof state.poisonUseSnapshot === 'function' ? await state.poisonUseSnapshot() : null;
    // JSON serialization strips Vue proxies and undefined exactly like save.
    return JSON.parse(JSON.stringify({ status: 'resolved', payload: serialized, stamp: { ...state.cachedStatsSnapshot(), ...(poisonUse ? { poisonUse } : {}) },
      ...(runtime.warnings.length ? { warnings: structuredClone(runtime.warnings) } : {}) }));
  } catch (error) {
    runtime?.fail('derivation', error);
    return { status: 'unresolved', reasons: runtime?.failures.length ? structuredClone(runtime.failures)
      : [{ stage: 'derivation', message: error instanceof Error ? error.message : String(error) }] };
  } finally {
    runtime?.dispose();
    scope.stop();
  }
}
