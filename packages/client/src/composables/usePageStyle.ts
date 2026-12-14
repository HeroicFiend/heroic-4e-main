/**
 * A document-level <style> that exists only while the calling component is mounted — for @page rules, which a
 * component's scoped CSS cannot scope: Vite keeps a route's stylesheet in the document after you leave the
 * route, so a static @page in one page's <style> governs every print made afterwards (0.8.317: the Power Card
 * Studio's 0.1in margin reached the sheet printouts once the studio had been opened). The rule is written at
 * setup, rewritten when `css()` changes, and removed on unmount.
 */
import { onUnmounted, watch } from 'vue';

export function usePageStyle(css: () => string | null | undefined, marker = 'data-page-style'): void {
  let el: HTMLStyleElement | null = null;
  watch(css, (text) => {
    if (typeof document === 'undefined') return;
    if (!el) {
      el = document.createElement('style');
      el.setAttribute(marker, '');
      document.head.appendChild(el);
    }
    el.textContent = text ?? '';
  }, { immediate: true });
  onUnmounted(() => { el?.remove(); el = null; });
}
