/**
 * useDice3D — physical 3D dice that land on the numbers we already
 * rolled (a user's wave 3).
 *
 * The math engine stays authoritative: every animation uses
 * dice-box-threejs's predetermined-outcome notation ("2d20@18,4"), so
 * the tumble is theater and the total is exactly what the engine said.
 * The overlay never blocks input (pointer-events: none), animations are
 * capped by a hard timeout, and everything is lazily loaded so tables
 * that keep 3D dice off pay nothing.
 *
 * Singleton: one canvas, one physics world, one animation at a time
 * (queued, with a small cap so a burst of rolls doesn't backlog).
 */

import { onScopeDispose } from 'vue';
import { colorsetFor, dice3dEnabled, quickDiceEnabled, type DiceColorset } from '../data/diceThemes.js';
import type { RollResult } from './useDice.js';

const SUPPORTED_SIDES = new Set([4, 6, 8, 10, 12, 20, 100]);
const ANIMATION_TIMEOUT_MS = 5000;
/** How long settled dice (and their result card) stay on screen before
 *  the table clears for the next roll (the maintainer: "they disappear very
 *  fast — the animation ends RIGHT as the die is about to settle"). */
const LINGER_MS = 3000;
const MAX_PENDING = 3;

/** Result card shown as the dice settle. A line may carry its own tone
 *  (color the per-target hit/miss readout, green vs red). */
export interface DiceCard {
  title: string;
  lines?: Array<string | { text: string; tone?: 'hit' | 'miss' }>;
  /** 'hit' = green accent, 'miss' = red, default gold. */
  tone?: 'hit' | 'miss' | 'info';
}

let box: { roll: (n: string) => Promise<unknown>; updateConfig: (c: Record<string, unknown>) => Promise<void> | void; clearDice?: () => void } | null = null;
let boxInit: Promise<boolean> | null = null;
let container: HTMLDivElement | null = null;
let lastColorsetName = '';
/** Animations run strictly one at a time — a new roll() wipes the table,
 *  which is exactly how the attack dice were vanishing at the moment of
 *  settling when the damage roll arrived right behind them. */
let chain: Promise<void> = Promise.resolve();
let pending = 0;

function ensureContainer(): HTMLDivElement {
  if (container && document.body.contains(container)) return container;
  container = document.createElement('div');
  container.id = 'dice3d-overlay';
  // Centered arena capped at ~1200px — on an ultrawide the physics box
  // spanned the whole screen, so dice roamed for ages before settling.
  // A tighter table settles faster and keeps dice near the action.
  Object.assign(container.style, {
    position: 'fixed', top: '0', bottom: '0', left: '50%',
    width: 'min(100vw, 1200px)', transform: 'translateX(-50%)',
    zIndex: '3500', pointerEvents: 'none', visibility: 'hidden',
  } as CSSStyleDeclaration);
  document.body.appendChild(container);
  return container;
}

async function ensureBox(): Promise<boolean> {
  if (box) return true;
  if (!boxInit) {
    boxInit = (async () => {
      try {
        ensureContainer();
        const mod = await import('@3d-dice/dice-box-threejs');
        const DiceBox = (mod as { default: new (sel: string, cfg: Record<string, unknown>) => NonNullable<typeof box> }).default;
        const b = new DiceBox('#dice3d-overlay', {
          theme_customColorset: colorsetFor(null),
          theme_surface: 'green-felt',
          sounds: false,
          shadows: true,
          light_intensity: 0.9,
          gravity_multiplier: 400,
          baseScale: 100,
          strength: 2,
        });
        await (b as unknown as { initialize: () => Promise<void> }).initialize();
        box = b;
        return true;
      } catch (e) {
        console.warn('3D dice unavailable:', e);
        return false;
      }
    })();
  }
  return boxInit;
}

