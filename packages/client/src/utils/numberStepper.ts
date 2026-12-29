/**
 * The themed stepper of every `<input type="number">` (see "Number inputs: themed stepper" in styles/main.css).
 *
 * The arrows are painted by CSS in a column on the input's right edge; this makes them work. One set of listeners on
 * the document covers every number input the app renders, now or later, without touching any screen's markup:
 * - over an arrow, the input gets `data-ns="up" | "down"` (hover look and an arrow cursor);
 * - pressing one steps the value as the browser's own spin button did — `stepUp()` / `stepDown()`, honouring
 *   min, max and step — and fires `input` and `change`, so `v-model` (and `.lazy`) see it;
 * - holding it repeats after a short pause, like the native buttons.
 */

const REPEAT_DELAY_MS = 400;
const REPEAT_EVERY_MS = 60;

type Zone = 'up' | 'down';

function stepperInput(target: EventTarget | null): HTMLInputElement | null {
  if (!(target instanceof HTMLInputElement) || target.type !== 'number') return null;
  if (target.classList.contains('ns-off')) return null;
  return target;
}

/** Which arrow, if any, is under the point. The column sits inside the border, at the padding box's right edge. */
export function zoneAt(
  x: number, y: number,
  rect: { left: number; right: number; top: number; bottom: number },
  borderRight: number, borderTop: number, borderBottom: number, column: number,
): Zone | null {
  const inner = rect.right - borderRight;
  if (x > inner || x < inner - column) return null;
  const top = rect.top + borderTop;
  const bottom = rect.bottom - borderBottom;
  if (y < top || y > bottom) return null;
  return y < (top + bottom) / 2 ? 'up' : 'down';
}

function zoneOf(input: HTMLInputElement, e: { clientX: number; clientY: number }): Zone | null {
  const cs = getComputedStyle(input);
  // `--ns-up` is set only where the stepper rule applies, so this also covers `.ns-reveal` while it's hidden.
  if (!cs.getPropertyValue('--ns-up').trim()) return null;
  const column = parseFloat(cs.getPropertyValue('--ns-width'));
  if (!(column > 0)) return null;
  return zoneAt(
    e.clientX, e.clientY, input.getBoundingClientRect(),
    parseFloat(cs.borderRightWidth) || 0, parseFloat(cs.borderTopWidth) || 0, parseFloat(cs.borderBottomWidth) || 0,
    column,
  );
}

/** Next value by hand, for `step="any"` (where stepUp/stepDown throw) and for a value the browser can't step. */
export function manualStep(value: string, dir: 1 | -1, min: string, max: string): string {
  const n = parseFloat(value);
  let next = (Number.isFinite(n) ? n : 0) + dir;
  const lo = parseFloat(min);
  const hi = parseFloat(max);
  if (Number.isFinite(lo) && next < lo) next = lo;
  if (Number.isFinite(hi) && next > hi) next = hi;
  return String(next);
}

function step(input: HTMLInputElement, zone: Zone): void {
  const before = input.value;
  const dir = zone === 'up' ? 1 : -1;
  try {
    if (dir === 1) input.stepUp(); else input.stepDown();
  } catch {
    input.value = manualStep(input.value, dir, input.min, input.max);
  }
  if (input.value === before) return;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function canStep(input: HTMLInputElement): boolean {
  return !input.disabled && !input.readOnly;
}

let installed = false;

export function installNumberStepper(doc: Document = document): void {
  if (installed) return;
  installed = true;

  let hovered: HTMLInputElement | null = null;
  let held: { input: HTMLInputElement; zone: Zone; timer: number } | null = null;

  const setHover = (input: HTMLInputElement | null, zone: Zone | null) => {
    if (hovered && hovered !== input) delete hovered.dataset.ns;
    hovered = input;
    if (!input) return;
    if (zone && canStep(input)) input.dataset.ns = zone;
    else delete input.dataset.ns;
  };

  const release = (e?: Event) => {
    // No pointermove follows a finger lifting, so a tap's hover look is cleared here or it would stay lit.
    if (e instanceof PointerEvent && e.pointerType !== 'mouse') setHover(null, null);
    if (!held) return;
    window.clearTimeout(held.timer);
    delete held.input.dataset.nsPressed;
    held = null;
  };

  doc.addEventListener('pointermove', (e) => {
    const input = stepperInput(e.target);
    if (held && (input !== held.input || zoneOf(held.input, e) !== held.zone)) release();
    setHover(input, input ? zoneOf(input, e) : null);
  }, { passive: true });

  doc.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const input = stepperInput(e.target);
    if (!input || !canStep(input)) return;
    const zone = zoneOf(input, e);
    if (!zone) return;
    // Keep the caret and any selection where they are; a mouse press still focuses the field, as the native
    // buttons did. (A touch press leaves focus alone, so a phone keyboard doesn't open for a tap on an arrow.)
    e.preventDefault();
    if (e.pointerType === 'mouse' && doc.activeElement !== input) input.focus({ preventScroll: true });
    release();
    input.dataset.nsPressed = '';
    setHover(input, zone);
    step(input, zone);
    const repeat = () => {
      if (!held) return;
      // The field may have been disabled (a save under way) or taken away while the arrow is held.
      if (!held.input.isConnected || !canStep(held.input)) { release(); return; }
      step(held.input, held.zone);
      held.timer = window.setTimeout(repeat, REPEAT_EVERY_MS);
    };
    held = { input, zone, timer: window.setTimeout(repeat, REPEAT_DELAY_MS) };
  });

  doc.addEventListener('pointerup', release);
  doc.addEventListener('pointercancel', release);
  window.addEventListener('blur', release);
}
