<script setup lang="ts">
/**
 * Portrait framer (tracker BrcMoFC2vhvJuqhNZXtn): drag and zoom an image inside the square
 * it will be shown in (the round map token sits inside it; the sheet card is the whole square), then
 * Save. The framed square is rendered to a canvas and emitted as a Blob; the parent uploads it.
 * Mouse drag, touch drag and pinch, the wheel, the slider and the keyboard (arrows, + and -) all work.
 */
import { ref, shallowRef, computed, onBeforeUnmount } from 'vue';
import ModalBase from './ui/ModalBase.vue';
import { loadImage } from '../utils/tokenMaker.js';
import {
  type PortraitFrame,
  clampFrame, defaultFrame, panFrame, zoomFrame, imageBox, minZoom,
  zoomToSlider, sliderToZoom, roundFrame, renderFramedPortrait,
} from '../utils/portraitFrame.js';

const props = withDefaults(defineProps<{
  /** A freshly picked image file… */
  file?: File | null;
  /** …or the URL of an image already stored (re-framing without a new upload). */
  src?: string | null;
  /** The frame that stored image was last saved with. */
  initialFrame?: PortraitFrame | null;
  /** The parent is uploading: the controls lock and the dialog can't be dismissed. */
  busy?: boolean;
  /** The parent's upload error, shown above the buttons. */
  error?: string;
  /** Offer "Choose another image" inside the dialog. */
  allowReplace?: boolean;
  /** Largest file "Choose another image" accepts, in bytes. */
  maxBytes?: number;
  title?: string;
  /** 0.8.351 (B-HBW2): a line stating the limits (the Monster Builder's — utils/portraitLimits.ts). */
  limitsNote?: string;
  /** 0.8.351: the image types "Choose another image" offers (an accept attribute). */
  accept?: string;
}>(), {
  file: null, src: null, initialFrame: null, busy: false, error: '',
  allowReplace: true, maxBytes: 4 * 1024 * 1024, title: 'Frame your portrait', limitsNote: '',
  accept: 'image/png,image/jpeg,image/webp,image/gif',
});

const emit = defineEmits<{
  save: [result: { blob: Blob; frame: PortraitFrame; file: File | null }];
  cancel: [];
}>();

const img = shallowRef<HTMLImageElement | null>(null);
const currentFile = shallowRef<File | null>(props.file);
const frame = ref<PortraitFrame>({ cx: 0.5, cy: 0.5, zoom: 1 });
const loadError = ref('');
const localError = ref('');
const rendering = ref(false);
const locked = computed(() => props.busy || rendering.value);
const shownError = computed(() => localError.value || props.error);

let objectUrl: string | null = null;
let loadSeq = 0;

async function openImage(file: File | null, src: string | null, initial: PortraitFrame | null): Promise<void> {
  const seq = ++loadSeq;
  loadError.value = '';
  img.value = null;
  if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
  let url = src;
  if (file) { objectUrl = URL.createObjectURL(file); url = objectUrl; }
  if (!url) { loadError.value = 'No image to frame.'; return; }
  try {
    const el = await loadImage(url);
    if (seq !== loadSeq) return;
    const w = el.naturalWidth;
    const h = el.naturalHeight;
    if (!w || !h) throw new Error('empty image');
    frame.value = initial ? clampFrame(initial, w, h) : defaultFrame(w, h);
    img.value = el;
  } catch {
    if (seq === loadSeq) loadError.value = "That image couldn't be opened. Try a PNG, JPEG or WebP file.";
  }
}
void openImage(props.file, props.src, props.initialFrame);
onBeforeUnmount(() => { loadSeq++; if (objectUrl) URL.revokeObjectURL(objectUrl); });

const dims = computed(() => (img.value ? { w: img.value.naturalWidth, h: img.value.naturalHeight } : null));
const minZ = computed(() => (dims.value ? minZoom(dims.value.w, dims.value.h) : 1));

/** Same percentages for the stage and both previews — they're all squares. */
const boxStyle = computed(() => {
  const d = dims.value;
  if (!d) return {};
  const b = imageBox(frame.value, d.w, d.h);
  return { left: `${b.left * 100}%`, top: `${b.top * 100}%`, width: `${b.width * 100}%`, height: `${b.height * 100}%` };
});

function setZoom(zoom: number): void {
  const d = dims.value;
  if (!d || locked.value) return;
  frame.value = zoomFrame(frame.value, zoom, d.w, d.h);
}
function pan(dx: number, dy: number): void {
  const d = dims.value;
  if (!d || locked.value) return;
  frame.value = panFrame(frame.value, dx, dy, d.w, d.h);
}
function reset(): void {
  const d = dims.value;
  if (!d || locked.value) return;
  frame.value = defaultFrame(d.w, d.h);
}
function fitWhole(): void {
  const d = dims.value;
  if (!d || locked.value) return;
  frame.value = clampFrame({ cx: 0.5, cy: 0.5, zoom: minZ.value }, d.w, d.h);
}

