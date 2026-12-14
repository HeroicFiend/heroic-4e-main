/**
 * Downscale/re-encode an image data URL until it fits a byte budget.
 *
 * Imported map backgrounds ride inside the map document (Firestore ~1MiB
 * doc limit) and the localStorage autosave — a raw phone-camera JPG blows
 * both. Battle maps compress well: 2048px @ JPEG 0.8 is visually fine on
 * a VTT grid.
 *
 * Returns the original URL when it already fits; otherwise the smallest
 * attempt (even if still over budget — a background that saves at reduced
 * quality beats one that silently vanishes).
 */
export async function compressImageDataUrl(
  dataUrl: string,
  maxBytes = 700_000,
  maxDim = 2048,
): Promise<string> {
  if (dataUrl.length <= maxBytes) return dataUrl;

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('image failed to decode for compression'));
    el.src = dataUrl;
  });

  let scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  let quality = 0.8;
  let best = dataUrl;
  for (let attempt = 0; attempt < 4; attempt++) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return best;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL('image/jpeg', quality);
    if (out.length < best.length) best = out;
    if (out.length <= maxBytes) return out;
    quality = Math.max(0.5, quality - 0.15);
    scale *= 0.8;
  }
  return best;
}
