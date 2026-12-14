/**
 * Minimal .NET BinaryFormatter (MS-NRBF) reader — enough to open
 * Masterplan's .library and .masterplan files in the browser (roadmap
 * B2). Produces a plain object graph: every class instance becomes
 * `{ $type, $id, ...members }`, arrays become JS arrays, primitives
 * become JS values, references are resolved in a second pass.
 *
 * Deliberately NOT a general-purpose NRBF implementation: it covers the
 * record types BinaryFormatter emits for Masterplan's object graphs
 * (verified against the 72-file library corpus). Unknown records throw
 * with the record type + offset so a new corpus fails loudly, never
 * silently misparses — this feeds a data importer, and wrong quietly is
 * the worst outcome.
 *
 * Spec: [MS-NRBF] — record ids, 7-bit-length strings, member type tags.
 */

// ── Record type ids ──────────────────────────────────────────────────────────
const REC = {
  SerializedStreamHeader: 0,
  ClassWithId: 1,
  SystemClassWithMembers: 2,
  ClassWithMembers: 3,
  SystemClassWithMembersAndTypes: 4,
  ClassWithMembersAndTypes: 5,
  BinaryObjectString: 6,
  BinaryArray: 7,
  MemberPrimitiveTyped: 8,
  MemberReference: 9,
  ObjectNull: 10,
  MessageEnd: 11,
  BinaryLibrary: 12,
  ObjectNullMultiple256: 13,
  ObjectNullMultiple: 14,
  ArraySinglePrimitive: 15,
  ArraySingleObject: 16,
  ArraySingleString: 17,
} as const;

// BinaryTypeEnum — member type tags in ClassWithMembersAndTypes.
const BT = {
  Primitive: 0, String: 1, Object: 2, SystemClass: 3, Class: 4,
  ObjectArray: 5, StringArray: 6, PrimitiveArray: 7,
} as const;

// PrimitiveTypeEnum.
const PT = {
  Boolean: 1, Byte: 2, Char: 3, Decimal: 5, Double: 6, Int16: 7, Int32: 8,
  Int64: 9, SByte: 10, Single: 11, TimeSpan: 12, DateTime: 13, UInt16: 14,
  UInt32: 15, UInt64: 16, Null: 17, String: 18,
} as const;

interface ClassMeta {
  name: string;
  members: string[];
  binaryTypes: number[] | null;        // null for records without type info
  extra: Array<number | string | { name: string; libraryId: number } | null> | null;
}

interface Ref { $ref: number }
const isRef = (v: unknown): v is Ref =>
  !!v && typeof v === 'object' && '$ref' in (v as object);

export interface NrbfResult {
  /** The root object of the stream, references resolved. */
  root: unknown;
  /** Every object by id (post-resolution) — handy for debugging/sweeps. */
  objects: Map<number, unknown>;
}

export class NrbfReader {
  private buf: Uint8Array;
  private view: DataView;
  private pos = 0;
  private objects = new Map<number, unknown>();
  private classes = new Map<number, ClassMeta>(); // objectId → meta (for ClassWithId)
  private rootId = 0;

