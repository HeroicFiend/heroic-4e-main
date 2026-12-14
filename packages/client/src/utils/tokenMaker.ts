/**
 * Token maker (roadmap G1): portrait → ringed VTT token PNG.
 *
 * Renders a circular-cropped portrait inside a colored double ring on a
 * transparent canvas — the standard token look every VTT understands.
 * 512×512 so it stays crisp on Foundry/Roll20 grids too (portable-data
 * ethos: your art shouldn't be locked in here either).
 */

export interface TokenOptions {
  /** Ring color (defaults to the site's gold). */
  ringColor?: string;
  /** Output size in px (square). */
  size?: number;
}

/** Same-origin proxy fallback for Firebase Storage URLs — some networks
 *  and extensions block firebasestorage.googleapis.com outright (the black
 *  map-background failure; a user's token render 403). The proxy only
 *  accepts our own bucket, so anything else just fails as before. */
export function storageProxyUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname !== 'firebasestorage.googleapis.com') return null;
    return `/api/map-image?u=${encodeURIComponent(url)}`;
  } catch { return null; }
}

function loadOnce(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('portrait failed to load for token rendering'));
    img.src = url;
  });
}

/** Load an image URL (same-origin or CORS-enabled — Firebase Storage is),
 *  retrying through the same-origin proxy when the direct load fails.
 *  The portrait framer uses it too: the canvas it draws on must stay untainted. */
export async function loadImage(url: string): Promise<HTMLImageElement> {
  try {
    return await loadOnce(url);
  } catch (e) {
    const proxied = storageProxyUrl(url);
    if (!proxied) throw e;
    return loadOnce(proxied);
  }
}

export async function makeTokenPng(portraitUrl: string, opts: TokenOptions = {}): Promise<string> {
  const size = opts.size ?? 512;
  const ringColor = opts.ringColor ?? '#c9a227';
  const img = await loadImage(portraitUrl);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d unavailable');

  const cx = size / 2;
  const ringOuter = size / 2 - 2;          // 2px breathing room for AA
  const ringWidth = size * 0.045;          // ~23px at 512
  const innerR = ringOuter - ringWidth;

  // Portrait, cover-fit into the inner circle.
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cx, innerR, 0, Math.PI * 2);
  ctx.clip();
  const scale = Math.max((innerR * 2) / img.width, (innerR * 2) / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  ctx.drawImage(img, cx - w / 2, cx - h / 2, w, h);
  ctx.restore();

  // Double ring: colored band between two thin dark edges — reads as a
  // token at any zoom, on any map brightness.
  ctx.lineWidth = ringWidth;
  ctx.strokeStyle = ringColor;
  ctx.beginPath();
  ctx.arc(cx, cx, innerR + ringWidth / 2, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = Math.max(2, size * 0.006);
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  for (const r of [innerR, ringOuter]) {
    ctx.beginPath();
    ctx.arc(cx, cx, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  return canvas.toDataURL('image/png');
}

/** Trigger a browser download of the rendered token. */
export function downloadDataUrl(dataUrl: string, fileName: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = fileName;
  a.click();
}
