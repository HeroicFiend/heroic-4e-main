import { Container, Graphics, Text, Ticker } from 'pixi.js';
import { textStroke } from '../textStroke.js';
import { STREAK_MAX_S, SWING_REACH_S, growSeconds, streakSeconds, type GridBox } from './attackEffects.js';

/**
 * FxSystem — transient combat "juice" on the VTT: floating damage/heal
 * numbers, hit flash + impact shake, miss whiffs, smooth token movement
 * lerps, the active-turn spotlight, and crit/fumble bursts.
 *
 * Same infrastructure discipline as WeatherSystem: rides the shared app
 * ticker (crash-guarded so one bad effect can't take down the render
 * loop), three modes — 'on', 'reduced' (prefers-reduced-motion: numbers
 * fade in place, no shake/lerp/pulse/burst), 'off' (nothing renders,
 * ticks idle).
 *
 * CRITICAL CONSTRAINT: a token's container can be destroyed and rebuilt
 * whenever what it shows changes (rebuildTokens; 0.8.363 keeps an unchanged
 * one), so effects NEVER hold a Container
 * reference across frames. Everything resolves by token id each tick via
 * the resolvers the engine installs, and tolerates a missing/destroyed
 * container mid-effect.
 */

export type FxMode = 'on' | 'reduced' | 'off';

export type FloatKind = 'damage' | 'heal' | 'temp' | 'miss' | 'info';

interface TokenRect { x: number; y: number; size: number } // world px, square

interface Resolvers {
  getTokenContainer: (id: string) => Container | undefined;
  getTokenRect: (id: string) => TokenRect | undefined;
}

// ── Effect state records ────────────────────────────────────────────────────

interface FloatFx {
  node: Text;
  x: number; y: number;     // spawn point (world px)
  drift: number;            // total upward drift px ('reduced' = 0)
  jitterX: number;
  t: number; dur: number;
}

interface FlashFx {
  node: Graphics;
  tokenId: string;
  color: number;
  t: number; dur: number;
}

interface ShakeFx {
  tokenId: string;
  magnitude: number;        // px
  t: number; dur: number;
}

interface LerpFx {
  tokenId: string;
  fromX: number; fromY: number;
  toX: number; toY: number;
  t: number; dur: number;
}

interface BurstParticle {
  node: Graphics;
  vx: number; vy: number;
  t: number; dur: number;
}

/** 0.8.312: a ring that swells out from the ATTACKER's token as an attack is declared — the eye
 *  finds who is acting before the dice land on the target. */
interface PulseFx {
  node: Graphics;
  tokenId: string;
  color: number;
  t: number; dur: number;
}

/** 0.8.367 (lane P, cPqkTY5A): an attack's travel or area shape — a melee swing, a ranged streak, a burst's
 *  ring, a blast's cone, a wall's squares (recipes in attackEffects.ts). Geometry is fixed in world px when it starts
 *  (an attack is over in well under a second); the Graphics comes from the pool and goes back to it. */
interface ShapeFx {
  node: Graphics;
  kind: 'swing' | 'streak' | 'ring' | 'cone' | 'wall';
  color: number;
  t: number; dur: number;
  /** When the shape reaches its targets (s): the streak's travel, the swing's contact, the ring's full size. */
  reachAt: number;
  ax: number; ay: number; bx: number; by: number;
  r0: number; r1: number;
  a0: number; a1: number;
  cells?: Array<{ x: number; y: number }>;
}

const FLOAT_STYLE: Record<FloatKind, { fill: number; stroke: number }> = {
  damage: { fill: 0xff5544, stroke: 0x330000 },
  heal:   { fill: 0x4ade80, stroke: 0x00331a },
  temp:   { fill: 0x60c8ff, stroke: 0x002233 },
  miss:   { fill: 0xbbbbbb, stroke: 0x222222 },
  info:   { fill: 0xffd88a, stroke: 0x332200 },
};

const MAX_FLOATS = 40;
const MAX_PARTICLES = 120;
/** 0.8.367: at most this many attack shapes at once — a 10-target burst is one ring; a flurry of streaks past the cap
 *  ends the oldest early. */
export const MAX_SHAPES = 16;
/** 0.8.367 (lane P): the longest a damage number waits for its attack's shape to START toward the token on a seat where
 *  the token's new hit points arrived first (another seat) — the longest any shape takes to reach (a far streak). */
export const SHAPE_WAIT_S = STREAK_MAX_S;
/** Spare Graphics kept for reuse (flashes, pulses, shapes). */
const POOL_MAX = 160;

function easeOutCubic(t: number): number { return 1 - Math.pow(1 - t, 3); }
function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

export class FxSystem {
  /** Below tokenLayer: spotlight ring. */
  private under: Container;
  /** Above tokens + weather, below UI: numbers, flashes, bursts. */
  private over: Container;
  private cellSize: number;

  private mode: FxMode = 'on';
  private resolvers: Resolvers | null = null;

