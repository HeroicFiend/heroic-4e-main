import {
  Assets,
  Container,
  Graphics,
  Sprite,
  Texture,
  Ticker,
} from 'pixi.js';
import type { PlacedObject, WeatherEmitterConfig, WeatherEmitterType } from '../types.js';
import { canRequestArt } from '../../data/artPack.js';
import { WEATHER_VARIANTS, artPropAnimation } from '@site-art/weatherArt.js';

/**
 * WeatherSystem — ambient particle effects over placed regions.
 *
 * A weather effect is a PlacedObject whose `emitter` is set (assetPath
 * 'weather:<type>'). The region rect (x/y center, width/height, rotation)
 * is authored with the normal object tools; this system renders the
 * particles on its own layer (above tokens, below UI) and animates them
 * on the shared app ticker — same pattern as LightingSystem's flicker.
 *
 * Art direction: particles ARE the DnDungeon pack wherever it has the
 * art (fog wisps, clouds, smoke, dust, dry leaves, sparkle balls, spirit
 * wisps, ravens) so effects match the maps. Red "colorable" masters are
 * tinted via config.color exactly like the object palette tints props.
 * Snow/rain/embers/fireflies have no pack art and are drawn soft-edged
 * primitives tuned to the painterly look.
 *
 * Perf: particle budgets scale with region area and are capped per
 * emitter and globally; emitters outside the viewport are culled; the
 * whole system idles when the tab is hidden, when mode is 'off', and
 * halves its budget in 'reduced' mode (phones default there).
 *
 * Also owns "animated props": placed SFX art that should move — 9-frame
 * fire flipbooks, portal slow-spin, ward pulse. Opt-in per object via
 * obj.animated (new placements of those families default on; legacy maps
 * stay frozen).
 */

// ── Asset variant lists (web-resolution, relative to ASSET_BASE) ──────────
// The sprite paths name DnDungeon files, so they live in src/data/site-art/weatherArt.ts (left out of the public
// copy; the stub has none, and the art-drawn types then stay empty).

const VARIANTS = WEATHER_VARIANTS;

/** Per-type tuning: spawn budget, motion, rendering. Drawn types have no
 *  variants and paint a Graphics circle/streak instead. */
interface TypeSpec {
  /** particles per grid-cell of region area at density 1 (pre-cap). */
  perCell: number;
  cap: number;
  /** base particle size in px at particleScale 1 (sprites: target width). */
  size: [number, number];
  /** px/sec along wind (x) and fall (y) at speed 1; jitter fraction. */
  vel: [number, number];
  sway?: number;          // horizontal sine sway amplitude px
  rotate?: number;        // rad/sec spin (leaves tumble)
  alpha: [number, number];
  additive?: boolean;     // glow blending (embers, sparkles, fireflies, wisps)
  drawn?: 'dot' | 'streak';
  /** blink period sec (fireflies); 0 = steady */
  blink?: number;
  /** fraction of lifetime spent fading in/out (soft edges for fog/clouds) */
  fade?: number;
  defaultColor: number;
}

