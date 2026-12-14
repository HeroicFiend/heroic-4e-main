/**
 * Minimal random-access ZIP reader for huge archives.
 *
 * R20Exporter campaign zips run to gigabytes (KotS: 1.4GB, 8,278 files) —
 * loading the whole archive into memory to unzip it (the jszip/fflate
 * model) dies on tablets and strains desktops. This reader never holds
 * more than the central directory plus the entries actually requested:
 * File.slice() gives us random access, and the browser's native
 * DecompressionStream('deflate-raw') inflates individual entries.
 *
 * Supports the classic ZIP format plus the ZIP64 end-of-central-directory
 * (sizes/offsets past 4GB aren't expected from R20Exporter, but the EOCD64
 * shows up on some writers regardless of size). No encryption, no
 * spanned archives — import surfaces reject those with a clear message.
 */

export interface ZipEntry {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
  /** 0 = stored, 8 = deflate. */
  method: number;
  /** Offset of the LOCAL file header (not the data). */
  headerOffset: number;
}

const EOCD_SIG = 0x06054b50;
const EOCD64_LOC_SIG = 0x07064b50;
const EOCD64_SIG = 0x06064b50;
const CDFH_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

async function sliceBuf(file: Blob, start: number, end: number): Promise<DataView> {
  const buf = await file.slice(start, end).arrayBuffer();
  return new DataView(buf);
}

/** Read the central directory of `file`. Throws with a readable message on
 *  non-zip input. */
export async function readZipDirectory(file: Blob): Promise<ZipEntry[]> {
  // EOCD lives in the last 22..(22+65535) bytes (variable-length comment).
  const tailLen = Math.min(file.size, 22 + 65535);
  const tail = await sliceBuf(file, file.size - tailLen, file.size);
  let eocdPos = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === EOCD_SIG) { eocdPos = i; break; }
  }
  if (eocdPos < 0) throw new Error('not a ZIP archive (no end-of-central-directory record)');

  let entryCount = tail.getUint16(eocdPos + 10, true);
  let cdSize = tail.getUint32(eocdPos + 12, true);
  let cdOffset = tail.getUint32(eocdPos + 16, true);

  // ZIP64: sentinel values redirect through the EOCD64 locator.
  if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const locPos = (file.size - tailLen) + eocdPos - 20;
    const loc = await sliceBuf(file, locPos, locPos + 20);
    if (loc.getUint32(0, true) !== EOCD64_LOC_SIG) {
      throw new Error('ZIP64 archive without a locator record');
    }
    const eocd64Off = Number(loc.getBigUint64(8, true));
    const e64 = await sliceBuf(file, eocd64Off, eocd64Off + 56);
    if (e64.getUint32(0, true) !== EOCD64_SIG) {
      throw new Error('ZIP64 end-of-central-directory record is corrupt');
    }
    entryCount = Number(e64.getBigUint64(32, true));
    cdSize = Number(e64.getBigUint64(40, true));
    cdOffset = Number(e64.getBigUint64(48, true));
  }

  const cd = await sliceBuf(file, cdOffset, cdOffset + cdSize);
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < entryCount && p + 46 <= cd.byteLength; i++) {
    if (cd.getUint32(p, true) !== CDFH_SIG) break;
    const method = cd.getUint16(p + 10, true);
    let compressedSize = cd.getUint32(p + 20, true);
    let uncompressedSize = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    let headerOffset = cd.getUint32(p + 42, true);
    const name = decoder.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));

    // ZIP64 extra field carries the real values when the classic ones overflow.
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || headerOffset === 0xffffffff) {
      let ep = p + 46 + nameLen;
      const extraEnd = ep + extraLen;
      while (ep + 4 <= extraEnd) {
        const tag = cd.getUint16(ep, true);
        const size = cd.getUint16(ep + 2, true);
        if (tag === 0x0001) {
          let fp = ep + 4;
          if (uncompressedSize === 0xffffffff) { uncompressedSize = Number(cd.getBigUint64(fp, true)); fp += 8; }
          if (compressedSize === 0xffffffff) { compressedSize = Number(cd.getBigUint64(fp, true)); fp += 8; }
          if (headerOffset === 0xffffffff) { headerOffset = Number(cd.getBigUint64(fp, true)); fp += 8; }
          break;
        }
        ep += 4 + size;
      }
    }

    entries.push({ name, compressedSize, uncompressedSize, method, headerOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Extract one entry's bytes. */
export async function readZipEntry(file: Blob, entry: ZipEntry): Promise<Uint8Array> {
  // The local header repeats name/extra with its OWN lengths (they can
  // differ from the central directory's) — read it to find the data start.
  const lh = await sliceBuf(file, entry.headerOffset, entry.headerOffset + 30);
  if (lh.getUint32(0, true) !== LFH_SIG) throw new Error(`corrupt local header for ${entry.name}`);
  const nameLen = lh.getUint16(26, true);
  const extraLen = lh.getUint16(28, true);
  const dataStart = entry.headerOffset + 30 + nameLen + extraLen;
  const compressed = file.slice(dataStart, dataStart + entry.compressedSize);

  if (entry.method === 0) {
    return new Uint8Array(await compressed.arrayBuffer());
  }
  if (entry.method !== 8) {
    throw new Error(`unsupported compression method ${entry.method} for ${entry.name}`);
  }
  const stream = compressed.stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const out = new Uint8Array(await new Response(stream).arrayBuffer());
  return out;
}

/** Convenience: entry bytes as parsed JSON. */
export async function readZipEntryJson(file: Blob, entry: ZipEntry): Promise<unknown> {
  const bytes = await readZipEntry(file, entry);
  return JSON.parse(new TextDecoder().decode(bytes));
}

/** Convenience: entry bytes as an object URL-free data URL (small images). */
export async function readZipEntryDataUrl(file: Blob, entry: ZipEntry, mime: string): Promise<string> {
  const bytes = await readZipEntry(file, entry);
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return `data:${mime};base64,${btoa(bin)}`;
}
