/**
 * Search-term highlighting over rendered entry HTML. Walks TEXT nodes only
 * (markup and links stay intact) and wraps matches in <mark class="kw-hl">.
 * Substring matching, case-insensitive; terms under 3 chars skipped; at most
 * 6 terms. Shared by EntryDetailModal (split pane) and EntryDetailPage
 * (mobile / deep-link flow — highlights were missing there).
 *
 * Callers style the marks themselves (scoped `:deep(mark.kw-hl)`).
 */

export function clearKeywordHighlights(root: HTMLElement): void {
  for (const m of Array.from(root.querySelectorAll('mark.kw-hl'))) {
    const parent = m.parentNode;
    m.replaceWith(document.createTextNode(m.textContent ?? ''));
    parent?.normalize();
  }
}

export function applyKeywordHighlights(
  root: HTMLElement,
  query: string,
  opts?: { excludeSelector?: string },
): void {
  const exclude = 'mark.kw-hl, script, style, input, textarea'
    + (opts?.excludeSelector ? `, ${opts.excludeSelector}` : '');
  clearKeywordHighlights(root);
  const terms = (query ?? '')
    .split(/\s+/)
    .map(t => t.trim())
    .filter(t => t.length >= 3)
    .slice(0, 6)
    .map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (terms.length === 0) return;
  const rx = new RegExp(`(${terms.join('|')})`, 'gi');
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      const p = n.parentElement;
      if (!p || p.closest(exclude)) return NodeFilter.FILTER_REJECT;
      return rx.test(n.nodeValue ?? '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const hits: Node[] = [];
  while (walker.nextNode()) hits.push(walker.currentNode);
  for (const node of hits) {
    const frag = document.createDocumentFragment();
    let last = 0;
    const text = node.nodeValue ?? '';
    rx.lastIndex = 0;
    for (let m = rx.exec(text); m; m = rx.exec(text)) {
      frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      const mark = document.createElement('mark');
      mark.className = 'kw-hl';
      mark.textContent = m[0];
      frag.appendChild(mark);
      last = m.index + m[0].length;
    }
    frag.appendChild(document.createTextNode(text.slice(last)));
    node.parentNode?.replaceChild(frag, node);
  }
}