const SPECS: Record<Exclude<WeatherEmitterType, 'birds' | 'lightning'>, TypeSpec> = {
  rain: { perCell: 3.2, cap: 420, size: [2, 3], vel: [40, 520], alpha: [0.25, 0.5], drawn: 'streak', defaultColor: 0xbdd2e8 },
  snow: { perCell: 1.6, cap: 260, size: [3, 6], vel: [12, 55], sway: 14, alpha: [0.55, 0.95], drawn: 'dot', defaultColor: 0xffffff },
  ash: { perCell: 1.0, cap: 180, size: [2.5, 5], vel: [18, 38], sway: 18, alpha: [0.4, 0.8], drawn: 'dot', defaultColor: 0x9a9a9a },
  fog: { perCell: 0.09, cap: 18, size: [340, 620], vel: [9, 0], alpha: [0.22, 0.4], fade: 0.35, defaultColor: 0xd8dde2 },
  smoke: { perCell: 0.07, cap: 16, size: [200, 380], vel: [8, -22], alpha: [0.22, 0.4], fade: 0.4, defaultColor: 0xffffff },
  clouds: { perCell: 0.02, cap: 8, size: [520, 900], vel: [16, 0], alpha: [0.3, 0.55], fade: 0.3, defaultColor: 0xffffff },
  leaves: { perCell: 0.5, cap: 110, size: [14, 24], vel: [34, 46], sway: 26, rotate: 2.4, alpha: [0.8, 1], defaultColor: 0xffffff },
  embers: { perCell: 0.7, cap: 130, size: [3, 6], vel: [10, -60], sway: 12, alpha: [0.6, 1], additive: true, drawn: 'dot', blink: 1.6, defaultColor: 0xffa03c },
  fireflies: { perCell: 0.28, cap: 60, size: [3, 5], vel: [10, 0], sway: 30, alpha: [0, 1], additive: true, drawn: 'dot', blink: 3.2, defaultColor: 0xd8f06e },
  sparkles: { perCell: 0.3, cap: 70, size: [16, 30], vel: [6, -14], sway: 10, alpha: [0.3, 0.85], additive: true, blink: 2.2, defaultColor: 0x9ecbff },
  wisps: { perCell: 0.08, cap: 12, size: [90, 160], vel: [10, -8], sway: 24, alpha: [0.3, 0.55], additive: true, fade: 0.35, defaultColor: 0x9fe8ff },
  dust: { perCell: 0.06, cap: 12, size: [180, 320], vel: [7, 0], alpha: [0.12, 0.2], fade: 0.4, defaultColor: 0xffffff },
  // Flowing water: streaks riding the wind direction in the
  // region's LOCAL space — rotate the region along the river and the
  // current visibly flows downstream. Size to the stream's width.
  water: { perCell: 1.4, cap: 240, size: [2, 3.5], vel: [95, 0], sway: 6, alpha: [0.3, 0.6], drawn: 'streak', defaultColor: 0xa8d8f0 },
};

export const WEATHER_DEFAULT_COLORS: Record<WeatherEmitterType, number> = {
  rain: 0xbdd2e8, snow: 0xffffff, ash: 0x9a9a9a, fog: 0xd8dde2, smoke: 0xffffff,
  clouds: 0xffffff, leaves: 0xffffff, embers: 0xffa03c, fireflies: 0xd8f06e,
  sparkles: 0x9ecbff, wisps: 0x9fe8ff, dust: 0xffffff, birds: 0x2a2a30, lightning: 0xffffff,
  water: 0xa8d8f0,
};

export const WEATHER_TYPE_LABELS: Record<WeatherEmitterType, string> = {
  rain: 'Rain', snow: 'Snow', ash: 'Ash', fog: 'Fog', smoke: 'Smoke',
  clouds: 'Clouds', leaves: 'Falling Leaves', embers: 'Embers',
  fireflies: 'Fireflies', sparkles: 'Arcane Sparkles', wisps: 'Spirit Wisps',
  dust: 'Dust Motes', birds: 'Birds', lightning: 'Storm Flashes',
  water: 'Flowing Water',
};

// ── Animated props (non-emitter SFX art that should move) ─────────────────

export type PropAnim = { kind: 'flipbook'; frames: string[]; fps: number }
  | { kind: 'spin'; radPerSec: number }
  | { kind: 'pulse'; period: number; min: number; max: number };

/** Match placed SFX art to its animation (fire flipbooks, portal spin, ward
 *  pulse). The matching names DnDungeon files, so it lives in
 *  src/data/site-art/weatherArt.ts; without the pack nothing animates. */
export function propAnimationFor(assetPath: string): PropAnim | null {
  return artPropAnimation(assetPath);
}

/** Whether a freshly-placed object of this art should animate by default. */
export function defaultAnimatedFor(assetPath: string): boolean {
  return propAnimationFor(assetPath) !== null;
}

/** Convert a red-master "colorable" texture to white-with-alpha so Pixi's
 *  multiplicative tint yields the actual picked color. Falls back to the
 *  original texture if canvas access fails. */
function neutralizeRedMaster(tex: Texture): Texture {
  try {
    const src = tex.source.resource as CanvasImageSource | undefined;
    const w = tex.width, h = tex.height;
    if (!src || !w || !h) return tex;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return tex;
    ctx.drawImage(src, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i + 3] = Math.round((d[i + 3] * d[i]) / 255); // alpha × red shape
      d[i] = d[i + 1] = d[i + 2] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return Texture.from(canvas);
  } catch {
    return tex;
  }
}

