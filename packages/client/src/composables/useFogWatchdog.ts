/**
 * 0.8.353 (T-FOG; plan decision 4) — the delve's fog watchdog, wired to the page. The rules live in `utils/fogWatchdog.ts`
 * (pure); this composable feeds them:
 *   - every shading pass (`useFogSync.lastPass`, each time `currentlyVisibleCells` is replaced) → `observe`;
 *   - a clock tick (the page's 2 s run clock) → `audit` (has the shading stopped following the view?) and, every fifth
 *     tick while the inputs agree, `compare` against the engine's own answer from the kept answers (cheap, never traced);
 *   - the last few things the person did (a press or release on the map, a button, a key, the tab hidden or shown, a
 *     resize, a zoom) — labels only, no names, never what was typed.
 * An alarm writes one `provingTelemetry` breadcrumb (the delve's bug-hunting channel; its run context names the run, the
 * seed, the room and the round — nothing about the person). The run screen's Report adds a "Sight:" line built here.
 */
import { onUnmounted, watch, type WatchSource } from 'vue';
import type { PlayerView } from '@heroic4e/shared/combat/types.js';
import { createFogWatchdog, fogTerrainKey, foesDrawnText, uiActionLabel, type FoeDrawn, type FogAlarm, type FogPassInfo, type FogTruth, type UiAction } from '../utils/fogWatchdog.js';
import { engineSightReadOnly, sightTargetsOf, sightZonesOf, type SightViewer } from '../engine/fog/engineSight.js';

export interface FogWatchdogDeps {
  /** A delve run is on (the watchdog judges the party-wide delve fog only). */
  active: () => boolean;
  view: () => PlayerView | null;
  /** The ids of the tokens on the map (a party creature without one cannot see for the fog). */
  tokenIds: () => ReadonlySet<string>;
  painted: () => ReadonlySet<string>;
  explored: () => number;
  fogMode: () => string;
  fog: () => { lastPass: () => FogPassInfo | null; heldSince: () => number | null } | null;
  /** A stroke holds the fog (`dragTokenId`). */
  latchLive: () => boolean;
  /** The square under a page point on the map canvas. */
  cellAt: (clientX: number, clientY: number) => { x: number; y: number } | null;
  /** Anything else worth a breadcrumb (local or published view, lease, open windows, viewport). */
  extra: () => Record<string, unknown>;
  track: (event: string, data: Record<string, unknown>) => void;
  /** 0.8.367 (lane N, 85114FjK): how the map draws one foe of the seat's view (`foesDrawnText`). Absent = not said. */
  foeDrawn?: (id: string) => FoeDrawn;
  /** Ticks the audit (the page's run clock). */
  clock: WatchSource<unknown>;
  /** Fires on every shading pass (`currentlyVisibleCells` is replaced on each). */
  passes: WatchSource<unknown>;
}

const RECENT = 6;