const zoomLabel = computed(() => `${Math.round(frame.value.zoom * 100)}%`);
const sliderValue = computed(() => Math.round(zoomToSlider(frame.value.zoom, minZ.value) * 1000));
function onSlider(e: Event): void {
  setZoom(sliderToZoom(Number((e.target as HTMLInputElement).value) / 1000, minZ.value));
}

// ── Pointer: one pointer drags; two pinch (zoom by spread, pan by midpoint) ──
const stage = ref<HTMLElement | null>(null);
const pointers = new Map<number, { x: number; y: number }>();
let pinchDist = 0;

function spread(): number {
  const [a, b] = [...pointers.values()];
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
}
function midpoint(): { x: number; y: number } {
  const pts = [...pointers.values()];
  return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
}
function onPointerDown(e: PointerEvent): void {
  if (!dims.value || locked.value) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  try { stage.value?.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  pinchDist = pointers.size === 2 ? spread() : 0;
}
function onPointerMove(e: PointerEvent): void {
  if (!pointers.has(e.pointerId) || !dims.value) return;
  const side = stage.value?.clientWidth || 1;
  const before = midpoint();
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const after = midpoint();
  if (pointers.size === 2) {
    const now = spread();
    if (pinchDist > 0 && now > 0) setZoom(frame.value.zoom * (now / pinchDist));
    pinchDist = now;
  }
  pan((after.x - before.x) / side, (after.y - before.y) / side);
}
function onPointerUp(e: PointerEvent): void {
  pointers.delete(e.pointerId);
  pinchDist = pointers.size === 2 ? spread() : 0;
}
function onWheel(e: WheelEvent): void {
  // exp keeps trackpads smooth; one mouse notch (100) is about 16%.
  setZoom(frame.value.zoom * Math.exp(-e.deltaY * 0.0015));
}
function onStageKey(e: KeyboardEvent): void {
  const step = e.shiftKey ? 0.1 : 0.02;
  switch (e.key) {
    case 'ArrowLeft': pan(-step, 0); break;
    case 'ArrowRight': pan(step, 0); break;
    case 'ArrowUp': pan(0, -step); break;
    case 'ArrowDown': pan(0, step); break;
    case '+': case '=': setZoom(frame.value.zoom * 1.1); break;
    case '-': case '_': setZoom(frame.value.zoom / 1.1); break;
    case '0': reset(); break;
    default: return;
  }
  e.preventDefault();
}

// ── Another image, picked inside the dialog ──
const replaceInput = ref<HTMLInputElement | null>(null);
function onReplacePicked(e: Event): void {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (!file.type.startsWith('image/') || (props.accept && !props.accept.split(',').includes(file.type))) {
    localError.value = props.limitsNote ? `That file can't be used. ${props.limitsNote}` : 'Pick an image file.';
    return;
  }
  if (file.size > props.maxBytes) {
    localError.value = `Image too large (${Math.round(props.maxBytes / (1024 * 1024))} MB max)`;
    return;
  }
  localError.value = '';
  currentFile.value = file;
  void openImage(file, null, null);
}

async function save(): Promise<void> {
  if (!img.value || locked.value) return;
  rendering.value = true;
  localError.value = '';
  try {
    const blob = await renderFramedPortrait(img.value, frame.value);
    emit('save', { blob, frame: roundFrame(frame.value), file: currentFile.value });
  } catch {
    localError.value = "Couldn't render the framed image.";
  } finally {
    rendering.value = false;
  }
}

function onOpenChange(open: boolean): void {
  if (!open && !props.busy) emit('cancel');
}
</script>

<template>
  <ModalBase :open="true" :title="title" size="sm" :persistent="locked" @update:open="onOpenChange">
    <div class="pf">
      <p class="pf-hint">
        Drag to move it; zoom with the slider, the mouse wheel or a pinch. The circle is the map token;
        the whole square is the portrait card.
      </p>
      <p v-if="limitsNote" class="pf-hint pf-limits" data-testid="portrait-limits">{{ limitsNote }}</p>
      <div
        ref="stage"
        class="pf-stage"
        :class="{ 'pf-stage--ready': !!img }"
        tabindex="0"
        role="group"
        aria-label="Portrait position: arrow keys move the image, plus and minus zoom, 0 resets"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @lostpointercapture="onPointerUp"
        @wheel.prevent="onWheel"
        @keydown="onStageKey"
      >
        <img v-if="img" :src="img.src" class="pf-img" :style="boxStyle" alt="" draggable="false" crossorigin="anonymous" />
        <div v-else class="pf-empty">{{ loadError || 'Loading image…' }}</div>
        <div class="pf-ring" aria-hidden="true" />
      </div>

      <div class="pf-zoom">
        <button type="button" class="btn btn--sm btn--secondary pf-zoom-btn" aria-label="Zoom out" :disabled="!img || locked" @click="setZoom(frame.zoom / 1.2)">−</button>
        <input
          type="range" min="0" max="1000" step="1"
          class="pf-slider"
          :value="sliderValue"
          :disabled="!img || locked"
          aria-label="Zoom"
          :aria-valuetext="zoomLabel"
          @input="onSlider"
        />
        <button type="button" class="btn btn--sm btn--secondary pf-zoom-btn" aria-label="Zoom in" :disabled="!img || locked" @click="setZoom(frame.zoom * 1.2)">+</button>
        <span class="pf-zoom-label">{{ zoomLabel }}</span>
      </div>

      <div class="pf-row">
        <div class="pf-previews" aria-hidden="true">
          <figure class="pf-preview">
            <div class="pf-thumb pf-thumb--round"><img v-if="img" :src="img.src" :style="boxStyle" alt="" draggable="false" crossorigin="anonymous" /></div>
            <figcaption>Token</figcaption>
          </figure>
          <figure class="pf-preview">
            <div class="pf-thumb pf-thumb--square"><img v-if="img" :src="img.src" :style="boxStyle" alt="" draggable="false" crossorigin="anonymous" /></div>
            <figcaption>Card</figcaption>
          </figure>
        </div>
        <div class="pf-tools">
          <button v-if="allowReplace" type="button" class="btn btn--sm btn--secondary" :disabled="locked" @click="replaceInput?.click()">Choose another image…</button>
          <button v-if="img && minZ < 0.999" type="button" class="btn btn--sm btn--ghost" :disabled="locked" @click="fitWhole">Fit whole image</button>
          <button type="button" class="btn btn--sm btn--ghost" :disabled="!img || locked" @click="reset">Reset</button>
        </div>
        <input ref="replaceInput" type="file" :accept="accept" hidden @change="onReplacePicked" />
      </div>

      <p v-if="shownError" class="pf-error" role="alert">{{ shownError }}</p>
    </div>

    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="emit('cancel')">Cancel</button>
      <button type="button" class="btn btn--primary" :disabled="!img || locked" @click="save">
        {{ busy ? 'Saving…' : rendering ? 'Rendering…' : 'Save' }}
      </button>
    </template>
  </ModalBase>
</template>

<style scoped>
.pf { display: flex; flex-direction: column; gap: var(--space-3, 12px); }
.pf-hint { margin: 0; font-size: var(--text-xs, 12px); color: var(--text-muted); line-height: 1.4; }

.pf-stage {
  position: relative;
  width: min(100%, 320px);
  aspect-ratio: 1;
  margin: 0 auto;
  overflow: hidden;
  border-radius: 8px;
  border: 1px solid var(--border-primary);
  /* Checkerboard: a zoomed-out frame leaves transparent space. */
  background-color: #2b2b2b;
  background-image: conic-gradient(#363636 25%, #272727 0 50%, #363636 0 75%, #272727 0);
  background-size: 16px 16px;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
.pf-stage--ready { cursor: grab; }
.pf-stage--ready:active { cursor: grabbing; }
.pf-stage:focus-visible { outline: 2px solid var(--accent-gold, #c9a227); outline-offset: 2px; }
.pf-img, .pf-thumb img {
  position: absolute;
  max-width: none;
  max-height: none;
  pointer-events: none;
  user-select: none;
  -webkit-user-drag: none;
}
.pf-empty {
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center; text-align: center;
  padding: var(--space-4, 16px);
  color: var(--text-muted); font-size: var(--text-sm, 13px);
}
.pf-ring {
  position: absolute; inset: 0;
  border-radius: 50%;
  border: 2px dashed rgba(255, 255, 255, 0.85);
  filter: drop-shadow(0 0 1px rgba(0, 0, 0, 0.9));
  pointer-events: none;
}

.pf-zoom { display: flex; align-items: center; gap: var(--space-2, 8px); }
.pf-zoom-btn { min-width: 36px; font-size: 16px; line-height: 1; }
.pf-slider { flex: 1; min-width: 0; accent-color: var(--accent-gold, #c9a227); }
.pf-zoom-label { min-width: 3.5em; text-align: right; font-size: var(--text-xs, 12px); color: var(--text-muted); font-variant-numeric: tabular-nums; }

.pf-row { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-3, 12px); flex-wrap: wrap; }
.pf-previews { display: flex; gap: var(--space-3, 12px); }
.pf-preview { margin: 0; display: flex; flex-direction: column; align-items: center; gap: 4px; }
.pf-preview figcaption { font-size: 11px; color: var(--text-muted); }
.pf-thumb {
  position: relative;
  width: 56px; height: 56px;
  overflow: hidden;
  border: 2px solid var(--accent-gold, #c9a227);
  background-color: #2b2b2b;
  background-image: conic-gradient(#363636 25%, #272727 0 50%, #363636 0 75%, #272727 0);
  background-size: 8px 8px;
}
.pf-thumb--round { border-radius: 50%; }
.pf-thumb--square { border-radius: 8px; }
.pf-tools { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }

.pf-error { margin: 0; font-size: var(--text-sm, 13px); color: var(--accent-red, #e06c6c); }
</style>