// ── Particle bookkeeping ──────────────────────────────────────────────────

interface Particle {
  node: Sprite | Graphics;
  // Position within the UNROTATED region space, origin at region center.
  px: number; py: number;
  vx: number; vy: number;
  swayPhase: number;
  spin: number;
  baseAlpha: number;
  blinkPhase: number;
  size: number;
  /** 0-1 progress for fade-managed long-lived drifters (fog/clouds). */
  life: number;
  lifeSpan: number; // seconds; 0 = respawn by bounds exit instead
}

interface EmitterState {
  obj: PlacedObject;
  cfg: WeatherEmitterConfig;
  root: Container;       // positioned at region center, rotated with it
  maskG: Graphics;
  particles: Particle[];
  target: number;        // particle budget after density/mode scaling
  // birds/lightning event state
  nextEventAt: number;
  flashG: Graphics | null;
  flashUntil: number;
}

type WeatherMode = 'on' | 'reduced' | 'off';

const BIRD_POSE_SECONDS = 0.16;

export interface WeatherLayers {
  /** Under placed objects (low ground mist). */
  low: Container;
  /** Over objects, under lighting/fog-of-war/tokens. */
  mid: Container;
  /** In front of tokens (default). */
  top: Container;
}

export class WeatherSystem {
  private layers: WeatherLayers;
  private assetBase: string;
  private emitters = new Map<string, EmitterState>();
  private textures = new Map<string, Texture[]>();   // type -> loaded variants
  private loading = new Set<string>();
  private mode: WeatherMode = 'on';
  private cellSize = 64;
  private editorOutlines = false;
  /** 0.8.354: `destroy()` ran — the graphics below are gone, and a late call (an object rebuild that was still loading a
   *  texture when the page left) must do nothing. */
  private destroyed = false;
  private outlineG: Graphics;
  private elapsed = 0;
  private tickerFn: ((t: Ticker) => void) | null = null;
  private ticker: Ticker | null = null;
  private hiddenListener: (() => void) | null = null;
  private hidden = false;
  private rng = () => Math.random();
  /** Animated props: object id -> anim + sprite ref (sprites owned by the
   *  object layer; we only mutate texture/rotation/alpha). */
  private propAnims = new Map<string, { anim: PropAnim; sprite: Sprite; baseAlpha: number; phase: number; frames?: Texture[] }>();
  private viewportBounds: (() => { x: number; y: number; width: number; height: number }) | null = null;

  constructor(layers: WeatherLayers, assetBase: string) {
    this.layers = layers;
    this.assetBase = assetBase;
    this.outlineG = new Graphics();
    this.layers.top.addChild(this.outlineG);
  }

  private containerFor(cfg: WeatherEmitterConfig): Container {
    if (cfg.layer === 'belowObjects') return this.layers.low;
    if (cfg.layer === 'belowTokens') return this.layers.mid;
    return this.layers.top;
  }

  attachTicker(ticker: Ticker): void {
    if (this.tickerFn) return;
    this.ticker = ticker;
    // A per-frame callback must NEVER propagate a throw into Pixi's shared
    // ticker — it would take the whole render loop down with it.
    let logged = 0;
    this.tickerFn = (t: Ticker) => {
      try {
        this.update(t.deltaMS / 1000);
      } catch (e) {
        if (logged++ < 3) console.warn('[weather] update error:', String(e).slice(0, 300));
      }
    };
    ticker.add(this.tickerFn);
    this.hiddenListener = () => { this.hidden = document.hidden; };
    document.addEventListener('visibilitychange', this.hiddenListener);
  }

  destroy(): void {
    this.destroyed = true;
    if (this.ticker && this.tickerFn) this.ticker.remove(this.tickerFn);
    if (this.hiddenListener) document.removeEventListener('visibilitychange', this.hiddenListener);
    for (const st of this.emitters.values()) this.disposeEmitter(st);
    this.emitters.clear();
    this.propAnims.clear();
    this.outlineG.destroy();
  }