  private floats: FloatFx[] = [];
  private flashes: FlashFx[] = [];
  private shakes: ShakeFx[] = [];
  private lerps: LerpFx[] = [];
  private particles: BurstParticle[] = [];
  private pulses: PulseFx[] = [];
  private shapes: ShapeFx[] = [];
  /** 0.8.367: Graphics returned by ended effects, cleared and hidden, for the next one (no allocation per hit). */
  private pool: Graphics[] = [];
  private graphicsMade = 0;
  private graphicsReused = 0;
  /** 0.8.367: a token a shape is travelling to → the clock time it arrives. Its impact (flash, sparks, "miss", the
   *  damage number) waits until then (`deferred`), so the hit lands when the streak or the ring gets there. */
  private inbound = new Map<string, number>();
  private deferred: Array<{ at: number; run: () => void }> = [];
  /** 0.8.367 (lane P): damage numbers waiting for a shape that has not started yet (`floatTextOverToken` awaitShape) —
   *  each until `until` at most; if a shape starts toward the token meanwhile, the number lands with it. */
  private awaiting: Array<{ tokenId: string; until: number; run: () => void }> = [];

  /** Recent float spawn counts per token — stacks get x-jitter so three
   *  simultaneous hits don't overprint into one unreadable blob. */
  private recentFloats = new Map<string, { count: number; at: number }>();
  private clock = 0;

  // Active-turn spotlight
  private spotlightTokenId: string | null = null;
  private spotlightG: Graphics | null = null;
  private spotlightPhase = 0;

  private ticker: Ticker | null = null;
  private tickerFn: ((t: Ticker) => void) | null = null;

  constructor(layers: { under: Container; over: Container }, cellSize: number) {
    this.under = layers.under;
    this.over = layers.over;
    this.cellSize = cellSize;
  }

  setCellSize(cs: number): void { this.cellSize = cs; }
  setResolvers(r: Resolvers): void { this.resolvers = r; }

  attachTicker(ticker: Ticker): void {
    if (this.tickerFn) return;
    this.ticker = ticker;
    // Crash-guard: an exception thrown from a ticker callback would stop
    // the whole render loop (same rule as WeatherSystem).
    this.tickerFn = (t: Ticker) => {
      try { this.update(t.deltaMS / 1000); } catch { /* never sink the ticker */ }
    };
    ticker.add(this.tickerFn);
  }

  destroy(): void {
    if (this.ticker && this.tickerFn) this.ticker.remove(this.tickerFn);
    this.tickerFn = null; this.ticker = null;
    for (const f of this.floats) f.node.destroy();
    for (const f of this.flashes) f.node.destroy();
    for (const p of this.particles) p.node.destroy();
    for (const p of this.pulses) p.node.destroy();
    for (const sh of this.shapes) sh.node.destroy();
    for (const g of this.pool) g.destroy();
    this.floats = []; this.flashes = []; this.particles = []; this.pulses = []; this.shapes = []; this.pool = [];
    this.shakes = []; this.lerps = []; this.inbound.clear(); this.deferred = []; this.awaiting = [];
    this.spotlightG?.destroy(); this.spotlightG = null;
  }

  setMode(mode: FxMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.under.visible = this.over.visible = mode !== 'off';
    if (mode !== 'on') {
      // Motion effects stop dead; parked positions are restored so no
      // token is stranded mid-shake/mid-lerp.
      for (const l of this.lerps) this.settleLerp(l);
      for (const s of this.shakes) this.settleShake(s);
      this.shakes = []; this.lerps = [];
      for (const p of this.particles) this.release(p.node);
      this.particles = [];
      // 0.8.367: travel and growing shapes are motion — they stop; an impact that was waiting for one plays now
      // (Reduced) or never (Off).
      for (const sh of this.shapes) this.release(sh.node);
      this.shapes = [];
      this.inbound.clear();
      const waiting = [...this.deferred, ...this.awaiting]; this.deferred = []; this.awaiting = [];
      if (mode === 'reduced') for (const d of waiting) { try { d.run(); } catch { /* effects only */ } }
    }
    if (mode === 'off') {
      for (const f of this.floats) f.node.destroy();
      for (const f of this.flashes) this.release(f.node);
      for (const p of this.pulses) this.release(p.node);
      this.floats = []; this.flashes = []; this.pulses = [];
    }
  }

  getMode(): FxMode { return this.mode; }

  /** 0.8.363: what is on screen right now, by token — for a probe (the DEV hook) and nothing else. */
  activeCounts(): { floats: number; flashes: string[]; pulses: string[]; particles: number; shapes: string[]; waiting: number; graphics: { made: number; reused: number; pooled: number } } {
    return {
      floats: this.floats.length, flashes: this.flashes.map(f => f.tokenId), pulses: this.pulses.map(p => p.tokenId), particles: this.particles.length,
      shapes: this.shapes.map(s => s.kind), waiting: this.deferred.length + this.awaiting.length,
      graphics: { made: this.graphicsMade, reused: this.graphicsReused, pooled: this.pool.length },
    };
  }

