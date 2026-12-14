/**
 * Campaign messaging attachments — the pure half (plans/messaging/MESSAGING-PLAN.md, D8).
 *
 * Which files may be attached, how big an image becomes after the browser resize, and the safe object name it is
 * stored under. The browser half (decode, canvas, upload) lives in firebaseMessaging.ts; everything here is plain
 * data so tests/unit/messaging-files.test.ts can pin it.
 *
 * The limits mirror storage.rules and firestore.rules exactly: JPEG/PNG/WebP/GIF images and PDFs, 10 MB each after
 * resizing, at most 4 per message, the stored name one path segment of 200 characters or fewer.
 */
import {
  ATTACHMENT_IMAGE_TYPES, ATTACHMENT_MAX_BYTES, ATTACHMENT_TYPES, IMAGE_MAX_EDGE, MESSAGE_MAX_ATTACHMENTS,
  attachmentPrefix,
  type AttachmentContentType,
} from '@heroic4e/shared';

const EXTENSION_TYPES: Record<string, AttachmentContentType> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', pjpeg: 'image/jpeg',
  png: 'image/png', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf',
};

const TYPE_EXTENSION: Record<AttachmentContentType, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf',
};

export const ATTACHMENT_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,application/pdf,.jpg,.jpeg,.png,.webp,.gif,.pdf';

/** Longest stored display name (the rules allow 200; the object name is shorter still). */
const NAME_MAX = 200;
const OBJECT_BASE_MAX = 100;

export function isAttachmentType(t: string): t is AttachmentContentType {
  return (ATTACHMENT_TYPES as readonly string[]).includes(t);
}

export function isImageType(t: string): boolean {
  return (ATTACHMENT_IMAGE_TYPES as readonly string[]).includes(t);
}

function extensionOf(name: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(name ?? ''));
  return m ? m[1].toLowerCase() : '';
}

/**
 * The attachment type of a picked file: its own MIME type when that is one we take, else its extension (some
 * browsers report '' for a file dragged from the desktop). Null = not attachable.
 */
export function attachmentTypeOf(file: { name: string; type: string }): AttachmentContentType | null {
  const t = String(file.type ?? '').toLowerCase();
  if (t === 'image/jpg' || t === 'image/pjpeg') return 'image/jpeg';
  if (isAttachmentType(t)) return t;
  if (t && t !== 'application/octet-stream') return null;
  return EXTENSION_TYPES[extensionOf(file.name)] ?? null;
}

/** Why this size can't be sent (null = fine). */
export function attachmentSizeError(size: number): string | null {
  if (!(size > 0)) return 'The file is empty.';
  if (size > ATTACHMENT_MAX_BYTES) return `It is ${formatBytes(size)}; the limit is ${formatBytes(ATTACHMENT_MAX_BYTES)}.`;
  return null;
}

/**
 * A link a card may open (http(s) only). A shared handout's url comes from a document a campaign member wrote, so
 * it never goes into an href unchecked; the check itself lives with the site's other address checks.
 */
export { httpUrlOrNull } from './safeUrl.js';