  /** Viewer preference: on / reduced (half budgets, no lightning) / off. */
  setMode(mode: WeatherMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.layers.low.visible = this.layers.mid.visible = this.layers.top.visible = mode !== 'off';
    for (const st of this.emitters.values()) {
      this.retarget(st, this.cellSize);
      // 'off' frees the particles now — the update loop idles in off mode,
      // so nothing else would ever trim them.
      if (mode === 'off') this.restyle(st);
    }
    this.applyGlobalBudget();
  }

  getMode(): WeatherMode { return this.mode; }

  /** Editor shows dashed region outlines; play mode hides them. */
  setEditorOutlines(on: boolean): void {
    this.editorOutlines = on;
    this.drawOutlines();
  }

  setViewportBoundsGetter(fn: () => { x: number; y: number; width: number; height: number }): void {
    this.viewportBounds = fn;
  }

  /** Number of live particles (probe/net hook). */
  particleCount(): number {
    let n = 0;
    for (const st of this.emitters.values()) n += st.particles.length;
    return n;
  }

  /**
   * Sync from the placed-objects array (same call cadence as
   * rebuildObjects). Emitter objects come from here; animated props are
   * registered separately once sprites exist.
   */
  setEmitters(objects: PlacedObject[], cellSize: number): void {
    if (this.destroyed) return;
    this.cellSize = cellSize;
    const seen = new Set<string>();
    for (const obj of objects) {
      if (!obj.emitter || obj.visible === false) continue;
      seen.add(obj.id);
      const existing = this.emitters.get(obj.id);
      if (existing) {
        const cfgChanged = JSON.stringify(existing.cfg) !== JSON.stringify(obj.emitter);
        existing.obj = obj;
        existing.cfg = { ...obj.emitter };
        existing.root.position.set(obj.x, obj.y);
        existing.root.rotation = obj.rotation;
        existing.root.alpha = obj.opacity;
        const parent = this.containerFor(existing.cfg);
        if (existing.root.parent !== parent) parent.addChild(existing.root);
        this.redrawMask(existing);
        this.retarget(existing, cellSize);
        if (cfgChanged) this.restyle(existing);
      } else {
        this.emitters.set(obj.id, this.createEmitter(obj, cellSize));
      }
    }
    for (const [id, st] of this.emitters) {
      if (!seen.has(id)) { this.disposeEmitter(st); this.emitters.delete(id); }
    }
    this.applyGlobalBudget();
    this.drawOutlines();
  }

  /** Whole-scene ceiling: a map stacked with a dozen dense regions must
   *  not melt a phone at the table. Past the cap, every emitter's target
   *  shrinks proportionally — relative densities stay as authored. */
  private applyGlobalBudget(): void {
    const CAP = 900;
    let sum = 0;
    for (const st of this.emitters.values()) sum += st.target;
    if (sum <= CAP) return;
    const k = CAP / sum;
    for (const st of this.emitters.values()) st.target = Math.floor(st.target * k);
  }

  /** Register placed-object sprites whose art animates (fire, portals,
   *  wards). Call after rebuildObjects created the sprites. */
  setAnimatedProps(objects: PlacedObject[], spriteFor: (id: string) => Sprite | undefined): void {
    if (this.destroyed) return;
    this.propAnims.clear();
    for (const obj of objects) {
      if (obj.emitter || obj.animated !== true) continue;
      const anim = propAnimationFor(obj.assetPath);
      const sprite = spriteFor(obj.id);
      if (!anim || !sprite) continue;
      const entry = { anim, sprite, baseAlpha: obj.opacity, phase: this.rng() * 10 };
      this.propAnims.set(obj.id, entry);
      if (anim.kind === 'flipbook') this.loadFlipbook(obj.id, anim.frames);
    }
  }

  // ── internals ───────────────────────────────────────────────────────────

  private async loadFlipbook(objId: string, frames: string[]): Promise<void> {
    // No art pack on this copy: the frames are not there to fetch; the prop keeps its stand-in.
    if (frames.length === 0 || !canRequestArt(`${this.assetBase}/${frames[0]}`)) return;
    try {
      const texs = await Promise.all(frames.map(f => Assets.load(`${this.assetBase}/${f}`)));
      const entry = this.propAnims.get(objId);
      if (entry) entry.frames = texs;
    } catch { /* keep static frame */ }
  }

