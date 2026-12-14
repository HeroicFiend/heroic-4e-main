/**
 * Update 2 (the kit, wave 1): the pieces every screen will share — a button that cannot be pressed twice
 * (utils/busyAction.ts), the page-change line's timing (utils/routeProgress.ts), and source pins for the global
 * button rules (styles/main.css) and the components that wear them.
 *
 * Run: node --import tsx --test tests/unit/u2-kit.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { guardedRun } from '../../packages/client/src/utils/busyAction.js';
import { createRouteProgress, type RouteProgressState } from '../../packages/client/src/utils/routeProgress.js';

const read = (p: string): string => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

describe('Update 2 kit — a button\'s action runs once at a time', () => {
  it('busy while the work is pending; a second press does nothing; free again when it settles', async () => {
    const flag = { value: false };
    const run = guardedRun(flag);
    let calls = 0; let release!: () => void;
    const work = () => { calls += 1; return new Promise<void>(r => { release = r; }); };
    const first = run(work);
    assert.equal(flag.value, true);
    assert.equal(await run(work), false, 'the second press is refused');
    assert.equal(calls, 1);
    release();
    assert.equal(await first, true);
    assert.equal(flag.value, false);
    const again = run(work); release(); await again;
    assert.equal(calls, 2, 'and it can be pressed again afterwards');
  });
  it('work that throws still frees the button, and the error is not swallowed', async () => {
    const flag = { value: false };
    await assert.rejects(guardedRun(flag)(() => { throw new Error('seat failed'); }), /seat failed/);
    assert.equal(flag.value, false);
  });
  it('plain synchronous work is fine too', async () => {
    const flag = { value: false };
    assert.equal(await guardedRun(flag)(() => 7), true);
    assert.equal(flag.value, false);
  });
});

describe('Update 2 kit — the page-change line', () => {
  function rig() {
    const seen: RouteProgressState[] = [];
    let now = 0; let id = 0;
    const pending = new Map<number, { at: number; fn: () => void }>();
    const p = createRouteProgress(s => seen.push(s), {
      showAfterMs: 140, fadeMs: 260,
      timers: { set: (fn, ms) => { id += 1; pending.set(id, { at: now + ms, fn }); return id; }, clear: (h) => { pending.delete(h as number); } },
    });
    const advance = (ms: number) => {
      now += ms;
      for (const [k, t] of [...pending]) if (t.at <= now) { pending.delete(k); t.fn(); }
    };
    return { p, seen, advance, pending };
  }
  it('a page that changes at once shows nothing', () => {
    const r = rig();
    r.p.start(); r.advance(60); r.p.finish(); r.advance(1000);
    assert.deepEqual(r.seen, []);
  });
  it('a slow one shows the line, then fades it', () => {
    const r = rig();
    r.p.start(); r.advance(140);
    assert.deepEqual(r.seen, ['loading']);
    r.advance(2000); r.p.finish();
    assert.deepEqual(r.seen, ['loading', 'done']);
    r.advance(260);
    assert.deepEqual(r.seen, ['loading', 'done', 'idle']);
  });
  it('a new change during the fade starts over cleanly', () => {
    const r = rig();
    r.p.start(); r.advance(200); r.p.finish();
    r.p.start();
    assert.equal(r.p.state(), 'idle');
    r.advance(140);
    assert.equal(r.p.state(), 'loading');
    r.advance(5000);
    assert.equal(r.p.state(), 'loading', 'the cancelled fade did not end it');
  });
  it('two starts in a row are one line; dispose leaves no timer behind', () => {
    const r = rig();
    r.p.start(); r.advance(200); r.p.start(); r.advance(200);
    assert.deepEqual(r.seen, ['loading']);
    r.p.finish(); r.p.dispose();
    assert.equal(r.pending.size, 0);
  });
});

describe('Update 2 kit — the global button rules (source pins)', () => {
  const css = read('packages/client/src/styles/main.css');
  it('one pace for motion, as tokens', () => {
    assert.match(css, /--motion-fast: 120ms;/);
    assert.match(css, /--motion-base: 160ms;/);
  });
  it('36 px on a desktop, 44 on touch', () => {
    assert.match(css, /\.btn \{[^}]*min-height: 36px;/);
    assert.match(css, /@media \(pointer: coarse\) \{\s*\.btn \{ min-height: 44px; \}/);
  });
  it('a pressed look, a focus ring, a busy look', () => {
    assert.match(css, /\.btn:active:not\(:disabled\):not\(\.is-busy\) \{ transform: translateY\(1px\) scale\(0\.985\);/);
    assert.match(css, /\.btn:focus-visible \{ outline: none; box-shadow: var\(--focus-ring\); \}/);
    assert.match(css, /\.btn\.is-busy \{ cursor: progress; pointer-events: none; \}/);
  });
  it('all of it stands still for people who ask for less motion', () => {
    const at = css.indexOf('.kit-skeleton { animation: none; }');
    assert.ok(at > 0);
    const block = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)', at), at);
    assert.match(block, /\.btn \{ transition: none; \}/);
    assert.match(block, /\.btn:active:not\(:disabled\):not\(\.is-busy\) \{ transform: none; \}/);
  });
});

describe('Update 2 kit — the components (source pins)', () => {
  it('UiButton: a busy button is not pressed again, and says it is busy', () => {
    const b = read('packages/client/src/components/ui/UiButton.vue');
    assert.match(b, /if \(isBusy\.value \|\| props\.disabled\) return;/);
    assert.match(b, /:aria-busy="isBusy \|\| undefined"/);
    assert.match(b, /import \{ guardedRun \} from '\.\.\/\.\.\/utils\/busyAction\.js';/);
  });
  it('icons come from the Lucide package, never drawn here: no component of the kit or of wave 1 carries an inline <svg> or <path>', () => {
    for (const f of ['ui/UiButton.vue', 'ui/UiEmptyState.vue', 'ui/UiChoiceCard.vue', 'ui/UiSkeleton.vue', 'ui/RouteProgress.vue', 'vtt/TableStart.vue', 'vtt/AddToMapDialog.vue', 'vtt/StartFightDialog.vue', 'vtt/TableSteps.vue']) {
      const src = read(`packages/client/src/components/${f}`);
      assert.doesNotMatch(src, /<svg|<path /, f);
    }
    for (const f of ['vtt/TableStart.vue', 'vtt/AddToMapDialog.vue', 'vtt/StartFightDialog.vue', 'vtt/TableSteps.vue']) {
      assert.match(read(`packages/client/src/components/${f}`), /from 'lucide-vue-next';/, f);
    }
  });
  it('the icon package is pinned to an exact version', () => {
    const pkg = JSON.parse(read('packages/client/package.json')) as { dependencies: Record<string, string> };
    assert.match(pkg.dependencies['lucide-vue-next'], /^\d+\.\d+\.\d+$/);
  });
  it('the page-change line is mounted once, in the layout', () => {
    assert.match(read('packages/client/src/layouts/AppLayout.vue'), /<RouteProgress \/>/);
  });
});
