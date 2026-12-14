/**
 * 0.8.366 (Discord Dec 7 — "what happened to the option to mark squares on the map? Noting things like
 * difficult terrain or granting cover? Is that only on the map-maker?"): the DM marks squares at the campaign table.
 *
 * The table never had this (git: every terrain marker came from the Map Builder's Terrain tool, read at the table since
 * the first VTT commit, 2a1832561); a DM whose map was already on the table had to go back to the builder, save a copy
 * and load it again (one reporter's campaign has such a copy). A mark made at the table is kept with that map for this campaign
 * (its runtime record, campaigns/{cid}/mapRuntime/{mapId} `marks`, which every seat already listens to), drawn for
 * everyone, and read by the same rules as the builder's markers: difficult terrain costs a square more, blocking
 * stops movement, cover and concealment give the attack penalty when the target stands on the square. A note is a
 * short line of text on the square, shown to everyone.
 *
 * 0.8.367 (the 0.8.366 owed item): a mark belongs to the FLOOR it was drawn on (`floor`; absent = the ground floor,
 * floor 0). Before, a map with several floors had one set: the DM's screen showed the marks on the floor they were drawn
 * on until a floor switch, while every player's screen laid them on whichever floor was up. A mark written before this
 * release has no floor and stays on the ground floor — every map opens there, and a one-floor map has no other.
 * And a note for the DM only (`dmnote`, ohCi0atm): a line on the square the players are not shown — what an
 * encounter set up from the Encounter Builder pins to its squares (Features of the Area), or one the DM writes.
 */
import type { MapLabel, TerrainMarker } from '../engine/types.js';

export type TableMarkKind = 'difficult' | 'cover' | 'concealment' | 'blocking' | 'note' | 'dmnote';
export const TABLE_MARK_KINDS: ReadonlyArray<{ id: TableMarkKind; label: string; hint: string }> = [
  { id: 'difficult', label: 'Difficult terrain', hint: 'Each square costs 1 extra square of movement' },
  { id: 'cover', label: 'Cover', hint: '-2 to attacks against a creature on the square' },
  { id: 'concealment', label: 'Concealment', hint: '-2 to attacks against a creature on the square' },
  { id: 'blocking', label: 'Blocking terrain', hint: 'No creature can enter the square' },
  { id: 'note', label: 'A note', hint: 'A short line of text on the square, for everyone' },
  { id: 'dmnote', label: 'A note for you only', hint: 'A line of text on the square that only the DM sees' },
];

export interface TableMark {
  /** "x,y" */
  cell: string;
  kind: TableMarkKind;
  /** A note's text (kinds 'note' and 'dmnote'). */
  note?: string;
  /** 0.8.367: the floor it was drawn on; absent = the ground floor (0). */
  floor?: number;
  /** 0.8.367 (ohCi0atm): the saved encounter whose set-up pinned it (a 'dmnote'), so setting it up again replaces it. */
  enc?: string;
}

export const TABLE_MARK_LIMIT = 2000;
export const TABLE_NOTE_MAX = 80;
/** A note for the DM only may say more (what a hazard does). */
export const TABLE_DM_NOTE_MAX = 200;
const KINDS = new Set<TableMarkKind>(['difficult', 'cover', 'concealment', 'blocking', 'note', 'dmnote']);
const isNote = (k: unknown): k is 'note' | 'dmnote' => k === 'note' || k === 'dmnote';
const noteMax = (k: TableMarkKind) => (k === 'dmnote' ? TABLE_DM_NOTE_MAX : TABLE_NOTE_MAX);
/** The floor a mark is on (absent = the ground floor). */
export const markFloor = (m: { floor?: number }): number => (typeof m.floor === 'number' && m.floor > 0 ? Math.trunc(m.floor) : 0);
const withFloor = (floor: number | undefined) => (floor && floor > 0 ? { floor: Math.trunc(floor) } : {});

/** A runtime record's `marks` as data this table trusts (bad rows dropped, one mark per square and kind). */
export function cleanTableMarks(raw: unknown): TableMark[] {
  if (!Array.isArray(raw)) return [];
  const out: TableMark[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const { cell, kind, note, floor, enc } = r as { cell?: unknown; kind?: unknown; note?: unknown; floor?: unknown; enc?: unknown };
    if (typeof cell !== 'string' || !/^-?\d+,-?\d+$/.test(cell) || !KINDS.has(kind as TableMarkKind)) continue;
    const f = typeof floor === 'number' && Number.isFinite(floor) ? markFloor({ floor }) : 0;
    const key = `${cell}|${kind}|${f}`;
    if (seen.has(key)) continue;
    if (isNote(kind) && (typeof note !== 'string' || !note.trim())) continue;
    seen.add(key);
    const k = kind as TableMarkKind;
    out.push({
      cell, kind: k,
      ...(isNote(k) ? { note: (note as string).trim().slice(0, noteMax(k)) } : {}),
      ...withFloor(f),
      ...(k === 'dmnote' && typeof enc === 'string' && enc ? { enc: enc.slice(0, 64) } : {}),
    });
    if (out.length >= TABLE_MARK_LIMIT) break;
  }
  return out;
}