  // ── 0.8.367: Graphics reuse and impacts that wait for their shape ───────────

  private take(blend: 'add' | 'normal' = 'normal'): Graphics {
    let g = this.pool.pop();
    while (g && g.destroyed) g = this.pool.pop();
    if (g) { this.graphicsReused++; } else { g = new Graphics(); this.graphicsMade++; this.over.addChild(g); }
    g.clear();
    g.visible = true;
    g.alpha = 1;
    g.blendMode = blend;
    g.position.set(0, 0);
    g.scale.set(1);
    return g;
  }
  private release(g: Graphics): void {
    if (g.destroyed) return;
    if (this.pool.length >= POOL_MAX) { g.destroy(); return; }
    g.clear();
    g.visible = false;
    this.pool.push(g);
  }
  /** A shape is on its way to these tokens: their impact waits `seconds`. */
  private markInbound(ids: readonly string[], seconds: number): void {
    const at = this.clock + seconds;
    for (const id of ids) this.inbound.set(id, Math.max(this.inbound.get(id) ?? 0, at));
  }
  /** Hold an impact on a token a shape has not reached yet; true = held (it runs on arrival). */
  private holdForInbound(tokenId: string, run: () => void): boolean {
    const at = this.inbound.get(tokenId);
    if (at == null) return false;
    if (at <= this.clock) { this.inbound.delete(tokenId); return false; }
    this.deferred.push({ at, run });
    return true;
  }
  private centreOf(tokenId: string): { x: number; y: number; size: number } | null {
    const r = this.resolvers?.getTokenRect(tokenId);
    return r ? { x: r.x + r.size / 2, y: r.y + r.size / 2, size: r.size } : null;
  }
  private addShape(sh: Omit<ShapeFx, 'node' | 't'>): void {
    while (this.shapes.length >= MAX_SHAPES) {
      const old = this.shapes.shift();
      if (old) this.release(old.node);
    }
    this.shapes.push({ ...sh, node: this.take(), t: 0 });
  }

  /** LoS gate: when set, token-targeted fx (floats, flashes, bursts,
   *  spotlight) are skipped for tokens the viewer can't currently see —
   *  damage numbers were narrating invisible fights through player-view
   *  fog (week-1 playtest). */
  private losGate: ((tokenId: string) => boolean) | null = null;
  setLosGate(gate: ((tokenId: string) => boolean) | null): void {
    this.losGate = gate;
  }
  private gateAllows(tokenId: string): boolean {
    return !this.losGate || this.losGate(tokenId);
  }

  // ── Public effect API (called from the engine / VttPage) ─────────────────

  /** Floating number/text over a token. kind picks color + motion.
   *  0.8.367 (lane P): `awaitShape` — a number that may have come before its attack's shape (another seat: the token's
   *  new hit points arrive before the log row or broadcast that draws the shape). In 'on' only, it waits up to
   *  SHAPE_WAIT_S for a shape to start toward the token, then lands with that shape (as on the seat that attacked) or,
   *  if none starts, on its own. Reduced and Off never hold it. */
  floatTextOverToken(tokenId: string, text: string, kind: FloatKind, opts?: { awaitShape?: boolean }): void {
    if (this.mode === 'off' || !this.gateAllows(tokenId)) return;
    if (this.holdForInbound(tokenId, () => this.floatTextOverToken(tokenId, text, kind))) return;
    if (opts?.awaitShape && this.mode === 'on') {
      this.awaiting.push({ tokenId, until: this.clock + SHAPE_WAIT_S, run: () => this.spawnOverToken(tokenId, text, kind) });
      return;
    }
    this.spawnOverToken(tokenId, text, kind);
  }
  private spawnOverToken(tokenId: string, text: string, kind: FloatKind): void {
    if (this.mode === 'off' || !this.gateAllows(tokenId)) return;
    const rect = this.resolvers?.getTokenRect(tokenId);
    if (!rect) return;
    this.spawnFloat(rect.x + rect.size / 2, rect.y + rect.size * 0.22, text, kind, tokenId);
  }

  /** Floating text at an arbitrary world point (zone damage on a cell…). */
  floatTextAt(worldX: number, worldY: number, text: string, kind: FloatKind): void {
    if (this.mode === 'off') return;
    this.spawnFloat(worldX, worldY, text, kind, `${Math.round(worldX)},${Math.round(worldY)}`);
  }

