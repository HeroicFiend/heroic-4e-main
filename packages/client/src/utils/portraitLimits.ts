/**
 * 0.8.351 (B-HBW2; x9Lj8dFfKcZtDoZxi1G0 follow-up): the Monster Builder portrait's real limits, in one place.
 *
 * The reporter asked for the size and format limits in the upload dialog ("If image size, dimensions, or format
 * restrictions exist, they should be clearly documented in the upload interface, with a validation message when an
 * image does not meet those requirements"). They are:
 *  - what the dialog OPENS: a PNG, JPEG, WebP or GIF of up to 25 MB (MonsterBasicsStep → PortraitFramer `maxBytes`);
 *  - what is SAVED: the square you frame, rendered as a WebP between 128 and 1024 pixels a side
 *    (utils/portraitFrame.ts OUTPUT_MIN / OUTPUT_MAX, renderFramedPortrait);
 *  - what Storage ACCEPTS: an image under 4 MB (storage.rules `match /monster-portraits/{uid}/{fileName}`:
 *    `request.resource.size < 4 * 1024 * 1024 && contentType.matches('image/.*')`).
 * tests/unit/monster-portrait-limits-1105.test.ts reads storage.rules and fails if the rule and UPLOAD_MAX_BYTES part.
 */
import { OUTPUT_MIN, OUTPUT_MAX } from './portraitFrame.js';

const MB = 1024 * 1024;

export const MONSTER_PORTRAIT_LIMITS = {
  /** Image types the picker offers and the dialog opens. */
  formats: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const,
  formatNames: 'PNG, JPEG, WebP or GIF',
  /** Largest original the dialog opens (it is framed and shrunk before upload). */
  pickMaxBytes: 25 * MB,
  /** Storage's cap on the uploaded file — storage.rules, monster-portraits. */
  uploadMaxBytes: 4 * MB,
  /** The saved square, in pixels a side. */
  outputMinPx: OUTPUT_MIN,
  outputMaxPx: OUTPUT_MAX,
  outputFormat: 'WebP',
} as const;

const mb = (bytes: number) => `${Math.round(bytes / MB)} MB`;

/** The accept attribute for the file input. */
export const MONSTER_PORTRAIT_ACCEPT = MONSTER_PORTRAIT_LIMITS.formats.join(',');

/** The line the upload control and the framing dialog show. */
export function monsterPortraitLimitsText(l = MONSTER_PORTRAIT_LIMITS): string {
  return `${l.formatNames}, up to ${mb(l.pickMaxBytes)}. You frame a square and it is saved as a ${l.outputFormat} `
    + `of ${l.outputMinPx}–${l.outputMaxPx} pixels a side (the upload limit is ${mb(l.uploadMaxBytes)}).`;
}

/** Why a picked file cannot be used, or null when it can. */
export function monsterPortraitPickError(file: { type?: string | null; size: number; name?: string | null }, l = MONSTER_PORTRAIT_LIMITS): string | null {
  const type = String(file.type ?? '').toLowerCase();
  if (!(l.formats as readonly string[]).includes(type)) {
    const ext = String(file.name ?? '').split('.').pop()?.toUpperCase();
    return `${ext && ext !== String(file.name ?? '').toUpperCase() ? `A .${ext.toLowerCase()} file` : 'That file'} can't be used: pick a ${l.formatNames} image.`;
  }
  if (file.size > l.pickMaxBytes) {
    return `That image is ${(file.size / MB).toFixed(1)} MB; the largest that can be opened is ${mb(l.pickMaxBytes)}.`;
  }
  return null;
}

/** Why the framed image cannot be uploaded, or null when it can (Storage refuses one of 4 MB or more). */
export function monsterPortraitUploadError(blob: { size: number }, l = MONSTER_PORTRAIT_LIMITS): string | null {
  return blob.size >= l.uploadMaxBytes
    ? `The framed portrait came out at ${(blob.size / MB).toFixed(1)} MB; the upload limit is ${mb(l.uploadMaxBytes)}. Zoom in a little and save again.`
    : null;
}