  constructor(buf: Uint8Array) {
    this.buf = buf;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  // ── primitives ─────────────────────────────────────────────────────────────
  private u8(): number { return this.view.getUint8(this.pos++); }
  private i8(): number { return this.view.getInt8(this.pos++); }
  private u16(): number { const v = this.view.getUint16(this.pos, true); this.pos += 2; return v; }
  private i16(): number { const v = this.view.getInt16(this.pos, true); this.pos += 2; return v; }
  private u32(): number { const v = this.view.getUint32(this.pos, true); this.pos += 4; return v; }
  private i32(): number { const v = this.view.getInt32(this.pos, true); this.pos += 4; return v; }
  private i64(): bigint { const v = this.view.getBigInt64(this.pos, true); this.pos += 8; return v; }
  private u64(): bigint { const v = this.view.getBigUint64(this.pos, true); this.pos += 8; return v; }
  private f32(): number { const v = this.view.getFloat32(this.pos, true); this.pos += 4; return v; }
  private f64(): number { const v = this.view.getFloat64(this.pos, true); this.pos += 8; return v; }

  /** 7-bit-encoded length + UTF-8 bytes. */
  private lpString(): string {
    let len = 0, shift = 0, b: number;
    do { b = this.u8(); len |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
    const bytes = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return new TextDecoder().decode(bytes);
  }

  private primitive(pt: number): unknown {
    switch (pt) {
      case PT.Boolean: return this.u8() !== 0;
      case PT.Byte: return this.u8();
      case PT.SByte: return this.i8();
      case PT.Char: {
        // One UTF-8 encoded char — width varies; decode greedily (1-4 bytes).
        const first = this.buf[this.pos];
        const width = first < 0x80 ? 1 : first < 0xe0 ? 2 : first < 0xf0 ? 3 : 4;
        const s = new TextDecoder().decode(this.buf.subarray(this.pos, this.pos + width));
        this.pos += width;
        return s;
      }
      case PT.Decimal: return parseFloat(this.lpString());
      case PT.Double: return this.f64();
      case PT.Single: return this.f32();
      case PT.Int16: return this.i16();
      case PT.UInt16: return this.u16();
      case PT.Int32: return this.i32();
      case PT.UInt32: return this.u32();
      case PT.Int64: return Number(this.i64());
      case PT.UInt64: return Number(this.u64());
      case PT.TimeSpan: return Number(this.i64());
      case PT.DateTime: {
        // Int64: low 62 bits = ticks since 0001-01-01, top 2 = kind.
        const raw = this.u64();
        const ticks = raw & 0x3fffffffffffffffn;
        const ms = Number(ticks / 10000n) - 62135596800000;
        return new Date(ms).toISOString();
      }
      case PT.String: return this.lpString();
      case PT.Null: return null;
      default: throw new Error(`NRBF: unsupported primitive type ${pt} @${this.pos}`);
    }
  }

  // ── class metadata ─────────────────────────────────────────────────────────
  private classInfo(): { objectId: number; name: string; members: string[] } {
    const objectId = this.i32();
    const name = this.lpString();
    const count = this.i32();
    const members: string[] = [];
    for (let i = 0; i < count; i++) members.push(this.lpString());
    return { objectId, name, members };
  }

  private memberTypeInfo(count: number): { binaryTypes: number[]; extra: ClassMeta['extra'] } {
    const binaryTypes: number[] = [];
    for (let i = 0; i < count; i++) binaryTypes.push(this.u8());
    const extra: ClassMeta['extra'] = [];
    for (let i = 0; i < count; i++) {
      switch (binaryTypes[i]) {
        case BT.Primitive: case BT.PrimitiveArray: extra.push(this.u8()); break;
        case BT.SystemClass: extra.push(this.lpString()); break;
        case BT.Class: extra.push({ name: this.lpString(), libraryId: this.i32() }); break;
        default: extra.push(null);
      }
    }
    return { binaryTypes, extra };
  }

  /** Read the member VALUES for a class instance. */
  private classValues(meta: ClassMeta, obj: Record<string, unknown>): void {
    for (let i = 0; i < meta.members.length; i++) {
      const bt = meta.binaryTypes ? meta.binaryTypes[i] : BT.Object;
      if (bt === BT.Primitive) {
        obj[meta.members[i]] = this.primitive(meta.extra![i] as number);
      } else {
        obj[meta.members[i]] = this.valueRecord();
      }
    }
  }

  /** Null-run bookkeeping for arrays: ObjectNullMultiple fills N slots. */
  private nullRun = 0;

  /** Read one VALUE position (a nested record). */
  private valueRecord(): unknown {
    if (this.nullRun > 0) { this.nullRun--; return null; }
    const rec = this.u8();
    switch (rec) {
      case REC.BinaryObjectString: {
        const id = this.i32();
        const s = this.lpString();
        this.objects.set(id, s);
        return s;
      }
      case REC.MemberReference: return { $ref: this.i32() } satisfies Ref;
      case REC.ObjectNull: return null;
      case REC.ObjectNullMultiple256: this.nullRun = this.u8() - 1; return null;
      case REC.ObjectNullMultiple: this.nullRun = this.i32() - 1; return null;
      case REC.MemberPrimitiveTyped: {
        const pt = this.u8();
        return this.primitive(pt);
      }
      case REC.ClassWithId: case REC.ClassWithMembers: case REC.ClassWithMembersAndTypes:
      case REC.SystemClassWithMembers: case REC.SystemClassWithMembersAndTypes:
      case REC.BinaryArray: case REC.ArraySinglePrimitive:
      case REC.ArraySingleObject: case REC.ArraySingleString: {
        return this.objectRecord(rec);
      }
      case REC.BinaryLibrary: {
        this.i32(); this.lpString(); // id + name — metadata, no value
        return this.valueRecord();
      }
      default:
        throw new Error(`NRBF: unexpected record ${rec} in value position @${this.pos - 1}`);
    }
  }

  /** Read an object-defining record body (record byte already consumed). */
  private objectRecord(rec: number): unknown {
    switch (rec) {
      case REC.ClassWithMembersAndTypes: case REC.SystemClassWithMembersAndTypes: {
        const info = this.classInfo();
        const { binaryTypes, extra } = this.memberTypeInfo(info.members.length);
        if (rec === REC.ClassWithMembersAndTypes) this.i32(); // libraryId
        const meta: ClassMeta = { name: info.name, members: info.members, binaryTypes, extra };
        this.classes.set(info.objectId, meta);
        const obj: Record<string, unknown> = { $type: info.name, $id: info.objectId };
        this.objects.set(info.objectId, obj);
        this.classValues(meta, obj);
        return obj;
      }
      case REC.ClassWithMembers: case REC.SystemClassWithMembers: {
        const info = this.classInfo();
        if (rec === REC.ClassWithMembers) this.i32(); // libraryId
        const meta: ClassMeta = { name: info.name, members: info.members, binaryTypes: null, extra: null };
        this.classes.set(info.objectId, meta);
        const obj: Record<string, unknown> = { $type: info.name, $id: info.objectId };
        this.objects.set(info.objectId, obj);
        this.classValues(meta, obj);
        return obj;
      }
      case REC.ClassWithId: {
        const objectId = this.i32();
        const metadataId = this.i32();
        const meta = this.classes.get(metadataId);
        if (!meta) throw new Error(`NRBF: ClassWithId references unknown metadata ${metadataId} @${this.pos}`);
        const obj: Record<string, unknown> = { $type: meta.name, $id: objectId };
        this.objects.set(objectId, obj);
        this.classValues(meta, obj);
        return obj;
      }
      case REC.ArraySingleObject: {
        const id = this.i32();
        const len = this.i32();
        const arr: unknown[] = [];
        this.objects.set(id, arr);
        for (let i = 0; i < len; i++) arr.push(this.valueRecord());
        return arr;
      }
      case REC.ArraySingleString: {
        const id = this.i32();
        const len = this.i32();
        const arr: unknown[] = [];
        this.objects.set(id, arr);
        for (let i = 0; i < len; i++) arr.push(this.valueRecord());
        return arr;
      }
      case REC.ArraySinglePrimitive: {
        const id = this.i32();
        const len = this.i32();
        const pt = this.u8();
        const arr: unknown[] = [];
        this.objects.set(id, arr);
        for (let i = 0; i < len; i++) arr.push(this.primitive(pt));
        return arr;
      }
      case REC.BinaryArray: {
        const id = this.i32();
        const arrayType = this.u8();          // 0 single .. 5 rectangular offset
        const rank = this.i32();
        let total = 1;
        const lengths: number[] = [];
        for (let r = 0; r < rank; r++) { const l = this.i32(); lengths.push(l); total *= l; }
        if (arrayType === 3 || arrayType === 4 || arrayType === 5) {
          for (let r = 0; r < rank; r++) this.i32(); // lower bounds — ignored
        }
        const bt = this.u8();
        let pt = 0;
        if (bt === BT.Primitive || bt === BT.PrimitiveArray) pt = this.u8();
        else if (bt === BT.SystemClass) this.lpString();
        else if (bt === BT.Class) { this.lpString(); this.i32(); }
        const arr: unknown[] = [];
        this.objects.set(id, arr);
        for (let i = 0; i < total; i++) {
          arr.push(bt === BT.Primitive ? this.primitive(pt) : this.valueRecord());
        }
        return arr;
      }
      default:
        throw new Error(`NRBF: unhandled object record ${rec} @${this.pos - 1}`);
    }
  }

  parse(): NrbfResult {
    // Top-level record loop.
    for (;;) {
      const rec = this.u8();
      if (rec === REC.MessageEnd) break;
      switch (rec) {
        case REC.SerializedStreamHeader:
          this.rootId = this.i32();
          this.i32(); this.i32(); this.i32(); // headerId, versions
          break;
        case REC.BinaryLibrary:
          this.i32(); this.lpString();
          break;
        default:
          this.objectRecord(rec);
      }
      if (this.pos >= this.buf.length) break;
    }

    // Resolve references in place (cycles are fine — objects already exist).
    for (const obj of this.objects.values()) {
      if (Array.isArray(obj)) {
        for (let i = 0; i < obj.length; i++) {
          if (isRef(obj[i])) obj[i] = this.objects.get((obj[i] as Ref).$ref) ?? null;
        }
      } else if (obj && typeof obj === 'object') {
        const o = obj as Record<string, unknown>;
        for (const k of Object.keys(o)) {
          if (isRef(o[k])) o[k] = this.objects.get((o[k] as Ref).$ref) ?? null;
        }
      }
    }

    return { root: this.objects.get(this.rootId) ?? null, objects: this.objects };
  }
}

export function parseNrbf(buf: Uint8Array): NrbfResult {
  return new NrbfReader(buf).parse();
}

/** Sniff: NRBF streams open with SerializedStreamHeader + rootId. */
export function looksLikeNrbf(buf: Uint8Array): boolean {
  return buf.length > 17 && buf[0] === 0;
}