  /** Hit feedback: overlay flash on the token + impact shake.
   *  kind 'hit' = white-red pop; 'crit' adds a burst; 'miss' = no flash,
   *  a gray MISS whiff instead (callers usually pair these with a
   *  floatTextOverToken for the number itself). */
  hitFlash(tokenId: string, opts?: { color?: number; shake?: boolean }): void {
    if (this.mode === 'off' || !this.gateAllows(tokenId)) return;
    if (this.holdForInbound(tokenId, () => this.hitFlash(tokenId, opts))) return;
    const rect = this.resolvers?.getTokenRect(tokenId);
    if (!rect) return;
    const g = this.take();
    g.rect(rect.x + 1, rect.y + 1, rect.size - 2, rect.size - 2)
      .fill({ color: opts?.color ?? 0xffffff });
    g.alpha = 0;
    this.flashes.push({ node: g, tokenId, color: opts?.color ?? 0xffffff, t: 0, dur: this.mode === 'reduced' ? 0.18 : 0.28 });
    if (opts?.shake !== false && this.mode === 'on') {
      // One shake per token at a time — a flurry re-triggers, not stacks.
      this.shakes = this.shakes.filter(s => {
        if (s.tokenId !== tokenId) return true;
        this.settleShake(s); return false;
      });
      this.shakes.push({ tokenId, magnitude: Math.max(3, this.cellSize * 0.07), t: 0, dur: 0.24 });
    }
  }

  /** 0.8.312 ("a little glow when a character attacks"): a ring swells out from the attacker's
   *  token and fades — the declaration read, before the target's flash. `reduced` shows a shorter, smaller ring;
   *  `off` nothing. One pulse per token at a time (a flurry re-triggers, not stacks). */
  attackPulse(tokenId: string, opts?: { color?: number }): void {
    if (this.mode === 'off' || !this.gateAllows(tokenId)) return;
    const rect = this.resolvers?.getTokenRect(tokenId);
    if (!rect) return;
    this.pulses = this.pulses.filter(p => { if (p.tokenId !== tokenId) return true; this.release(p.node); return false; });
    const g = this.take('add');
    this.pulses.push({ node: g, tokenId, color: opts?.color ?? 0xffd34d, t: 0, dur: this.mode === 'reduced' ? 0.3 : 0.55 });
  }

