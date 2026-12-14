/**
 * v-search-highlight="query" — marks the words of a builder search query
 * inside an element (searching "Dazed" found the power but
 * nothing on the card said where).
 *
 * Uses the CSS Custom Highlight API: Ranges over the element's existing
 * text nodes, painted by `::highlight(h4e-search)` in main.css. Nothing is
 * inserted into the DOM — no <mark> wrappers, no v-html — so Vue's
 * patching, links and click handlers inside cards are untouched. Browsers
 * without the API (Safari < 17.2) simply show no highlight.
 *
 * Register locally: `import { vSearchHighlight } from '…/searchHighlight'`
 * in <script setup>, then `<div v-search-highlight="searchText">`.
 */
import type { Directive } from 'vue';
import { findHighlightRanges, highlightTerms, MAX_HIGHLIGHT_RANGES } from '../utils/searchQuery.js';

const HIGHLIGHT_NAME = 'h4e-search';

interface State {
  terms: string[];
  ranges: Range[];
  observer: MutationObserver | null;
  scheduled: number | null;
}

const states = new Map<HTMLElement, State>();

function supported(): boolean {
  return typeof CSS !== 'undefined' && 'highlights' in CSS
    && typeof (globalThis as any).Highlight === 'function';
}

function publish(): void {
  const all: Range[] = [];
  for (const s of states.values()) {
    for (const r of s.ranges) { if (all.length >= MAX_HIGHLIGHT_RANGES) break; all.push(r); }
  }
  const registry = (CSS as any).highlights as Map<string, unknown>;
  if (all.length === 0) { registry.delete(HIGHLIGHT_NAME); return; }
  registry.set(HIGHLIGHT_NAME, new (globalThis as any).Highlight(...all));
}

function collect(el: HTMLElement, terms: string[]): Range[] {
  if (terms.length === 0) return [];
  const out: Range[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const p = node.parentElement;
      if (!p) return NodeFilter.FILTER_REJECT;
      const tag = p.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'INPUT') return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let n = walker.nextNode(); n && out.length < MAX_HIGHLIGHT_RANGES; n = walker.nextNode()) {
    const text = n.nodeValue ?? '';
    for (const [a, b] of findHighlightRanges(text, terms)) {
      if (out.length >= MAX_HIGHLIGHT_RANGES) break;
      const r = document.createRange();
      r.setStart(n, a);
      r.setEnd(n, b);
      out.push(r);
    }
  }
  return out;
}

function refresh(el: HTMLElement): void {
  const s = states.get(el);
  if (!s) return;
  s.scheduled = null;
  s.ranges = collect(el, s.terms);
  publish();
}

function schedule(el: HTMLElement): void {
  const s = states.get(el);
  if (!s || s.scheduled != null) return;
  s.scheduled = requestAnimationFrame(() => refresh(el));
}

function setTerms(el: HTMLElement, query: unknown): void {
  const s = states.get(el);
  if (!s) return;
  const next = highlightTerms(typeof query === 'string' ? query : '');
  const same = next.length === s.terms.length && next.every((t, i) => t === s.terms[i]);
  s.terms = next;
  if (!same) schedule(el);
}

export const vSearchHighlight: Directive<HTMLElement, string | null | undefined> = {
  mounted(el, binding) {
    if (!supported()) return;
    const state: State = { terms: [], ranges: [], observer: null, scheduled: null };
    states.set(el, state);
    // Cards fill in asynchronously and lists re-render on every keystroke;
    // re-collect whenever the subtree's text changes.
    state.observer = new MutationObserver(() => { if (state.terms.length) schedule(el); else if (state.ranges.length) schedule(el); });
    state.observer.observe(el, { childList: true, subtree: true, characterData: true });
    setTerms(el, binding.value);
  },
  updated(el, binding) {
    if (!states.has(el)) return;
    setTerms(el, binding.value);
    schedule(el);
  },
  beforeUnmount(el) {
    const s = states.get(el);
    if (!s) return;
    s.observer?.disconnect();
    if (s.scheduled != null) cancelAnimationFrame(s.scheduled);
    states.delete(el);
    publish();
  },
};