  private createEmitter(obj: PlacedObject, cellSize: number): EmitterState {
    const root = new Container();
    root.position.set(obj.x, obj.y);
    root.rotation = obj.rotation;
    root.alpha = obj.opacity;
    const maskG = new Graphics();
    root.addChild(maskG);
    root.mask = maskG;
    this.containerFor(obj.emitter!).addChild(root);
    const st: EmitterState = {
      obj, cfg: { ...obj.emitter! }, root, maskG, particles: [],
      target: 0, nextEventAt: this.elapsed + 1 + this.rng() * 3,
      flashG: null, flashUntil: 0,
    };
    this.redrawMask(st);
    this.retarget(st, cellSize);
    this.ensureTextures(st.cfg.type);
    return st;
  }

  private disposeEmitter(st: EmitterState): void {
    st.root.parent?.removeChild(st.root);
    st.root.destroy({ children: true });
    st.particles = [];
  }

  private redrawMask(st: EmitterState): void {
    const { width, height } = st.obj;
    st.maskG.clear().rect(-width / 2, -height / 2, width, height).fill(0xffffff);
  }

  private modeFactor(): number {
    return this.mode === 'off' ? 0 : this.mode === 'reduced' ? 0.4 : 1;
  }

  private retarget(st: EmitterState, cellSize = 64): void {
    const t = st.cfg.type;
    if (t === 'birds' || t === 'lightning') { st.target = 0; return; }
    const spec = SPECS[t];
    const areaCells = (st.obj.width / cellSize) * (st.obj.height / cellSize);
    // Big particles need fewer bodies as they scale up.
    const scalePenalty = spec.drawn ? 1 : 1 / Math.max(0.6, st.cfg.particleScale);
    const computed = areaCells * spec.perCell * st.cfg.density * scalePenalty;
    // Large-sprite drifters (fog, clouds, dust, wisps): area × tiny perCell
    // rounds to one wisp on room-sized regions — floor them so a placed
    // effect is never invisible.
    const floor = spec.size[1] >= 90 ? 3 : 1;
    st.target = Math.round(Math.max(floor, Math.min(spec.cap, computed)) * this.modeFactor());
  }

  /** Re-tint / re-alpha existing particles after a config change. */
  private restyle(st: EmitterState): void {
    for (const p of st.particles) { st.root.removeChild(p.node); p.node.destroy(); }
    st.particles = [];
  }

  private ensureTextures(type: WeatherEmitterType): void {
    const list = VARIANTS[type];
    if (!list || this.textures.has(type) || this.loading.has(type)) return;
    // No art pack on this copy: art-drawn particles have nothing to load and stay empty (drawn types unaffected).
    if (!canRequestArt(`${this.assetBase}/${list[0]}`)) return;
    this.loading.add(type);
    Promise.all(list.map(async f => {
      const tex: Texture = await Assets.load(`${this.assetBase}/${f}`);
      // DnDungeon "colorable" art ships as RED masters. Pixi tint
      // MULTIPLIES channels, so grey × red stays red — remap to a white
      // texture whose alpha carries the red channel's shape, and tint
      // then paints TRUE colors (grey fog, black ravens, any spark hue).
      return f.includes('/colorable/') ? neutralizeRedMaster(tex) : tex;
    }))
      .then(texs => { this.textures.set(type, texs); })
      .catch(() => { /* emitter stays empty; drawn types unaffected */ })
      .finally(() => this.loading.delete(type));
  }

