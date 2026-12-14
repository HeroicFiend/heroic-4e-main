/**
 * useToast — lightweight toast notification system.
 *
 * Provides a reactive queue of toast messages with auto-dismiss.
 * Import useToast() in any component to show notifications.
 * ToastContainer.vue renders them (mount once in App or layout).
 *
 * Update 2 (A6, the kit's rule for toasts): at most three; a message stays long enough to be read (the time grows
 * with its length — a two-line "Short rest: … are back for Matrix Cleric, Matrix Paladin" used to vanish in 3.5 s);
 * a long one stays until it is closed; and a toast under the pointer or a finger does not disappear while it is being
 * read. Where they are drawn (top centre, never over a dialog's buttons) is ToastContainer's.
 */

import { ref } from 'vue';

export interface Toast {
  id: number;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
  /** Milliseconds on screen; 0 = until closed. */
  duration: number;
  /** Optional inline action ("Undo") — clicking runs it and dismisses. */
  action?: { label: string; handler: () => void };
}

const toasts = ref<Toast[]>([]);
let nextId = 0;

export const MAX_VISIBLE = 3;
/** A message longer than this stays until it is closed. */
export const STICKY_OVER_CHARS = 180;
const BASE_MS: Record<Toast['type'], number> = { info: 3500, success: 3500, warning: 4500, error: 5000 };

/**
 * How long a toast stays: its type's base, or the time it takes to read it (about 60 ms a character on top of a
 * second and a half) when that is longer, to a ceiling of 12 s; a toast with a button gets at least 6 s; a message
 * over `STICKY_OVER_CHARS` stays until closed (0). A caller's explicit duration wins, and may only make it longer
 * than the reading time — never shorter.
 */
export function toastDuration(message: string, type: Toast['type'], hasAction: boolean, explicit?: number): number {
  const chars = message.trim().length;
  if (explicit === 0) return 0;
  if (chars > STICKY_OVER_CHARS && !hasAction) return 0;
  const reading = Math.min(12000, 1500 + chars * 60);
  const base = Math.max(BASE_MS[type], hasAction ? 6000 : 0);
  return Math.max(base, reading, explicit ?? 0);
}

const timers = new Map<number, { handle: ReturnType<typeof setTimeout> | null; endsAt: number; left: number }>();

function remove(id: number): void {
  const t = timers.get(id);
  if (t?.handle) clearTimeout(t.handle);
  timers.delete(id);
  toasts.value = toasts.value.filter(x => x.id !== id);
}
function arm(id: number, ms: number): void {
  if (ms <= 0) { timers.set(id, { handle: null, endsAt: 0, left: 0 }); return; }
  timers.set(id, { handle: setTimeout(() => remove(id), ms), endsAt: Date.now() + ms, left: ms });
}

function addToast(message: string, type: Toast['type'] = 'info', explicit?: number, action?: Toast['action']) {
  const id = nextId++;
  const duration = toastDuration(message, type, !!action, explicit);
  // The same words already on screen: one toast, its clock started again (a press repeated three times was three toasts).
  const same = toasts.value.find(t => t.message === message && t.type === type);
  if (same) { const old = timers.get(same.id); if (old?.handle) clearTimeout(old.handle); arm(same.id, same.duration); return; }
  toasts.value.push({ id, message, type, duration, action });
  // Cap visible toasts: the oldest goes.
  while (toasts.value.length > MAX_VISIBLE) remove(toasts.value[0].id);
  arm(id, duration);
}

export function useToast() {
  return {
    toasts,
    info: (msg: string, action?: Toast['action'], duration?: number) => addToast(msg, 'info', duration, action),
    success: (msg: string, action?: Toast['action']) => addToast(msg, 'success', undefined, action),
    warn: (msg: string) => addToast(msg, 'warning'),
    error: (msg: string) => addToast(msg, 'error'),
    dismiss: (id: number) => remove(id),
    /** The pointer is on it: its clock stops. */
    pause: (id: number) => {
      const t = timers.get(id);
      if (!t?.handle) return;
      clearTimeout(t.handle);
      timers.set(id, { handle: null, endsAt: 0, left: Math.max(800, t.endsAt - Date.now()) });
    },
    /** The pointer left: what was left of its time, and never less than a moment. */
    resume: (id: number) => {
      const t = timers.get(id);
      const toast = toasts.value.find(x => x.id === id);
      if (!t || t.handle || !toast || toast.duration === 0) return;
      arm(id, Math.max(800, t.left));
    },
  };
}