/** "3.2 MB", "840 KB", "12 B". */
export function formatBytes(n: number): string {
  if (!(n > 0)) return '0 B';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  if (n >= 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${n} B`;
}

/**
 * The size an image is drawn at: the long side at most `max` pixels, the aspect kept, whole pixels, never scaled
 * up. `scaled` says whether it changed.
 */
export function fitWithin(width: number, height: number, max = IMAGE_MAX_EDGE): { width: number; height: number; scaled: boolean } {
  const w = Math.max(1, Math.round(width || 1));
  const h = Math.max(1, Math.round(height || 1));
  const long = Math.max(w, h);
  if (long <= max) return { width: w, height: h, scaled: false };
  const k = max / long;
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)), scaled: true };
}

/**
 * What the browser does with a picked file before upload. JPEG/PNG/WebP are always re-encoded (at 2,048 px on the
 * long side or smaller), which also strips their metadata — a phone photo's GPS position never leaves the device.
 * GIFs pass through untouched (re-encoding would lose the animation); PDFs pass through.
 */
export function uploadPlan(contentType: AttachmentContentType): 'reencode' | 'passthrough' {
  return contentType === 'image/gif' || contentType === 'application/pdf' ? 'passthrough' : 'reencode';
}

/** The display name with its extension matching the stored type ("photo.heic.jpg" never happens: the extension is
 *  replaced, and a name without one gains it). Clipped to the rules' 200 characters. */
export function displayNameFor(name: string, contentType: AttachmentContentType): string {
  const ext = TYPE_EXTENSION[contentType];
  const raw = String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const base = (raw.replace(/\.[A-Za-z0-9]{1,5}$/, '') || (isImageType(contentType) ? 'image' : 'document')).trim();
  const clippedBase = base.length > NAME_MAX - ext.length - 1 ? base.slice(0, NAME_MAX - ext.length - 1) : base;
  return `${clippedBase}.${ext}`;
}

/**
 * The Storage object name: one path segment (no slashes, no control characters, none of the characters Cloud
 * Storage discourages), letters/digits/space/._-() only, 100 characters of base at most, with the type's
 * extension. firestore.rules checks the path as `campaign-messages/{cid}/{tid}/[^/]+/[^/]+`.
 */
export function safeObjectName(name: string, contentType: AttachmentContentType): string {
  const ext = TYPE_EXTENSION[contentType];
  const base = String(name ?? '').replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N} ._()-]+/gu, '_')
    .replace(/_+/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[\s._]+|[\s._]+$/g, '')
    .slice(0, OBJECT_BASE_MAX)
    .trim();
  return `${base || (isImageType(contentType) ? 'image' : 'document')}.${ext}`;
}

export interface AttachmentPickResult {
  /** The files to stage, in pick order, within the per-message limit. */
  accepted: Array<{ file: File; contentType: AttachmentContentType }>;
  /** One line per file left out, ready to show. */
  rejected: string[];
}

/**
 * Sort a pick into files to stage and lines to show for the rest: wrong type, over the per-message count (4), or
 * (for types that pass through unresized) over 10 MB. Images that get re-encoded are size-checked after the resize.
 */
export function sortAttachmentPick(files: ReadonlyArray<File>, alreadyStaged: number): AttachmentPickResult {
  const accepted: AttachmentPickResult['accepted'] = [];
  const rejected: string[] = [];
  let room = Math.max(0, MESSAGE_MAX_ATTACHMENTS - alreadyStaged);
  for (const file of files) {
    const contentType = attachmentTypeOf(file);
    if (!contentType) { rejected.push(`${file.name}: only JPEG, PNG, WebP or GIF images and PDFs can be attached.`); continue; }
    if (room <= 0) { rejected.push(`${file.name}: a message can carry ${MESSAGE_MAX_ATTACHMENTS} attachments at most.`); continue; }
    if (uploadPlan(contentType) === 'passthrough') {
      const err = attachmentSizeError(file.size);
      if (err) { rejected.push(`${file.name}: ${err}`); continue; }
    }
    accepted.push({ file, contentType });
    room--;
  }
  return { accepted, rejected };
}

// ── 0.8.349: discarded sends and handout shares ─────────────────────────────

/**
 * The uploads of a failed message the sender discards, which the client deletes again: only paths under this
 * conversation's own prefix with no empty, `.` or `..` segment and no backslash (the same test the soft-delete
 * function applies). storage.rules lets only the uploader delete, so a path copied from someone else fails safely.
 */
export function discardableAttachmentPaths(
  cid: string,
  tid: string,
  attachments: ReadonlyArray<{ path?: unknown }> | null | undefined,
): string[] {
  const prefix = attachmentPrefix(cid, tid);
  const out: string[] = [];
  for (const a of attachments ?? []) {
    const p = typeof a?.path === 'string' ? a.path : '';
    if (!p.startsWith(prefix) || p.length <= prefix.length) continue;
    if (p.includes('\\') || p.split('/').some(seg => seg === '' || seg === '.' || seg === '..')) continue;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

/**
 * Who a handout share has to add to the material's sharedWith: the recipients not already on it. A handout shared
 * with 'all' needs nobody (arrayUnion would turn 'all' into a list, so it must never be written then).
 */
export function materialGrantAdditions(sharedWith: unknown, uids: ReadonlyArray<string>): string[] {
  if (sharedWith === 'all') return [];
  const current = Array.isArray(sharedWith) ? sharedWith.filter((u): u is string => typeof u === 'string') : [];
  return [...new Set(uids)].filter(u => typeof u === 'string' && u !== '' && !current.includes(u));
}