/** Is there a mark of this kind on the square (of this floor)? */
export function hasMark(marks: readonly TableMark[], cell: string, kind: TableMarkKind, floor = 0): boolean {
  return marks.some(m => m.cell === cell && m.kind === kind && markFloor(m) === floor);
}

/** The marks with this square (of this floor) set (`on`) or cleared of this kind. A note replaces the square's note. */
export function setMark(marks: readonly TableMark[], cell: string, kind: TableMarkKind, on: boolean, note?: string, floor = 0): TableMark[] {
  const rest = marks.filter(m => !(m.cell === cell && m.kind === kind && markFloor(m) === floor));
  if (!on) return rest;
  if (isNote(kind)) {
    const text = (note ?? '').trim().slice(0, noteMax(kind));
    return text ? [...rest, { cell, kind, note: text, ...withFloor(floor) }] : rest;
  }
  return rest.length >= TABLE_MARK_LIMIT ? rest : [...rest, { cell, kind, ...withFloor(floor) }];
}

/** Every table mark off this square of this floor (the eraser). */
export function clearSquare(marks: readonly TableMark[], cell: string, floor = 0): TableMark[] {
  return marks.filter(m => !(m.cell === cell && markFloor(m) === floor));
}

/** The marks of one floor. */
export function marksOnFloor(marks: readonly TableMark[], floor: number): TableMark[] {
  return marks.filter(m => markFloor(m) === floor);
}

/**
 * 0.8.367 (ohCi0atm): an encounter's notes pinned to its squares, as notes for the DM only — replacing the notes that
 * encounter pinned on this map before (setting it up twice does not double them). Other marks stay.
 */
export function withEncounterNotes(
  marks: readonly TableMark[], encounterId: string, notes: ReadonlyArray<{ x: number; y: number; floor?: number; text: string }>,
): TableMark[] {
  let out = marks.filter(m => !(m.kind === 'dmnote' && m.enc === encounterId));
  for (const n of notes) {
    const cell = `${n.x},${n.y}`;
    const f = markFloor(n);
    out = out.filter(m => !(m.kind === 'dmnote' && m.cell === cell && markFloor(m) === f));
    const text = n.text.trim().slice(0, TABLE_DM_NOTE_MAX);
    if (text && out.length < TABLE_MARK_LIMIT) out.push({ cell, kind: 'dmnote', note: text, ...withFloor(f), enc: encounterId.slice(0, 64) });
  }
  return out;
}

/** The id a note's label carries on the map (so the table's own labels can be told from the map's). */
export const TABLE_NOTE_LABEL_PREFIX = 'table-note:';

/**
 * The map's markers and labels with the table's marks laid over them: the map's own (from the Map Builder) stay as
 * they are; the table's are added, marked `table: true` / by their label id, replacing the table's earlier ones.
 */
export function withTableMarks(
  markers: readonly TerrainMarker[], labels: readonly MapLabel[], marks: readonly TableMark[], cellSize: number,
  opts: { floor?: number; dm?: boolean } = {},
): { terrainMarkers: TerrainMarker[]; labels: MapLabel[] } {
  const own = markers.filter(m => !m.table);
  const ownLabels = labels.filter(l => !l.id.startsWith(TABLE_NOTE_LABEL_PREFIX));
  const terrain: TerrainMarker[] = [];
  const notes: MapLabel[] = [];
  const floor = opts.floor ?? 0;
  for (const m of marks) {
    // 0.8.367: only the floor in view; a note for the DM only on the DM's screen (and drawn only in the DM's view).
    if (markFloor(m) !== floor) continue;
    if (m.kind === 'dmnote' && opts.dm === false) continue;
    if (isNote(m.kind)) {
      const [x, y] = m.cell.split(',').map(Number);
      const dm = m.kind === 'dmnote';
      notes.push({
        id: `${TABLE_NOTE_LABEL_PREFIX}${dm ? 'dm:' : ''}${m.cell}`, x: x * cellSize + 4, y: y * cellSize + 4, text: m.note ?? '',
        fontSize: 13, color: dm ? 0xffd27a : 0xfff4c2, ...(dm ? { dmOnly: true } : {}),
      });
    } else {
      terrain.push({ cell: m.cell, type: m.kind, table: true });
    }
  }
  return { terrainMarkers: [...own, ...terrain], labels: [...ownLabels, ...notes] };
}