  private spawn(st: EmitterState, atEdge: boolean): Particle | null {
    const t = st.cfg.type as Exclude<WeatherEmitterType, 'birds' | 'lightning'>;
    const spec = SPECS[t];
    const texs = this.textures.get(t);
    if (!spec.drawn && (!texs || texs.length === 0)) return null;

    const w = st.obj.width, h = st.obj.height;
    const size = (spec.size[0] + this.rng() * (spec.size[1] - spec.size[0])) * st.cfg.particleScale;
    let node: Sprite | Graphics;
    if (spec.drawn) {
      const g = new Graphics();
      if (spec.drawn === 'dot') {
        // Soft-edged dot: layered fills fake a radial gradient cheaply.
        g.circle(0, 0, size).fill({ color: st.cfg.color, alpha: 0.35 });
        g.circle(0, 0, size * 0.55).fill({ color: st.cfg.color, alpha: 0.9 });
      } else {
        // Rain streak, rotated to the actual travel direction so wind
        // slants the fall visibly.
        g.roundRect(-size / 2, 0, size, size * 7, size / 2).fill({ color: st.cfg.color, alpha: 0.8 });
      }
      node = g;
    } else {
      const s = new Sprite(texs![Math.floor(this.rng() * texs!.length)]);
      s.anchor.set(0.5);
      const nat = s.texture.width || 1;
      s.scale.set(size / nat);
      s.tint = st.cfg.color;
      node = s;
    }
    if (spec.additive) (node as Sprite).blendMode = 'add';

    const windRad = (st.cfg.windDeg * Math.PI) / 180;
    const speedJitter = 0.7 + this.rng() * 0.6;
    // vel[0] rides the wind direction, vel[1] is the type's own fall/rise.
    const vx = Math.cos(windRad) * spec.vel[0] * speedJitter;
    const vy = Math.sin(windRad) * spec.vel[0] * speedJitter + spec.vel[1] * speedJitter;
    if (spec.drawn === 'streak') node.rotation = Math.atan2(vy, vx) - Math.PI / 2;

    const p: Particle = {
      node,
      px: (this.rng() - 0.5) * w,
      py: (this.rng() - 0.5) * h,
      vx, vy,
      swayPhase: this.rng() * Math.PI * 2,
      spin: (this.rng() - 0.5) * (spec.rotate ?? 0),
      baseAlpha: spec.alpha[0] + this.rng() * (spec.alpha[1] - spec.alpha[0]),
      blinkPhase: this.rng() * Math.PI * 2,
      size,
      life: this.rng(),
      lifeSpan: spec.fade ? 6 + this.rng() * 8 : 0,
    };
    // Steady-state respawns enter from the edge the flow ARRIVES from —
    // risers (embers, smoke) from the bottom, fallers from the top,
    // sideways drifters (fog, clouds) from the upwind side. Getting this
    // wrong makes rising types exit instantly and never be seen.
    if (atEdge) {
      if (Math.abs(p.vy) >= 6) {
        p.py = p.vy > 0 ? -(h / 2) - size : h / 2 + size;
      } else {
        p.px = p.vx >= 0 ? -(w / 2) - size / 2 : w / 2 + size / 2;
      }
    }
    node.position.set(p.px, p.py);
    node.alpha = 0;
    st.root.addChild(node);
    st.particles.push(p);
    return p;
  }

