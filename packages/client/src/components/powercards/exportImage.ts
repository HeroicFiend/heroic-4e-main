/**
 * Dependency-free DOM → PNG export.
 *
 * Clones the card node, inlines every computed style (resolving CSS custom
 * properties and theme to concrete values), wraps it in an SVG foreignObject,
 * rasterises via an Image + canvas, and returns a PNG data URL. The cards use
 * only system fonts and concrete colours with no external resources, so the
 * canvas never taints and toDataURL succeeds.
 */

function inlineStyles(src: Element, dest: Element): void {
  const cs = window.getComputedStyle(src);
  let cssText = '';
  for (let i = 0; i < cs.length; i++) {
    const key = cs[i];
    cssText += `${key}:${cs.getPropertyValue(key)};`;
  }
  (dest as HTMLElement).style.cssText = cssText;
  const srcKids = src.children;
  const destKids = dest.children;
  for (let i = 0; i < srcKids.length; i++) {
    inlineStyles(srcKids[i], destKids[i]);
  }
}

export async function nodeToPngDataUrl(el: HTMLElement, scale = 2): Promise<string> {
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const clone = el.cloneNode(true) as HTMLElement;
  inlineStyles(el, clone);
  // Neutralise transforms/margins on the root so it sits at 0,0.
  clone.style.margin = '0';
  clone.style.transform = 'none';

  const xml = new XMLSerializer().serializeToString(clone);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
    `<foreignObject x="0" y="0" width="${w}" height="${h}">` +
    `<div xmlns="http://www.w3.org/1999/xhtml">${xml}</div>` +
    `</foreignObject></svg>`;

  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  const img = new Image();
  img.width = w;
  img.height = h;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Failed to rasterise card'));
    img.src = url;
  });

  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * scale);
  canvas.height = Math.ceil(h * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unsupported');
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0);
  return canvas.toDataURL('image/png');
}

export function downloadDataUrl(dataUrl: string, filename: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function safeFileName(name: string): string {
  return (name || 'power-card').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'power-card';
}
