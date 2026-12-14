/**
 * In-app confirm dialog — replacement for window.confirm().
 *
 * Native confirm() can be permanently suppressed by the browser
 * ("prevent this page from creating additional dialogs"), after which it
 * returns false forever and silently bricks whatever it guards. This one
 * renders as a real modal, and callers that pass a `skipKey` get the
 * classic "don't ask me again" checkbox, persisted per-key.
 *
 * Singleton: <ConfirmDialog /> is mounted once in AppLayout; any page can
 *   const { confirmDialog } = useConfirmDialog();
 *   if (!(await confirmDialog({ title, message, skipKey }))) return;
 */
import { reactive } from 'vue';

/** lane V (Discord): the confirm box's stacking layer. It is opened from inside other dialogs — the Map
 *  Builder's Load list (z-index 2000) among a dozen at 1100–3000 — and at the shared modal layer (1000) it drew behind
 *  them: deleting a saved map dimmed the screen and nothing could be clicked. Above all of them (the app's highest
 *  fixed layer is 9999). */
export const CONFIRM_DIALOG_Z = 10002;

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Enables "don't ask me again" — the choice persists under this key. */
  skipKey?: string;
  /** Prompt mode (promptDialog): renders a text input in the modal. */
  input?: { initial?: string; placeholder?: string };
}

const SKIP_PREFIX = 'h4e-confirm-skip:';

interface ConfirmState {
  open: boolean;
  req: ConfirmRequest | null;
  dontAsk: boolean;
  inputValue: string;
  resolve: ((ok: boolean) => void) | null;
}

const state = reactive<ConfirmState>({ open: false, req: null, dontAsk: false, inputValue: '', resolve: null });

function settle(ok: boolean) {
  if (ok && state.dontAsk && state.req?.skipKey) {
    try { localStorage.setItem(SKIP_PREFIX + state.req.skipKey, '1'); } catch { /* private mode */ }
  }
  state.resolve?.(ok);
  state.open = false;
  state.req = null;
  state.resolve = null;
}

/** Directly importable — the dialog is a module-level singleton, so call
 *  sites don't need the composable ceremony:
 *    import { confirmDialog } from '…/useConfirmDialog.js';
 *    if (!(await confirmDialog({ title, message }))) return; */
export function confirmDialog(req: ConfirmRequest): Promise<boolean> {
  if (req.skipKey) {
    try {
      if (localStorage.getItem(SKIP_PREFIX + req.skipKey) === '1') return Promise.resolve(true);
    } catch { /* private mode — just ask */ }
  }
  // A dialog is already up (shouldn't happen) — treat the new ask as declined.
  if (state.open) return Promise.resolve(false);
  state.req = req;
  state.dontAsk = false;
  state.open = true;
  return new Promise<boolean>(resolve => { state.resolve = resolve; });
}

/** Prompt variant — replacement for window.prompt(). Resolves the entered
 *  text on confirm, null on cancel. */
export function promptDialog(req: Omit<ConfirmRequest, 'skipKey'>): Promise<string | null> {
  if (state.open) return Promise.resolve(null);
  state.req = { ...req, input: req.input ?? {} };
  state.dontAsk = false;
  state.inputValue = req.input?.initial ?? '';
  state.open = true;
  return new Promise<string | null>(resolve => {
    state.resolve = (ok: boolean) => resolve(ok ? state.inputValue : null);
  });
}

export function useConfirmDialog() {
  return { confirmDialog, confirmState: state, settle };
}
