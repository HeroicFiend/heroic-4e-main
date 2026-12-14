/**
 * The one way client code writes the clipboard.
 *
 * 0.8.351 (telemetry: "Failed to execute 'writeText' on 'Clipboard': Document is not focused", SheetPage, ×3 in 30
 * days): a raw `navigator.clipboard.writeText` REJECTS when the page is not the focused document (the share button
 * pressed while focus sat in devtools, another window, or an iframe) and HANGS without transient user activation; the
 * sheet's share buttons awaited it bare, so the rejection reached the error reporter and the player saw nothing. Every
 * copy now goes through `copyTextToClipboard` (async API raced against a timeout, then the textarea + execCommand
 * fallback) and the caller gets true/false — never a throw. `copyText` adds the toasts: the caller's success line, or
 * "Copy failed — tap the page and try again".
 *
 * tests/unit/t-hexblade-1105-clipboard.test.ts fails if a raw `navigator.clipboard.writeText(` appears anywhere else.
 */
import { succeededWithin } from './promiseTimeout.js';
import { useToast } from '../composables/useToast.js';

/** How long the async Clipboard API gets before the legacy path takes over. Long enough for a real write
 *  on a slow machine, short enough that a Copy button never looks stuck. */
const CLIPBOARD_TIMEOUT_MS = 1500;

export const COPY_FAILED_MESSAGE = 'Copy failed — tap the page and try again';

/** Clipboard write with a fallback for browsers/contexts without the async
 *  Clipboard API (non-secure origins, older Safari) — a hidden textarea and
 *  execCommand still work there. Resolves false when neither path lands, so
 *  the caller can tell the user to select the text instead.
 *
 *  The async API is raced against a timeout, because it does not always reject: with no transient user
 *  activation (a click the browser did not trust, an unanswered permission prompt) `writeText` stays
 *  pending indefinitely, and awaiting it left the button on "Copying…" with the execCommand fallback never
 *  reached. A hang now falls through exactly as a rejection does. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      if (await succeededWithin(navigator.clipboard.writeText(text), CLIPBOARD_TIMEOUT_MS)) return true;
    }
  } catch { /* fall through to the legacy path */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** Copy `text` and say how it went: `success` (when given) as a success toast, a failure as a warning toast
 *  (`failure: null` keeps a caller's own failure UI). Never throws. */
export async function copyText(text: string, opts: { success?: string | null; failure?: string | null } = {}): Promise<boolean> {
  const ok = await copyTextToClipboard(text);
  const toast = useToast();
  if (ok) {
    if (opts.success) toast.success(opts.success);
  } else if (opts.failure !== null) {
    toast.warn(opts.failure ?? COPY_FAILED_MESSAGE);
  }
  return ok;
}