  /** Crit / fumble particle burst over a token. */
  burst(tokenId: string, kind: 'crit' | 'fumble'): void {
    if (this.mode !== 'on' || !this.gateAllows(tokenId)) return;   // bursts are pure flourish
    if (this.holdForInbound(tokenId, () => this.burst(tokenId, kind))) return;
    const rect = this.resolvers?.getTokenRect(tokenId);
    if (!rect || this.particles.length > MAX_PARTICLES - 16) return;
    const cx = rect.x + rect.size / 2, cy = rect.y + rect.size / 2;
    const n = kind === 'crit' ? 14 : 8;
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 * i) / n + Math.random() * 0.5;
      const sp = kind === 'crit'
        ? this.cellSize * (1.4 + Math.random() * 1.2)
        : this.cellSize * (0.4 + Math.random() * 0.4);
      const g = this.take(kind === 'crit' ? 'add' : 'normal');
      if (kind === 'crit') {
        g.circle(0, 0, Math.max(2, this.cellSize * 0.045)).fill({ color: 0xffd34d });
      } else {
        g.circle(0, 0, Math.max(2.5, this.cellSize * 0.06)).fill({ color: 0x888888, alpha: 0.8 });
      }
      g.position.set(cx, cy);
      this.particles.push({
        node: g,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - (kind === 'fumble' ? -this.cellSize * 0.3 : this.cellSize * 0.5),
        t: 0,
        dur: kind === 'crit' ? 0.65 : 0.5,
      });
    }
  }

  // ── 0.8.367 (lane P, cPqkTY5A): attack shapes — 'on' only (Reduced is the impact alone), behind the LoS gate ──

  /** A melee swing: a short arc across the target on the attacker's side. */
  attackSwing(fromId: string, toId: string, color: number): void {
    if (this.mode !== 'on' || !this.gateAllows(fromId) || !this.gateAllows(toId)) return;
    const a = this.centreOf(fromId), b = this.centreOf(toId);
    if (!a || !b) return;
    const mid = Math.atan2(a.y - b.y, a.x - b.x);
    this.addShape({ kind: 'swing', color, dur: 0.26, reachAt: SWING_REACH_S, ax: a.x, ay: a.y, bx: b.x, by: b.y,
      r0: 0, r1: b.size * 0.62, a0: mid - 1.25, a1: mid + 1.25 });
    this.markInbound([toId], SWING_REACH_S);
  }

  /** A ranged streak: travels from the attacker to the target; farther = longer, within a cap (streakSeconds). */
  attackStreak(fromId: string, toId: string, color: number): void {
    if (this.mode !== 'on' || !this.gateAllows(fromId) || !this.gateAllows(toId)) return;
    const a = this.centreOf(fromId), b = this.centreOf(toId);
    if (!a || !b) return;
    const squares = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) / this.cellSize;
    const travel = streakSeconds(squares);
    this.addShape({ kind: 'streak', color, dur: travel + 0.16, reachAt: travel, ax: a.x, ay: a.y, bx: b.x, by: b.y, r0: 0, r1: 0, a0: 0, a1: 0 });
    this.markInbound([toId], travel);
  }

  /** A burst: a ring that grows from the attacker (close burst `size` squares beyond its own) or from a template box's
   *  centre (area burst) out over the squares. */
  attackRing(at: { tokenId: string; size: number } | { box: GridBox }, color: number, reach: string[]): void {
    if (this.mode !== 'on') return;
    const cs = this.cellSize;
    let cx: number, cy: number, r0: number, r1: number, across: number;
    if ('tokenId' in at) {
      if (!this.gateAllows(at.tokenId)) return;
      const a = this.centreOf(at.tokenId);
      if (!a) return;
      cx = a.x; cy = a.y; r0 = a.size * 0.5; r1 = a.size / 2 + at.size * cs; across = at.size * 2 + a.size / cs;
    } else {
      cx = (at.box.x + at.box.w / 2) * cs; cy = (at.box.y + at.box.h / 2) * cs;
      across = Math.max(at.box.w, at.box.h); r0 = cs * 0.3; r1 = (across / 2) * cs;
    }
    const grow = growSeconds(across);
    this.addShape({ kind: 'ring', color, dur: grow + 0.2, reachAt: grow, ax: cx, ay: cy, bx: cx, by: cy, r0, r1, a0: 0, a1: 0 });
    this.markInbound(reach.filter(id => this.gateAllows(id)), grow * 0.8);
  }

  /** A blast: a cone that opens from the attacker over the template's box. */
  attackCone(fromId: string, toward: { box: GridBox }, color: number, reach: string[]): void {
    if (this.mode !== 'on' || !this.gateAllows(fromId)) return;
    const a = this.centreOf(fromId);
    if (!a) return;
    const cs = this.cellSize, b = toward.box;
    const corners = [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(([x, y]) => ({ x: x * cs, y: y * cs }));
    const dir = Math.atan2((b.y + b.h / 2) * cs - a.y, (b.x + b.w / 2) * cs - a.x);
    let lo = 0, hi = 0, far = 0;
    for (const c of corners) {
      let d = Math.atan2(c.y - a.y, c.x - a.x) - dir;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      lo = Math.min(lo, d); hi = Math.max(hi, d);
      far = Math.max(far, Math.hypot(c.x - a.x, c.y - a.y));
    }
    if (hi - lo < 0.4) { const m = (hi + lo) / 2; lo = m - 0.2; hi = m + 0.2; }
    const grow = growSeconds(Math.max(b.w, b.h));
    this.addShape({ kind: 'cone', color, dur: grow + 0.2, reachAt: grow, ax: a.x, ay: a.y, bx: a.x, by: a.y,
      r0: a.size * 0.45, r1: far, a0: dir + lo, a1: dir + hi });
    this.markInbound(reach.filter(id => this.gateAllows(id)), grow * 0.8);
  }

  /** A wall: its squares light one after another, in the order they were laid. */
  attackWall(cells: Array<{ x: number; y: number }>, color: number, reach: string[]): void {
    if (this.mode !== 'on' || cells.length === 0) return;
    const grow = growSeconds(Math.min(10, cells.length));
    this.addShape({ kind: 'wall', color, dur: grow + 0.24, reachAt: grow, ax: 0, ay: 0, bx: 0, by: 0, r0: 0, r1: 0, a0: 0, a1: 0,
      cells: cells.map(c => ({ x: c.x * this.cellSize, y: c.y * this.cellSize })) });
    this.markInbound(reach.filter(id => this.gateAllows(id)), grow * 0.8);
  }

  /** Smooth token movement: the engine calls this right after a rebuild
   *  placed the (new) container at its destination; we walk it back to
   *  `from` and ease it in. No-op in reduced/off (containers stay put). */
  moveLerp(tokenId: string, from: { x: number; y: number }, to: { x: number; y: number }): void {
    if (this.mode !== 'on') return;
    const dx = to.x - from.x, dy = to.y - from.y;
    const cells = Math.max(Math.abs(dx), Math.abs(dy)) / this.cellSize;
    if (cells <= 0) return;
    // Teleport-scale jumps (map transitions, DM repositioning across the
    // map) should not glide: cap at 12 cells.
    if (cells > 12) return;
    // Replace any in-flight lerp for this token (double-move syncs).
    this.lerps = this.lerps.filter(l => l.tokenId !== tokenId);
    const dur = Math.min(0.32, 0.13 + 0.035 * cells);
    this.lerps.push({ tokenId, fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, t: 0, dur });
    const c = this.resolvers?.getTokenContainer(tokenId);
    if (c && !c.destroyed) c.position.set(from.x, from.y);
  }

  /** True if this token currently has an in-flight movement lerp. */
  hasLerp(tokenId: string): boolean {
    return this.lerps.some(l => l.tokenId === tokenId);
  }

  /** Active-turn spotlight: pulsing ring under the current combatant's
   *  token. Pass null to clear. */
  setSpotlight(tokenId: string | null): void {
    // The pulsing turn ring pinpoints an unseen monster's position through
    // player-view fog — gate it like the other token fx.
    this.spotlightTokenId = tokenId && !this.gateAllows(tokenId) ? null : tokenId;
    if (!this.spotlightTokenId && this.spotlightG) this.spotlightG.visible = false;
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private spawnFloat(x: number, y: number, text: string, kind: FloatKind, stackKey: string): void {
    if (this.floats.length >= MAX_FLOATS) {
      const old = this.floats.shift();
      old?.node.destroy();
    }
    // Stack jitter: same token hit multiple times inside 700ms fans out.
    const rec = this.recentFloats.get(stackKey);
    let stackIdx = 0;
    if (rec && this.clock - rec.at < 0.7) { stackIdx = rec.count; rec.count++; rec.at = this.clock; }
    else this.recentFloats.set(stackKey, { count: 1, at: this.clock });
    const jitterX = stackIdx === 0 ? 0 : (stackIdx % 2 === 1 ? 1 : -1) * Math.ceil(stackIdx / 2) * this.cellSize * 0.3;

    const style = FLOAT_STYLE[kind];
    const big = kind === 'damage' && Math.abs(parseInt(text, 10) || 0) >= 20;
    const node = new Text({
      text,
      style: {
        fontFamily: 'Arial',
        fontSize: Math.max(13, this.cellSize * (big ? 0.42 : kind === 'miss' ? 0.26 : 0.34)),
        fontWeight: 'bold',
        fontStyle: kind === 'miss' ? 'italic' : 'normal',
        fill: style.fill,
        stroke: textStroke(style.stroke, 3),
      },
    });
    node.anchor.set(0.5, 1);
    node.position.set(x + jitterX, y);
    node.alpha = 0;
    this.over.addChild(node);
    this.floats.push({
      node, x: x + jitterX, y,
      drift: this.mode === 'reduced' ? 0 : this.cellSize * (kind === 'miss' ? 0.5 : 0.85),
      jitterX,
      t: 0,
      // 0.8.363 (cPqkTY5A): an attack's damage number and "miss" are over in 0.7 s, so a round of attacks reads as a
      // quick beat; a heal or a note keeps its longer float. Reduced motion (no drift) fades in place for 1 s.
      dur: this.mode === 'reduced' ? 1.0 : (kind === 'damage' || kind === 'miss') ? 0.7 : big ? 1.15 : 0.95,
    });
  }

  private settleShake(s: ShakeFx): void {
    const c = this.resolvers?.getTokenContainer(s.tokenId);
    const rect = this.resolvers?.getTokenRect(s.tokenId);
    if (c && !c.destroyed && rect && !this.hasLerp(s.tokenId)) c.position.set(rect.x, rect.y);
  }

  private settleLerp(l: LerpFx): void {
    const c = this.resolvers?.getTokenContainer(l.tokenId);
    if (c && !c.destroyed) c.position.set(l.toX, l.toY);
  }

  private update(dt: number): void {
    if (this.mode === 'off' || dt <= 0) return;
    if (dt > 0.1) dt = 0.1;   // background-tab catch-up must not warp effects
    this.clock += dt;

    // 0.8.367: impacts that waited for their shape to arrive.
    if (this.deferred.length) {
      const due = this.deferred.filter(d => d.at <= this.clock);
      if (due.length) {
        this.deferred = this.deferred.filter(d => d.at > this.clock);
        for (const d of due) { try { d.run(); } catch { /* one effect never sinks the rest */ } }
      }
    }
    // 0.8.367 (lane P): a number waiting for a shape: a shape now travelling to its token takes it (it lands on
    // arrival); none by its time → it lands now.
    if (this.awaiting.length) {
      const keep: typeof this.awaiting = [];
      for (const w of this.awaiting) {
        const at = this.inbound.get(w.tokenId);
        if (at != null && at > this.clock) this.deferred.push({ at, run: w.run });
        else if (this.clock >= w.until) { try { w.run(); } catch { /* one effect never sinks the rest */ } }
        else keep.push(w);
      }
      this.awaiting = keep;
    }
    if (this.shapes.length) this.updateShapes(dt);

    // Floating text: pop in (first 15%), drift up, fade out (last 35%).
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i];
      f.t += dt;
      const p = f.t / f.dur;
      if (p >= 1) { f.node.destroy(); this.floats.splice(i, 1); continue; }
      f.node.alpha = p < 0.15 ? p / 0.15 : p > 0.65 ? (1 - p) / 0.35 : 1;
      const s = p < 0.12 ? 1.35 - (0.35 * p / 0.12) : 1;
      f.node.scale.set(s);
      f.node.position.set(f.x, f.y - easeOutCubic(p) * f.drift);
    }

    // Flashes: quick in, longer out; track the (possibly rebuilt) token.
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.t += dt;
      const p = f.t / f.dur;
      if (p >= 1) { this.release(f.node); this.flashes.splice(i, 1); continue; }
      const peak = this.mode === 'reduced' ? 0.28 : 0.55;
      f.node.alpha = (p < 0.3 ? p / 0.3 : (1 - p) / 0.7) * peak;
      // Re-rect each frame: the flash tracks the token even if it moves
      // or rebuilds mid-effect (rect is absolute world coords).
      const rect = this.resolvers?.getTokenRect(f.tokenId);
      if (rect) {
        f.node.clear();
        f.node.rect(rect.x + 1, rect.y + 1, rect.size - 2, rect.size - 2).fill({ color: f.color });
      }
    }

    // Movement lerps.
    for (let i = this.lerps.length - 1; i >= 0; i--) {
      const l = this.lerps[i];
      l.t += dt;
      const p = l.t / l.dur;
      const c = this.resolvers?.getTokenContainer(l.tokenId);
      if (p >= 1 || !c || c.destroyed) {
        if (c && !c.destroyed) c.position.set(l.toX, l.toY);
        this.lerps.splice(i, 1);
        continue;
      }
      const e = easeInOutQuad(p);
      c.position.set(l.fromX + (l.toX - l.fromX) * e, l.fromY + (l.toY - l.fromY) * e);
    }

    // Shakes (skipped while the same token lerps — lerp owns position).
    for (let i = this.shakes.length - 1; i >= 0; i--) {
      const s = this.shakes[i];
      s.t += dt;
      const p = s.t / s.dur;
      if (p >= 1) { this.settleShake(s); this.shakes.splice(i, 1); continue; }
      if (this.hasLerp(s.tokenId)) continue;
      const c = this.resolvers?.getTokenContainer(s.tokenId);
      const rect = this.resolvers?.getTokenRect(s.tokenId);
      if (!c || c.destroyed || !rect) continue;
      const decay = 1 - p;
      const m = s.magnitude * decay;
      c.position.set(
        rect.x + (Math.random() * 2 - 1) * m,
        rect.y + (Math.random() * 2 - 1) * m,
      );
    }

    // Burst particles: radial fling with gravity, fade.
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.t += dt;
      const k = p.t / p.dur;
      if (k >= 1) { this.release(p.node); this.particles.splice(i, 1); continue; }
      p.vy += this.cellSize * 4.5 * dt;   // gravity
      p.node.position.set(p.node.position.x + p.vx * dt, p.node.position.y + p.vy * dt);
      p.node.alpha = 1 - k;
      p.node.scale.set(1 - k * 0.5);
    }

    // Attacker pulses: a ring that swells from the token's edge and fades (tracks the token).
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i];
      p.t += dt;
      const k = p.t / p.dur;
      if (k >= 1) { this.release(p.node); this.pulses.splice(i, 1); continue; }
      const rect = this.resolvers?.getTokenRect(p.tokenId);
      const c = this.resolvers?.getTokenContainer(p.tokenId);
      if (!rect || !c || c.destroyed || !c.visible) { this.release(p.node); this.pulses.splice(i, 1); continue; }
      const cx = c.position.x + rect.size / 2;
      const cy = c.position.y + rect.size / 2;
      const grow = this.mode === 'reduced' ? 0.25 : 0.6;
      const r = rect.size * (0.55 + easeOutCubic(k) * grow);
      const width = Math.max(2, this.cellSize * (0.09 - k * 0.05));
      p.node.clear();
      p.node.circle(cx, cy, r).stroke({ color: p.color, width, alpha: (1 - k) * 0.9 });
      p.node.circle(cx, cy, r * 0.82).stroke({ color: p.color, width: Math.max(1, width * 0.5), alpha: (1 - k) * 0.4 });
    }

    // Spotlight ring under the active combatant.
    this.updateSpotlight(dt);

    // GC the stack-jitter map occasionally.
    if (this.recentFloats.size > 64) {
      for (const [k, v] of this.recentFloats) {
        if (this.clock - v.at > 2) this.recentFloats.delete(k);
      }
    }
  }

  /** 0.8.367: draw each attack shape for this frame (one Graphics each, redrawn in place). */
  private updateShapes(dt: number): void {
    const cs = this.cellSize;
    for (let i = this.shapes.length - 1; i >= 0; i--) {
      const s = this.shapes[i];
      s.t += dt;
      if (s.t >= s.dur) { this.release(s.node); this.shapes.splice(i, 1); continue; }
      const g = s.node;
      g.clear();
      // Fade after the shape has arrived.
      const fade = s.t <= s.reachAt ? 1 : Math.max(0, 1 - (s.t - s.reachAt) / Math.max(0.01, s.dur - s.reachAt));
      const grown = Math.min(1, s.t / Math.max(0.01, s.reachAt));
      switch (s.kind) {
        case 'streak': {
          const len = Math.hypot(s.bx - s.ax, s.by - s.ay) || 1;
          const head = grown;
          // The tail trails 1.6 squares behind the head; once it has arrived, the tail catches up as it fades.
          const tailBase = Math.max(0, head - Math.min(1, (cs * 1.6) / len));
          const tail = s.t <= s.reachAt ? tailBase : tailBase + (head - tailBase) * (1 - fade);
          const hx = s.ax + (s.bx - s.ax) * head, hy = s.ay + (s.by - s.ay) * head;
          const tx = s.ax + (s.bx - s.ax) * tail, ty = s.ay + (s.by - s.ay) * tail;
          g.moveTo(tx, ty).lineTo(hx, hy).stroke({ width: Math.max(4, cs * 0.2), color: s.color, alpha: 0.3 * fade, cap: 'round' });
          g.moveTo(tx, ty).lineTo(hx, hy).stroke({ width: Math.max(2, cs * 0.07), color: s.color, alpha: 0.95 * fade, cap: 'round' });
          g.circle(hx, hy, Math.max(2.5, cs * 0.09)).fill({ color: 0xffffff, alpha: 0.85 * fade });
          break;
        }
        case 'swing': {
          const sweep = easeOutCubic(Math.min(1, s.t / 0.2));
          const end = s.a0 + (s.a1 - s.a0) * sweep;
          const start = Math.max(s.a0, end - 1.6);
          const r = s.r1;
          g.moveTo(s.bx + Math.cos(start) * r, s.by + Math.sin(start) * r)
            .arc(s.bx, s.by, r, start, end)
            .stroke({ width: Math.max(3, cs * 0.11), color: s.color, alpha: 0.9 * fade, cap: 'round' });
          g.moveTo(s.bx + Math.cos(start) * r * 0.86, s.by + Math.sin(start) * r * 0.86)
            .arc(s.bx, s.by, r * 0.86, start, end)
            .stroke({ width: Math.max(1.5, cs * 0.04), color: 0xffffff, alpha: 0.6 * fade, cap: 'round' });
          break;
        }
        case 'ring': {
          const r = s.r0 + (s.r1 - s.r0) * easeOutCubic(grown);
          g.circle(s.ax, s.ay, r).fill({ color: s.color, alpha: 0.16 * fade })
            .stroke({ width: Math.max(2.5, cs * 0.09), color: s.color, alpha: 0.9 * fade });
          break;
        }
        case 'cone': {
          const r = s.r0 + (s.r1 - s.r0) * easeOutCubic(grown);
          g.moveTo(s.ax, s.ay).arc(s.ax, s.ay, r, s.a0, s.a1).lineTo(s.ax, s.ay).closePath()
            .fill({ color: s.color, alpha: 0.2 * fade })
            .stroke({ width: Math.max(2, cs * 0.06), color: s.color, alpha: 0.85 * fade });
          break;
        }
        case 'wall': {
          const n = s.cells?.length ?? 0;
          for (let j = 0; j < n; j++) {
            const at = (j / Math.max(1, n)) * s.reachAt;
            if (s.t < at) break;
            const a = Math.min(1, (s.t - at) / 0.08) * fade;
            const c = s.cells![j];
            g.rect(c.x + 2, c.y + 2, cs - 4, cs - 4).fill({ color: s.color, alpha: 0.32 * a })
              .stroke({ width: Math.max(1.5, cs * 0.05), color: s.color, alpha: 0.9 * a });
          }
          break;
        }
      }
    }
  }

  private updateSpotlight(dt: number): void {
    const id = this.spotlightTokenId;
    if (!id) { if (this.spotlightG) this.spotlightG.visible = false; return; }
    const rect = this.resolvers?.getTokenRect(id);
    const c = this.resolvers?.getTokenContainer(id);
    if (!rect || !c || c.destroyed || !c.visible) {
      if (this.spotlightG) this.spotlightG.visible = false;
      return;
    }
    if (!this.spotlightG) {
      this.spotlightG = new Graphics();
      this.under.addChild(this.spotlightG);
    }
    this.spotlightPhase += dt;
    const pulse = this.mode === 'on' ? (Math.sin(this.spotlightPhase * 2.6) + 1) / 2 : 0.5;
    const g = this.spotlightG;
    g.visible = true;
    // Follow the container (mid-lerp the ring glides with the token).
    const cx = c.position.x + rect.size / 2;
    const cy = c.position.y + rect.size / 2;
    const r = rect.size * (0.58 + pulse * 0.05);
    g.clear();
    g.circle(cx, cy, r).stroke({ color: 0xffd34d, width: Math.max(2.5, this.cellSize * 0.055), alpha: 0.5 + pulse * 0.35 });
    g.circle(cx, cy, r * 1.16).stroke({ color: 0xffd34d, width: 1.5, alpha: 0.18 + pulse * 0.15 });
  }
}
