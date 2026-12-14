import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const vue = require('vue');
const source = readFileSync(new URL('../../packages/client/src/composables/useDice3D.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const groups = [{ sides: 20, values: [20] }];
function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function flush() { for (let i = 0; i < 30; i++) await Promise.resolve(); }
class Element {
  style: Record<string, string> = {};
  children: Element[] = [];
  parent: Element | null = null;
  appendChild(child: Element) { child.parent = this; this.children.push(child); }
  contains(child: Element): boolean { return this === child || this.children.some(c => c.contains(child)); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; }
}
function harness(opts: { init?: Promise<void>; config?: Promise<void>; settles?: boolean } = {}) {
  const body = new Element();
  const rolls: ReturnType<typeof deferred>[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  const frames = new Map<number, () => void>();
  const warnings: unknown[] = [];
  let nextId = 0;
  let clears = 0;
  class Box {
    async initialize() { await opts.init; }
    async updateConfig() { await opts.config; }
    roll() { const roll = deferred(); rolls.push(roll); if (opts.settles) roll.resolve(); return roll.promise; }
    clearDice() { clears++; }
  }
  const exports: any = {};
  runInNewContext(code, {
    exports, AbortController,
    require(id: string) {
      if (id === 'vue') return vue;
      if (id.includes('diceThemes')) return { dice3dEnabled: () => true, quickDiceEnabled: () => false, colorsetFor: () => ({ name: 'test' }) };
      if (id === '@3d-dice/dice-box-threejs') return { default: Box };
      throw new Error(`Unexpected dependency ${id}`);
    },
    document: { body, createElement: () => new Element() },
    console: { warn: (...args: unknown[]) => warnings.push(args) },
    setTimeout(fn: () => void, ms: number) { const id = ++nextId; timers.set(id, { fn, ms }); return id; },
    clearTimeout(id: number) { timers.delete(id); },
    requestAnimationFrame(fn: () => void) { const id = ++nextId; frames.set(id, fn); return id; },
    cancelAnimationFrame(id: number) { frames.delete(id); },
  });
  return {
    ...exports, body, rolls, timers, warnings,
    get clears() { return clears; },
    get overlay() { return body.children[0]; },
    tick(ms: number) { for (const [id, timer] of [...timers]) if (timer.ms === ms) { timers.delete(id); timer.fn(); } },
    scoped() { const scope = vue.effectScope(); const animate = scope.run(() => exports.useDice3D()); return { animate, stop: () => scope.stop() }; },
  };
}

test('scope disposal cancels active and queued rolls and blocks late attack-to-damage continuation', async () => {
  const h = harness(); const owner = h.scoped();
  const attack = owner.animate(groups);
  const continuation = attack.then(() => owner.animate([{ sides: 8, values: [5] }]));
  const queued = owner.animate(groups);
  await flush(); assert.equal(h.rolls.length, 1);
  owner.stop();
  assert.equal(h.clears, 1); assert.equal(h.overlay.style.visibility, 'hidden');
  await Promise.all([attack, queued, continuation]); await flush();
  assert.equal(h.rolls.length, 1); assert.equal(h.timers.size, 0);
  h.rolls[0].resolve(); await flush();
  assert.equal(h.overlay.children.length, 0); assert.equal(h.rolls.length, 1);
});

test('cancelling queued scope preserves another active owner and frees queue capacity', async () => {
  const h = harness(); const active = h.scoped(); const leaving = h.scoped();
  const first = active.animate(groups); await flush();
  const queued1 = leaving.animate(groups); const queued2 = leaving.animate(groups);
  leaving.stop(); await Promise.all([queued1, queued2]);
  assert.equal(h.clears, 0); assert.equal(h.overlay.style.visibility, 'visible');
  const fresh = h.scoped(); const next = fresh.animate(groups);
  active.stop(); await first; await flush();
  assert.equal(h.rolls.length, 2, 'new scope is admitted after cancelled queue entries');
  h.rolls[0].reject(new Error('late cancelled roll rejection')); await flush();
  assert.equal(h.overlay.style.visibility, 'visible'); assert.equal(h.clears, 1);
  fresh.stop(); await next; assert.equal(h.timers.size, 0);
});

for (const stage of ['init', 'config'] as const) {
  test(`disposal during ${stage} never starts stale dice; next owner still works`, async () => {
    const gate = deferred(); const h = harness({ [stage]: gate.promise }); const old = h.scoped();
    const roll = old.animate(groups); await flush(); old.stop(); await roll;
    assert.equal(h.rolls.length, 0); assert.equal(h.overlay.style.visibility, 'hidden');
    const fresh = h.scoped(); const next = fresh.animate(groups);
    gate.resolve(); await flush();
    assert.equal(h.rolls.length, 1); assert.equal(h.overlay.style.visibility, 'visible');
    fresh.stop(); await next; assert.equal(h.timers.size, 0);
  });
}

test('disposal during linger removes caption and critical flourish immediately', async () => {
  const h = harness({ settles: true }); const owner = h.scoped();
  const roll = owner.animate(groups, { isCritical: true, card: { title: 'Critical!' } });
  await flush(); assert.equal(h.body.children.length, 2); assert.equal(h.overlay.children.length, 1);
  owner.stop();
  assert.equal(h.body.children.length, 1); assert.equal(h.overlay.children.length, 0);
  assert.equal(h.overlay.style.visibility, 'hidden'); assert.equal(h.timers.size, 0);
  await roll;
});

test('hard timeout and normal linger still complete and clear dice', async () => {
  const h = harness(); const owner = h.scoped();
  const roll = owner.animate(groups, { card: { title: '20' } }); await flush();
  h.tick(5000); await flush(); assert.equal(h.overlay.children.length, 1);
  h.tick(3000); await roll;
  assert.equal(h.clears, 1); assert.equal(h.overlay.children.length, 0); assert.equal(h.timers.size, 0);
  owner.stop(); assert.equal(h.clears, 1);
});

test('VTT, roller and initiative each capture a lifecycle-bound animator', () => {
  for (const file of ['pages/VttPage.vue', 'components/vtt/DiceRoller.vue', 'composables/useInitiative.ts']) {
    const text = readFileSync(new URL(`../../packages/client/src/${file}`, import.meta.url), 'utf8');
    assert.match(text, /const animate3D = useDice3D\(\);/, file);
    assert.doesNotMatch(text, /import\s*\{\s*animate3D\b|const\s*\{\s*animate3D\b/, file);
  }
});