export function useFogWatchdog(deps: FogWatchdogDeps) {
  const recent: UiAction[] = [];
  let ticks = 0;

  function truthNow(): FogTruth | null {
    const v = deps.view();
    if (!v?.battlefield) return null;
    const onMap = deps.tokenIds();
    const heroes = new Map<string, string>();
    for (const c of v.combatants) if (c.side === 'party' && onMap.has(c.id)) heroes.set(c.id, `${c.pos.x},${c.pos.y}`);
    return { heroes, terrainKey: fogTerrainKey(v.battlefield, sightZonesOf(v.zones)) };
  }

  /** The engine's answer from the view's own party squares (`cachedOnly`: from kept answers, or null). */
  function engineAnswer(cachedOnly: boolean): Set<string> | null {
    const v = deps.view();
    if (!v?.battlefield) return null;
    const onMap = deps.tokenIds();
    const viewers: SightViewer[] = v.combatants.filter(c => c.side === 'party' && onMap.has(c.id))
      .map(c => ({ id: c.id, x: c.pos.x, y: c.pos.y, size: Math.max(1, c.sizeCells ?? 1), radius: Infinity }));
    if (!viewers.length) return new Set();
    try { return engineSightReadOnly(v.battlefield, viewers, sightZonesOf(v.zones), sightTargetsOf(v.combatants), { cachedOnly }); }
    catch { return null; }
  }

  const ago = (at: number | null | undefined): number | null => (at == null ? null : Math.max(0, Date.now() - at));
  const sq = (m: ReadonlyMap<string, string>): string[] => [...m].map(([id, at]) => `${id.slice(0, 8)}@${at}`);

  function emit(a: FogAlarm): void {
    const fog = deps.fog();
    const pass = fog?.lastPass() ?? null;
    const truth = truthNow();
    const engine = engineAnswer(false);
    deps.track(a.kind, {
      ...a,
      painted: deps.painted().size,
      engineVisible: engine?.size ?? null,
      engineMissing: engine ? [...engine].filter(k => !deps.painted().has(k)).length : null,
      // 0.8.353 (T-FOG2): painted squares the engine does not see.
      paintedUnseen: engine ? [...deps.painted()].filter(k => !engine.has(k)).length : null,
      explored: deps.explored(),
      heroes: truth ? sq(truth.heroes) : [],
      passViewers: pass ? sq(pass.viewers) : [],
      passKind: pass?.kind ?? null,
      passSettled: pass?.settled ?? null,
      passAgoMs: ago(pass?.at),
      heldMs: ago(fog?.heldSince()),
      latch: deps.latchLive(),
      passReason: pass?.reason ?? null,
      foes: foesLine(),
      fogMode: deps.fogMode(),
      lastAction: recent[0]?.label ?? null,
      lastActionAgoMs: ago(recent[0]?.at),
      actions: recent.map(r => `${r.label} -${Math.round((Date.now() - r.at) / 100) / 10}s`),
      ...deps.extra(),
    });
  }

  const dog = createFogWatchdog({ emit });

  watch(deps.passes, () => {
    if (!deps.active()) return;
    const pass = deps.fog()?.lastPass();
    if (pass) dog.observe(pass, truthNow(), deps.explored(), deps.painted());
  });
  watch(deps.clock, () => {
    if (!deps.active()) { dog.reset(); return; }
    const pass = deps.fog()?.lastPass() ?? null;
    const truth = truthNow();
    dog.audit(pass, truth, deps.latchLive());
    ticks += 1;
    if (ticks % 5 !== 0 || !pass || !truth || !pass.settled || pass.kind !== 'engine' || deps.latchLive()) return;
    // The inputs agree (same squares, same doors and clouds): the painted set should be the engine's answer.
    const sameSquares = [...truth.heroes].every(([id, at]) => pass.viewers.get(id) === at);
    if (!sameSquares || pass.terrainKey !== truth.terrainKey) return;
    const engine = engineAnswer(true);
    // 0.8.353 (T-FOG2): the other direction too, when only the party saw for the pass (a lit token lights its own radius).
    if (engine) dog.compare(deps.painted(), engine, { judgeExtra: pass.viewers.size === truth.heroes.size });
  });

  // The last few things the person did.
  function note(ev: Event): void {
    try {
      const names = (deps.view()?.combatants ?? []).map(c => c.name);
      const pe = ev as PointerEvent;
      const onCanvas = (ev.target as { tagName?: string } | null)?.tagName?.toLowerCase() === 'canvas';
      const cell = onCanvas && typeof pe.clientX === 'number' ? deps.cellAt(pe.clientX, pe.clientY) : null;
      const label = uiActionLabel(ev as unknown as { type: string; key?: string; target?: unknown }, names, cell);
      if (!label) return;
      const now = Date.now();
      // A resize or a wheel arrives in bursts: one entry per burst.
      if (recent[0] && recent[0].label === label && (label === 'resize' || label.startsWith('wheel')) && now - recent[0].at < 1500) { recent[0].at = now; return; }
      recent.unshift({ label: deps.latchLive() && label.startsWith('map release') ? `${label} (stroke live)` : label, at: now });
      if (recent.length > RECENT) recent.length = RECENT;
    } catch { /* never in the way of a click */ }
  }
  const docEvents = ['pointerdown', 'pointerup', 'click', 'keydown', 'visibilitychange'] as const;
  const winEvents = ['resize', 'wheel', 'blur'] as const;
  if (typeof document !== 'undefined') for (const t of docEvents) document.addEventListener(t, note, { capture: true, passive: true });
  if (typeof window !== 'undefined') for (const t of winEvents) window.addEventListener(t, note, { capture: true, passive: true });
  onUnmounted(() => {
    if (typeof document !== 'undefined') for (const t of docEvents) document.removeEventListener(t, note, { capture: true });
    if (typeof window !== 'undefined') for (const t of winEvents) window.removeEventListener(t, note, { capture: true });
  });

  /** 0.8.367 (lane N): the foes of the seat's view against the tokens the map draws. */
  function foesLine(): string {
    const v = deps.view();
    if (!v || !deps.foeDrawn) return '';
    const foes = v.combatants.filter(c => c.side === 'enemy' && c.kind !== 'object' && c.wound !== 'dead');
    return foesDrawnText(foes, deps.foeDrawn);
  }

  /** The run screen's Report: one line on what the map shaded and what the engine sees, for the next "lost vision". */
  function reportLine(): string {
    try {
      const v = deps.view();
      if (!deps.active() || !v) return '';
      const fog = deps.fog();
      const pass = fog?.lastPass() ?? null;
      const truth = truthNow();
      const engine = engineAnswer(false);
      const painted = deps.painted();
      const missing = engine ? [...engine].filter(k => !painted.has(k)).length : null;
      // 0.8.353 (T-FOG2): and the squares lit that the engine does not see (a wall's far side).
      const unseen = engine ? [...painted].filter(k => !engine.has(k)).length : null;
      const nameOf = (id: string): string => v.combatants.find(c => c.id === id)?.name ?? id.slice(0, 6);
      const heroes = truth ? [...truth.heroes].map(([id, at]) => {
        const seen = pass?.viewers.get(id);
        return `${nameOf(id)} ${at}${seen === undefined ? ' (not seeing)' : seen !== at ? ` (seen from ${seen})` : ''}`;
      }).join(', ') : '?';
      const act = recent[0] ? `${recent[0].label} ${Math.round((Date.now() - recent[0].at) / 1000)}s ago` : 'none';
      const held = fog?.heldSince();
      const foes = foesLine();
      return `Sight: ${painted.size} lit${engine ? ` / engine ${engine.size}${missing ? ` (${missing} dark)` : ''}${unseen ? ` (${unseen} lit unseen)` : ''}` : ''}`
        + ` · ${heroes} · shaded ${pass ? `${Math.round((Date.now() - pass.at) / 1000)}s ago${pass.settled ? '' : ' (tracing)'}${pass.reason ? ` (${pass.reason})` : ''}` : 'never'}`
        + `${foes ? ` · ${foes}` : ''}`
        + `${held != null ? ` · held by a stroke ${Math.round((Date.now() - held) / 1000)}s` : ''}`
        + ` · last action: ${act}`;
    } catch { return ''; }
  }

  return { reportLine, recent: (): readonly UiAction[] => recent, stats: () => dog.stats() };
}
