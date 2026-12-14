/**
 * 0.8.366 (Discord Dec 7; utils/tableMarks): the DM's Mark tool at a campaign table. A press on a square
 * marks it with the chosen kind (or clears it, when it already has that mark); a drag carries on doing the same to each
 * square it crosses; the release writes the map's runtime record once (every seat listens to it). A note asks for its
 * text. The marks are drawn and read through the store's terrain markers and labels, beside the Map Builder's own.
 *
 * 0.8.367: a mark belongs to the floor it was drawn on — only the floor in view is laid (and read by the rules); a
 * note for the DM only is laid on the DM's screen only.
 */
import { ref, computed } from 'vue';
import { useMapEditorStore } from '../stores/mapEditor.js';
import {
  cleanTableMarks, hasMark, setMark, clearSquare, withTableMarks, marksOnFloor, withEncounterNotes, TABLE_NOTE_LABEL_PREFIX,
  type TableMark, type TableMarkKind,
} from '../utils/tableMarks.js';

export type TableMarkTool = TableMarkKind | 'erase';

export function useTableMarks(opts: {
  /** Draw the store's markers and labels again (the canvas). */
  redraw: () => void;
  /** Write the map's runtime record (debounced by the runtime; `now` = at once). */
  persist: (now?: boolean) => void;
  /** Ask the DM for a note's text (null = cancelled). */
  askNote: (current: string | null, kind: 'note' | 'dmnote') => Promise<string | null>;
  /** 0.8.367: this seat sees the DM's own notes (absent = yes). */
  dm?: () => boolean;
}) {
  const store = useMapEditorStore();
  const marks = ref<TableMark[]>([]);
  const tool = ref<TableMarkTool>('difficult');
  /** A stroke in progress: what it does to each square (`on`), and the squares it has done. */
  let stroke: { kind: TableMarkKind | 'erase'; on: boolean; done: Set<string>; floor: number } | null = null;
  const floorNow = (): number => store.currentFloor ?? 0;
  /** What was laid last: the floor and the marks (a floor switch lays again). */
  let laidKey = '';

  function lay(): void {
    const floor = floorNow();
    const merged = withTableMarks(store.terrainMarkers, store.labels, marks.value, store.cellSize || 64, { floor, dm: opts.dm?.() ?? true });
    store.terrainMarkers = merged.terrainMarkers;
    store.labels = merged.labels;
    laidKey = `${floor}|${JSON.stringify(marks.value)}`;
    opts.redraw();
  }

  /** A new map went up: its record will say its marks (none until then). */
  function mapLoaded(): void {
    marks.value = [];
    stroke = null;
    laidKey = '';
  }

  /** The runtime record's marks arrived (a snapshot, or this map's record as it starts). */
  function fromRecord(raw: unknown): void {
    const next = cleanTableMarks(raw);
    // Unchanged, on the same floor, and still on the map (a map load or a floor switch lays the map's own markers
    // again, without the table's): nothing to do.
    const laid = store.terrainMarkers.filter(m => m.table).length + store.labels.filter(l => l.id.startsWith(TABLE_NOTE_LABEL_PREFIX)).length;
    const want = withTableMarks([], [], next, store.cellSize || 64, { floor: floorNow(), dm: opts.dm?.() ?? true });
    const key = `${floorNow()}|${JSON.stringify(next)}`;
    if (laid === want.terrainMarkers.length + want.labels.length && key === laidKey) return;
    marks.value = next;
    lay();
  }

  /** The floor in view changed (the DM's switch, or the table following it): lay that floor's marks. */
  function floorChanged(): void {
    if (`${floorNow()}|${JSON.stringify(marks.value)}` !== laidKey) lay();
  }

  function applyTo(cell: string): void {
    if (!stroke || stroke.done.has(cell)) return;
    stroke.done.add(cell);
    marks.value = stroke.kind === 'erase'
      ? clearSquare(marks.value, cell, stroke.floor)
      : setMark(marks.value, cell, stroke.kind, stroke.on, undefined, stroke.floor);
    lay();
  }

  /** A press on a square with the Mark tool in hand. A note opens its text box and is done on its own. */
  async function down(cell: { x: number; y: number }): Promise<void> {
    const key = `${cell.x},${cell.y}`;
    const kind = tool.value;
    const floor = floorNow();
    if (kind === 'note' || kind === 'dmnote') {
      const current = marks.value.find(m => m.cell === key && m.kind === kind && (m.floor ?? 0) === floor)?.note ?? null;
      const text = await opts.askNote(current, kind);
      if (text == null) return;
      marks.value = setMark(marks.value, key, kind, !!text.trim(), text, floor);
      lay();
      opts.persist();
      return;
    }
    stroke = { kind, on: kind === 'erase' ? false : !hasMark(marks.value, key, kind, floor), done: new Set(), floor };
    applyTo(key);
  }
  function move(cell: { x: number; y: number }): void {
    if (stroke) applyTo(`${cell.x},${cell.y}`);
  }
  /** The release: the stroke is written once. */
  function end(): boolean {
    if (!stroke) return false;
    stroke = null;
    opts.persist();
    return true;
  }
  /** Every mark the table made on the floor in view goes (the Map Builder's own stay; other floors keep theirs). */
  function clearAll(): void {
    const floor = floorNow();
    if (!marksOnFloor(marks.value, floor).length) return;
    marks.value = marks.value.filter(m => (m.floor ?? 0) !== floor);
    lay();
    opts.persist();
  }
  /** 0.8.367 (ohCi0atm): an encounter's notes pinned to their squares (for the DM only), replacing that encounter's. */
  function setEncounterNotes(encounterId: string, notes: ReadonlyArray<{ x: number; y: number; floor?: number; text: string }>): void {
    marks.value = withEncounterNotes(marks.value, encounterId, notes);
    lay();
    // At once: the map has just gone up, and its record's first snapshot would otherwise be laid over these.
    opts.persist(true);
  }
  /** How many marks the floor in view has (the toolbar's count). */
  const countHere = computed(() => marksOnFloor(marks.value, store.currentFloor ?? 0).length);

  return { marks, tool, countHere, mapLoaded, fromRecord, floorChanged, setEncounterNotes, down, move, end, clearAll, active: () => stroke !== null, relay: lay };
}