/** "2d20@18,4+1d8@5" — predetermined groups from an expression's dice. */
export function predeterminedNotation(groups: Array<{ sides: number; values: number[] }>): string | null {
  const parts = groups
    .filter(g => SUPPORTED_SIDES.has(g.sides) && g.values.length > 0 && g.values.length <= 20)
    .map(g => `${g.values.length}d${g.sides}@${g.values.join(',')}`);
  return parts.length > 0 ? parts.join('+') : null;
}

/** Groups from a live RollResult (local rolls). */
export function groupsFromRollResult(roll: RollResult): Array<{ sides: number; values: number[] }> {
  return roll.groups.map(g => ({ sides: g.sides, values: g.dice.map(d => (d as { value: number }).value) }));
}

/** Groups from a synced dice-log doc: re-parse the expression's dice
 *  terms and deal the flat results back out in order. */
export function groupsFromExpression(expression: string, results: number[]): Array<{ sides: number; values: number[] }> {
  const groups: Array<{ sides: number; values: number[] }> = [];
  let idx = 0;
  const re = /(\d*)d(\d+)/gi;
  for (let m; (m = re.exec(expression)); ) {
    const qty = Math.max(1, parseInt(m[1] || '1', 10));
    const sides = parseInt(m[2], 10);
    const values = results.slice(idx, idx + qty);
    idx += qty;
    if (values.length === qty) groups.push({ sides, values });
  }
  return groups;
}

export interface DiceAnimationOptions {
  damageType?: string | null;
  isCritical?: boolean;
  card?: DiceCard;
  signal?: AbortSignal;
}

/** Capture the caller's scope before any awaits. Even late continuations
 *  keep this aborted signal, while other mounted callers remain independent. */
export function useDice3D() {
  const controller = new AbortController();
  onScopeDispose(() => controller.abort());
  return (groups: Parameters<typeof animate3D>[0], opts: Omit<DiceAnimationOptions, 'signal'> = {}) =>
    animate3D(groups, { ...opts, signal: controller.signal });
}

/** Tumble dice that land on the given values, then LINGER with a
 *  floating result caption before the table clears. Rolls queue strictly
 *  one at a time so an attack's dice survive their settle even when the
 *  damage roll arrives right behind them. Resolves when this roll's
 *  linger completes. No-op when 3D dice are off. */
export function animate3D(
  groups: Array<{ sides: number; values: number[] }>,
  opts: DiceAnimationOptions = {},
): Promise<void> {
  if (opts.signal?.aborted || !dice3dEnabled()) return Promise.resolve();
  const notation = predeterminedNotation(groups);
  if (!notation || pending >= MAX_PENDING) return Promise.resolve();
  pending++;
  let counted = true;
  let active = false;
  let rolled = false;
  let cardEl: HTMLDivElement | null = null;
  let clearFlourish: (() => void) | undefined;
  const timers: Array<ReturnType<typeof setTimeout>> = [];
  const delay = (ms: number) => new Promise<void>(resolve => {
    timers.push(setTimeout(resolve, ms));
  });
  const release = () => {
    if (counted) { counted = false; pending--; }
  };
  const clear = () => {
    timers.forEach(clearTimeout);
    cardEl?.remove();
    clearFlourish?.();
    if (active) {
      if (container) container.style.visibility = 'hidden';
      if (rolled) {
        rolled = false;
        try { box?.clearDice?.(); } catch (e) { console.warn('3D dice cleanup failed:', e); }
      }
    }
  };
  let cancel!: () => void;
  const cancelled = new Promise<void>(resolve => { cancel = resolve; });
  const abort = () => {
    cancel();
    release(); // Cancelled queued jobs must not consume the burst allowance.
    clear(); // Stop the current physics animation immediately, even if roll never resolves.
  };
  opts.signal?.addEventListener('abort', abort, { once: true });
  const run = chain.then(async () => {
    try {
      if (opts.signal?.aborted) return;
      active = true;
      // Initialization/configuration mutate the shared box: let them finish
      // before the next owner uses it, but never roll after cancellation.
      if (!(await ensureBox()) || !box || opts.signal?.aborted) return;
      const colorset: DiceColorset = colorsetFor(opts.damageType);
      if (colorset.name !== lastColorsetName) {
        await box.updateConfig({ theme_customColorset: colorset });
        lastColorsetName = colorset.name;
      }
      if (opts.signal?.aborted) return;
      ensureContainer().style.visibility = 'visible';
      const quick = quickDiceEnabled();
      rolled = true;
      await Promise.race([box.roll(notation), delay(quick ? 2200 : ANIMATION_TIMEOUT_MS), cancelled]);
      if (opts.signal?.aborted) return;
      if (opts.isCritical) clearFlourish = critFlourish();
      cardEl = opts.card ? showCard(opts.card) : null;
      await Promise.race([
        delay(quick ? (pending > 1 ? 600 : 1200) : (pending > 1 ? 1300 : LINGER_MS)),
        cancelled,
      ]);
    } catch (e) {
      console.warn('3D dice roll failed:', e);
    } finally {
      opts.signal?.removeEventListener('abort', abort);
      clear();
      active = false;
      release();
    }
  });
  chain = run;
  // Queued callers also settle immediately, so their continuations can exit.
  return Promise.race([run, cancelled]);
}

