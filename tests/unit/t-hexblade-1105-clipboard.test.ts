/**
 * 0.8.351 (telemetry: "Failed to execute 'writeText' on 'Clipboard': Document is not focused", SheetPage ×3 in 30 days).
 *
 * A raw `navigator.clipboard.writeText` rejects when the page is not the focused document and hangs without user
 * activation; awaited bare, the rejection reached the error reporter. Every client copy goes through
 * packages/client/src/utils/clipboard.ts (timeout + execCommand fallback; true/false, never a throw).
 *   1. no client source outside that helper calls `navigator.clipboard.writeText(` (this test fails on a new one);
 *   2. an unfocused document gives false and a "Copy failed" toast — no throw;
 *   3. a working clipboard gives true and the caller's success toast.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../packages/client/src');
const HELPER = path.join(ROOT, 'utils', 'clipboard.ts');
const RAW = /navigator\s*\.\s*clipboard\s*[?!]?\s*\.\s*writeText\s*\(/;

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(?:ts|vue|js|mts)$/.test(name)) out.push(p);
  }
  return out;
}

test('no raw navigator.clipboard.writeText( in client source outside utils/clipboard.ts', () => {
  const offenders: string[] = [];
  for (const file of sources(ROOT)) {
    if (path.resolve(file) === HELPER) continue;
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (RAW.test(line)) offenders.push(`${path.relative(ROOT, file)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, [], `route these through copyText / copyTextToClipboard (utils/clipboard.ts):\n${offenders.join('\n')}`);
  // The helper itself still holds the one real call.
  assert.match(readFileSync(HELPER, 'utf8'), RAW);
});

function stubBrowser(writeText: (t: string) => Promise<void>, execCommandOk: boolean) {
  const saved = { navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'), document: Object.getOwnPropertyDescriptor(globalThis, 'document') };
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText } }, configurable: true, writable: true });
  const body = { appendChild() {}, removeChild() {} };
  Object.defineProperty(globalThis, 'document', {
    value: { body, createElement: () => ({ style: {}, setAttribute() {}, select() {}, value: '' }), execCommand: () => execCommandOk },
    configurable: true, writable: true,
  });
  return () => {
    if (saved.navigator) Object.defineProperty(globalThis, 'navigator', saved.navigator); else delete (globalThis as Record<string, unknown>).navigator;
    if (saved.document) Object.defineProperty(globalThis, 'document', saved.document); else delete (globalThis as Record<string, unknown>).document;
  };
}

test('an unfocused document: false and a "Copy failed" toast, never a throw', async () => {
  const restore = stubBrowser(() => Promise.reject(new DOMException("Failed to execute 'writeText' on 'Clipboard': Document is not focused.", 'NotAllowedError')), false);
  try {
    const { copyText, COPY_FAILED_MESSAGE } = await import('../../packages/client/src/utils/clipboard.ts');
    const { useToast } = await import('../../packages/client/src/composables/useToast.ts');
    const toast = useToast();
    toast.toasts.value = [];
    assert.equal(await copyText('https://heroic4e.com/c/abc', { success: 'Link copied!' }), false);
    assert.deepEqual(toast.toasts.value.map(t => [t.type, t.message]), [['warning', COPY_FAILED_MESSAGE]]);
    assert.equal(COPY_FAILED_MESSAGE, 'Copy failed — tap the page and try again');
    // A caller with its own failure UI asks for no toast.
    toast.toasts.value = [];
    assert.equal(await copyText('x', { failure: null }), false);
    assert.equal(toast.toasts.value.length, 0);
  } finally { restore(); }
});

test('the legacy path still lands when the async API refuses, and a working clipboard says the caller\'s line', async () => {
  const { copyText } = await import('../../packages/client/src/utils/clipboard.ts');
  const { useToast } = await import('../../packages/client/src/composables/useToast.ts');
  const toast = useToast();
  let restore = stubBrowser(() => Promise.reject(new Error('Document is not focused')), true);
  try {
    toast.toasts.value = [];
    assert.equal(await copyText('a', { success: 'Copied.' }), true);
    assert.deepEqual(toast.toasts.value.map(t => [t.type, t.message]), [['success', 'Copied.']]);
  } finally { restore(); }
  let got = '';
  restore = stubBrowser(async (t) => { got = t; }, false);
  try {
    toast.toasts.value = [];
    assert.equal(await copyText('the text', { success: 'Loot copied' }), true);
    assert.equal(got, 'the text');
    assert.deepEqual(toast.toasts.value.map(t => [t.type, t.message]), [['success', 'Loot copied']]);
  } finally { restore(); }
});
