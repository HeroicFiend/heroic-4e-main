/**
 * Portrait framing math (tracker BrcMoFC2vhvJuqhNZXtn, 0.8.319): the player drags and
 * zooms an image in a square frame; the framed square is rendered and uploaded as the portrait.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import {
  MAX_ZOOM, OUTPUT_MAX, OUTPUT_MIN,
  minZoom, clampFrame, defaultFrame, panFrame, zoomFrame, imageBox, cropRect, outputSize,
  zoomToSlider, sliderToZoom, roundFrame, parseFrame,
} from '../../packages/client/src/utils/portraitFrame.ts';

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('minZoom fits the long side: a 1:2 image fits at half the cover size, a square at cover', () => {
  close(minZoom(1000, 2000), 0.5);
  close(minZoom(2000, 1000), 0.5);
  close(minZoom(800, 800), 1);
});

test('a fresh square or wide image opens centred at cover; a tall one opens at its top', () => {
  assert.deepStrictEqual(defaultFrame(800, 800), { cx: 0.5, cy: 0.5, zoom: 1 });
  assert.deepStrictEqual(defaultFrame(2000, 1000), { cx: 0.5, cy: 0.5, zoom: 1 });
  const tall = defaultFrame(1000, 2000);
  close(tall.cx, 0.5);
  close(tall.zoom, 1);
  const crop = cropRect(tall, 1000, 2000);
  close(crop.y, 0);          // the square starts at the image's top edge
  close(crop.side, 1000);    // and spans the full width
  close(crop.x, 0);
});

test('at or above cover the image always covers the frame, however far it is dragged', () => {
  const [w, h] = [1600, 900];
  for (const zoom of [1, 1.3, 2.5, MAX_ZOOM]) {
    for (const [dx, dy] of [[5, 0], [-5, 0], [0, 5], [0, -5], [3, -3], [-0.2, 0.1]]) {
      const f = panFrame({ cx: 0.5, cy: 0.5, zoom }, dx, dy, w, h);
      const b = imageBox(f, w, h);
      assert.ok(b.left <= 1e-9 && b.top <= 1e-9, `gap at the top/left for zoom ${zoom}, drag ${dx},${dy}`);
      assert.ok(b.left + b.width >= 1 - 1e-9 && b.top + b.height >= 1 - 1e-9, `gap at the bottom/right for zoom ${zoom}`);
    }
  }
});

test('dragging right moves the image right (the centre point moves left) and stops at the image edge', () => {
  const [w, h] = [2000, 1000];
  const start = defaultFrame(w, h);
  const nudged = panFrame(start, 0.1, 0, w, h);
  assert.ok(nudged.cx < start.cx);
  close(imageBox(nudged, w, h).left, imageBox(start, w, h).left + 0.1);
  const far = panFrame(start, 10, 0, w, h);
  close(imageBox(far, w, h).left, 0);   // left edge of the image on the frame's left edge
  close(far.cy, 0.5);                   // the short axis has nowhere to go at cover
});

test('zoomed out below cover, the image stays inside the frame and can sit anywhere in it', () => {
  const [w, h] = [1000, 2000];
  const out = zoomFrame(defaultFrame(w, h), 0.01, w, h);   // asks below the floor
  close(out.zoom, 0.5);                                     // clamped to fit-whole
  for (const dx of [-3, -0.2, 0, 0.2, 3]) {
    const b = imageBox(panFrame(out, dx, 0, w, h), w, h);
    assert.ok(b.left >= -1e-9 && b.left + b.width <= 1 + 1e-9, `image left the frame at drag ${dx}`);
  }
  close(imageBox(panFrame(out, 3, 0, w, h), w, h).left, 0.5);   // right-aligned
  close(imageBox(panFrame(out, -3, 0, w, h), w, h).left, 0);    // left-aligned
});

test('zoom bounds and bad numbers', () => {
  close(clampFrame({ cx: 0.5, cy: 0.5, zoom: 99 }, 800, 600).zoom, MAX_ZOOM);
  close(clampFrame({ cx: 0.5, cy: 0.5, zoom: NaN }, 800, 600).zoom, 1);
  const f = clampFrame({ cx: NaN, cy: Infinity, zoom: 2 }, 800, 600);
  close(f.cx, 0.5);
  assert.ok(Number.isFinite(f.cy));
});

test('zooming keeps the image point at the frame centre when that stays legal', () => {
  const [w, h] = [3000, 2000];
  const f = zoomFrame({ cx: 0.4, cy: 0.45, zoom: 2 }, 3, w, h);
  assert.deepStrictEqual(f, { cx: 0.4, cy: 0.45, zoom: 3 });
});

test('the canvas draw box and the source crop describe the same square', () => {
  const [w, h] = [1800, 1200];
  for (const f of [defaultFrame(w, h), { cx: 0.3, cy: 0.6, zoom: 2.2 }, { cx: 0.5, cy: 0.5, zoom: 0.7 }]) {
    const c = clampFrame(f, w, h);
    const side = 512;
    const b = imageBox(c, w, h);
    const crop = cropRect(c, w, h);
    const k = side / crop.side;          // canvas pixels per source pixel
    close(b.left * side, -crop.x * k, 1e-6);
    close(b.top * side, -crop.y * k, 1e-6);
    close(b.width * side, w * k, 1e-6);
    close(b.height * side, h * k, 1e-6);
  }
});

test('output side follows the framed source pixels within bounds', () => {
  assert.equal(outputSize({ cx: 0.5, cy: 0.5, zoom: 1 }, 4000, 3000), OUTPUT_MAX);
  assert.equal(outputSize({ cx: 0.5, cy: 0.5, zoom: 5 }, 4000, 3000), 600);
  assert.equal(outputSize({ cx: 0.5, cy: 0.5, zoom: 1 }, 100, 100), OUTPUT_MIN);
});

test('the zoom slider is logarithmic and round-trips', () => {
  const min = 0.5;
  close(zoomToSlider(min, min), 0);
  close(zoomToSlider(MAX_ZOOM, min), 1);
  close(sliderToZoom(0.5, min), Math.sqrt(min * MAX_ZOOM));
  for (const z of [0.5, 0.8, 1, 1.7, 3.3, 5]) close(sliderToZoom(zoomToSlider(z, min), min), z, 1e-9);
  close(zoomToSlider(99, min), 1);
});

test('stored frames: rounded on the way in, checked on the way out', () => {
  assert.deepStrictEqual(roundFrame({ cx: 0.123456, cy: 0.5, zoom: 1.99999 }), { cx: 0.1235, cy: 0.5, zoom: 2 });
  assert.deepStrictEqual(parseFrame({ cx: 0.3, cy: 0.2, zoom: 1.5 }), { cx: 0.3, cy: 0.2, zoom: 1.5 });
  assert.equal(parseFrame(null), null);
  assert.equal(parseFrame({ cx: '0.3', cy: 0.2, zoom: 1 }), null);
  assert.equal(parseFrame({ cx: 0.3, cy: 0.2 }), null);
  assert.equal(parseFrame({ cx: 0.3, cy: 0.2, zoom: 0 }), null);
  assert.equal(parseFrame({ cx: 0.3, cy: NaN, zoom: 1 }), null);
  assert.equal(parseFrame({ cx: 0.3, cy: 0.2, zoom: MAX_ZOOM + 1 }), null);
});