/** Floating result caption near the dice — a readout, not a modal:
 *  pointer-transparent, auto-fading, one big number and a line of
 *  context so the result is legible the moment the dice settle. */
function showCard(card: DiceCard): HTMLDivElement {
  const host = ensureContainer();
  const el = document.createElement('div');
  const tone = card.tone === 'hit' ? '#5bbd72' : card.tone === 'miss' ? '#e05252' : '#c4a35a';
  Object.assign(el.style, {
    position: 'absolute', left: '50%', bottom: '18%', transform: 'translateX(-50%) translateY(6px)',
    background: 'rgba(12, 12, 16, 0.88)', border: `1px solid ${tone}`,
    borderRadius: '8px', padding: '8px 18px', textAlign: 'center',
    color: '#e8e8e8', fontFamily: 'inherit', pointerEvents: 'none',
    opacity: '0', transition: 'opacity 200ms ease, transform 200ms ease',
    maxWidth: '70vw', boxShadow: '0 4px 18px rgba(0,0,0,0.5)',
  } as Partial<CSSStyleDeclaration>);
  const title = document.createElement('div');
  Object.assign(title.style, { fontSize: '22px', fontWeight: '800', color: tone } as Partial<CSSStyleDeclaration>);
  title.textContent = card.title;
  el.appendChild(title);
  for (const line of card.lines ?? []) {
    const ln = document.createElement('div');
    const lineTone = typeof line === 'string' ? undefined
      : line.tone === 'hit' ? '#5bbd72' : line.tone === 'miss' ? '#e05252' : undefined;
    Object.assign(ln.style, { fontSize: '12.5px', color: lineTone ?? '#bdbdbd', marginTop: '2px' } as Partial<CSSStyleDeclaration>);
    ln.textContent = typeof line === 'string' ? line : line.text;
    el.appendChild(ln);
  }
  host.appendChild(el);
  requestAnimationFrame(() => {
    el.style.opacity = '1';
    el.style.transform = 'translateX(-50%) translateY(0)';
  });
  return el;
}

/** Golden screen-edge pulse on a natural 20 — cheap, no assets. */
function critFlourish(): () => void {
  const el = document.createElement('div');
  Object.assign(el.style, {
    position: 'fixed', inset: '0', zIndex: '3499', pointerEvents: 'none',
    boxShadow: 'inset 0 0 120px 30px rgba(255, 208, 66, 0.55)',
    opacity: '0', transition: 'opacity 260ms ease',
  } as CSSStyleDeclaration);
  document.body.appendChild(el);
  const frame = requestAnimationFrame(() => { el.style.opacity = '1'; });
  const fade = setTimeout(() => { el.style.opacity = '0'; }, 700);
  const remove = setTimeout(() => el.remove(), 1100);
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(fade);
    clearTimeout(remove);
    el.remove();
  };
}