  private update(dt: number): void {
    if (this.hidden || this.mode === 'off' || dt <= 0) return;
    // Fast path: no ambient effects and no animated props on this map —
    // zero per-frame work (the overwhelming majority of existing maps).
    if (this.emitters.size === 0 && this.propAnims.size === 0) return;
    dt = Math.min(dt, 0.1); // tab-switch catch-up guard
    this.elapsed += dt;
    this.tickProps(dt);

    const vb = this.viewportBounds?.() ?? null;
    for (const st of this.emitters.values()) {
      const { obj, cfg } = st;
      // Cull: region vs visible world rect (generous margin for big art).
      if (vb) {
        const m = 400;
        const half = Math.max(obj.width, obj.height) / 2 + m;
        const off = obj.x + half < vb.x || obj.x - half > vb.x + vb.width
          || obj.y + half < vb.y || obj.y - half > vb.y + vb.height;
        st.root.visible = !off;
        if (off) continue;
      }

      if (cfg.type === 'birds') { this.updateBirds(st, dt); continue; }
      if (cfg.type === 'lightning') { this.updateLightning(st, dt); continue; }

      const spec = SPECS[cfg.type as Exclude<WeatherEmitterType, 'birds' | 'lightning'>];
      // Top-up toward target gradually (a few per frame, so dropping a
      // fresh region blooms instead of popping).
      const initialFill = st.particles.length === 0;
      let deficit = st.target - st.particles.length;
      let spawnBudget = initialFill ? Math.min(deficit, Math.ceil(st.target / 4) + 4) : Math.min(deficit, 3);
      while (spawnBudget-- > 0) { if (!this.spawn(st, !initialFill)) break; }
      // Over-target (density lowered / reduced mode): trim.
      while (st.particles.length > st.target) {
        const p = st.particles.pop()!;
        st.root.removeChild(p.node); p.node.destroy();
      }

      const halfW = obj.width / 2, halfH = obj.height / 2;
      for (let i = st.particles.length - 1; i >= 0; i--) {
        const p = st.particles[i];
        p.px += p.vx * dt;
        p.py += p.vy * dt;
        if (spec.sway) p.px += Math.sin(this.elapsed * 1.7 + p.swayPhase) * spec.sway * dt;
        if (p.spin) p.node.rotation += p.spin * dt;

        let alpha = p.baseAlpha;
        if (spec.blink) alpha *= 0.35 + 0.65 * (0.5 + 0.5 * Math.sin((this.elapsed / spec.blink) * Math.PI * 2 + p.blinkPhase));
        if (p.lifeSpan > 0) {
          p.life += dt / p.lifeSpan;
          const f = spec.fade!;
          const edge = p.life < f ? p.life / f : p.life > 1 - f ? (1 - p.life) / f : 1;
          alpha *= Math.max(0, edge);
          if (p.life >= 1) { this.recycle(st, i); continue; }
        } else {
          // Fade in fast on spawn.
          alpha *= Math.min(1, (p.node.alpha / Math.max(p.baseAlpha, 0.01)) + dt * 4);
        }
        p.node.alpha = alpha;
        p.node.position.set(p.px, p.py);

        const margin = p.size * 1.5;
        if (p.px < -halfW - margin || p.px > halfW + margin
          || p.py < -halfH - margin || p.py > halfH + margin) {
          this.recycle(st, i);
        }
      }
    }
  }

  private recycle(st: EmitterState, idx: number): void {
    const p = st.particles[idx];
    st.root.removeChild(p.node);
    p.node.destroy();
    st.particles.splice(idx, 1);
  }

  // Birds: occasional small flock crossing the region along the wind
  // heading, wing motion via pose-cycling the pack's raven variants.
  private updateBirds(st: EmitterState, dt: number): void {
    const texs = this.textures.get('birds');
    if (!texs || texs.length === 0) { this.ensureTextures('birds'); return; }
    if (this.elapsed >= st.nextEventAt && st.particles.length === 0 && st.target !== -1) {
      const count = 3 + Math.floor(this.rng() * 4);
      const w = st.obj.width, h = st.obj.height;
      const windRad = (st.cfg.windDeg * Math.PI) / 180;
      const speed = 120 + this.rng() * 60;
      for (let i = 0; i < count; i++) {
        const s = new Sprite(texs[0]);
        s.anchor.set(0.5);
        const size = (16 + this.rng() * 8) * st.cfg.particleScale;
        s.scale.set(size / (s.texture.width || 1));
        s.tint = st.cfg.color;
        s.rotation = windRad + Math.PI / 2; // art points "up"
        const p: Particle = {
          node: s,
          px: -Math.cos(windRad) * (w / 2) + (this.rng() - 0.5) * w * 0.25,
          py: -Math.sin(windRad) * (h / 2) + (this.rng() - 0.5) * h * 0.4,
          vx: Math.cos(windRad) * speed * (0.9 + this.rng() * 0.2),
          vy: Math.sin(windRad) * speed * (0.9 + this.rng() * 0.2),
          swayPhase: this.rng() * Math.PI * 2,
          spin: 0, baseAlpha: 0.9, blinkPhase: this.rng() * 3, size,
          life: 0, lifeSpan: 0,
        };
        s.position.set(p.px, p.py);
        st.root.addChild(s);
        st.particles.push(p);
      }
    }
    const halfW = st.obj.width / 2, halfH = st.obj.height / 2;
    for (let i = st.particles.length - 1; i >= 0; i--) {
      const p = st.particles[i];
      p.px += p.vx * dt; p.py += p.vy * dt;
      p.py += Math.sin(this.elapsed * 2.2 + p.swayPhase) * 8 * dt;
      // Wing flap: cycle raven poses.
      const pose = Math.floor((this.elapsed / BIRD_POSE_SECONDS + p.blinkPhase) % texs.length);
      (p.node as Sprite).texture = texs[pose];
      p.node.alpha = Math.min(1, p.node.alpha + dt * 3) * p.baseAlpha;
      p.node.position.set(p.px, p.py);
      const m = p.size * 2;
      if (p.px < -halfW - m || p.px > halfW + m || p.py < -halfH - m || p.py > halfH + m) {
        this.recycle(st, i);
      }
    }
    if (st.particles.length === 0 && this.elapsed >= st.nextEventAt) {
      st.nextEventAt = this.elapsed + (8 + this.rng() * 16) / Math.max(0.2, st.cfg.density);
    }
  }

  // Lightning: brief whole-region flash on a random interval. Disabled in
  // reduced mode (sudden luminance swings are what reduced-motion asks out
  // of).
  private updateLightning(st: EmitterState, dt: number): void {
    void dt;
    if (this.mode === 'reduced') { if (st.flashG) st.flashG.visible = false; return; }
    if (!st.flashG) {
      st.flashG = new Graphics()
        .rect(-st.obj.width / 2, -st.obj.height / 2, st.obj.width, st.obj.height)
        .fill(0xffffff);
      st.flashG.tint = st.cfg.color;
      st.flashG.visible = false;
      st.flashG.blendMode = 'add';
      st.root.addChild(st.flashG);
      st.nextEventAt = this.elapsed + 2 + this.rng() * 6;
    }
    if (this.elapsed >= st.nextEventAt) {
      st.flashUntil = this.elapsed + 0.1 + this.rng() * 0.12;
      // density steers frequency: 1 = stormy (~5-10s), 0.1 = rare (~50-100s)
      st.nextEventAt = st.flashUntil + (5 + this.rng() * 5) / Math.max(0.1, st.cfg.density);
    }
    const active = this.elapsed < st.flashUntil;
    st.flashG.visible = active;
    if (active) {
      const t = (st.flashUntil - this.elapsed) / 0.2;
      st.flashG.alpha = 0.35 * Math.min(1, t + 0.4);
    }
  }

  /** Advance animated props (fire flipbooks, portal spin, ward pulse). */
  private tickProps(dt: number): void {
    for (const entry of this.propAnims.values()) {
      const { anim, sprite } = entry;
      if (sprite.destroyed) continue;
      if (anim.kind === 'flipbook') {
        if (entry.frames && entry.frames.length > 0) {
          const idx = Math.floor((this.elapsed * anim.fps + entry.phase * 10)) % entry.frames.length;
          sprite.texture = entry.frames[idx];
        }
      } else if (anim.kind === 'spin') {
        sprite.rotation += anim.radPerSec * dt;
      } else {
        const s = 0.5 + 0.5 * Math.sin((this.elapsed / anim.period) * Math.PI * 2 + entry.phase);
        sprite.alpha = entry.baseAlpha * (anim.min + (anim.max - anim.min) * s);
      }
    }
  }

  private drawOutlines(): void {
    // 0.8.354 (telemetry): after `destroy()` the outline graphics has no context — a late caller draws nothing.
    if (this.destroyed) return;
    this.outlineG.clear();
    if (!this.editorOutlines) return;
    for (const st of this.emitters.values()) {
      const { obj } = st;
      const hw = obj.width / 2, hh = obj.height / 2;
      // Rotated dashed rect: draw in local space via transform math.
      const cos = Math.cos(obj.rotation), sin = Math.sin(obj.rotation);
      const pt = (lx: number, ly: number): [number, number] =>
        [obj.x + lx * cos - ly * sin, obj.y + lx * sin + ly * cos];
      const corners = [pt(-hw, -hh), pt(hw, -hh), pt(hw, hh), pt(-hw, hh)];
      this.outlineG.moveTo(...corners[0]);
      for (let i = 1; i <= 4; i++) this.outlineG.lineTo(...corners[i % 4]);
      this.outlineG.stroke({ color: 0x7ec8ff, alpha: 0.55, width: 2 });
    }
  }
}
