<script setup lang="ts">
/**
 * 0.8.367 (ohCi0atm): the Encounter Builder's map of the area. The DM picks one of their maps (the Map
 * Builder's, the ones the table loads), drags each creature of the roster onto its starting square, and pins notes to
 * squares — hazards, terrain, "trap here" (published encounters call these Features of the Area). Saved with the
 * encounter (utils/encounterMap). At the table, the Encounter tab's "Set this encounter up" puts them there.
 *
 * The map is drawn flat (utils/mapPreview); the map's own terrain markers show as their symbols (difficult terrain as
 * the printed triangle), so the DM sees where the difficult ground is while placing.
 */
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useToast } from '../../composables/useToast.js';
import { promptDialog } from '../../composables/useConfirmDialog.js';
import {
  canPlace, placeSlot, unplaceSlot, rosterSlots, footprint, prunePlaces, ENCOUNTER_PIN_MAX, ENCOUNTER_PINS_LIMIT,
  type EncounterMapPlan, type PlanRow, type PlanSlot,
} from '../../utils/encounterMap.js';
import { previewMap, drawMapPreview, PreviewImages, type PreviewMap } from '../../utils/mapPreview.js';
import type { EditorMapData } from '../../api/editorMaps.js';

const props = defineProps<{
  plan: EncounterMapPlan | null;
  rows: PlanRow[];
  /** The signed-in DM (their maps are listed). */
  uid: string | null;
}>();
const emit = defineEmits<{ (e: 'update:plan', plan: EncounterMapPlan | null): void }>();
const toast = useToast();

// ── Choosing a map ─────────────────────────────────────────────────────────────────────────────────────────────────
const myMaps = ref<Array<{ id: string; name: string }>>([]);
const mapsLoading = ref(false);
const mapsError = ref('');
const pickId = ref('');
async function loadMyMaps(): Promise<void> {
  if (!props.uid || myMaps.value.length || mapsLoading.value) return;
  mapsLoading.value = true;
  mapsError.value = '';
  try {
    const { listEditorMaps } = await import('../../api/editorMaps.js');
    myMaps.value = (await listEditorMaps()).map(m => ({ id: m.id, name: m.name || 'Untitled map' }));
    if (!myMaps.value.length) mapsError.value = 'You have no saved maps yet. Make one in the Map Builder (or import a picture there), then pick it here.';
  } catch (e) {
    mapsError.value = `Your maps could not be listed: ${(e as Error).message}`;
  } finally { mapsLoading.value = false; }
}
function chooseMap(): void {
  const m = myMaps.value.find(x => x.id === pickId.value);
  if (!m || !props.uid) return;
  const keep = props.plan && props.plan.mapId === m.id;
  emit('update:plan', keep ? props.plan : { mapId: m.id, mapName: m.name, ownerUid: props.uid, places: [], pins: [] });
  changing.value = false;
}
const changing = ref(false);
async function changeMap(): Promise<void> {
  changing.value = true;
  pickId.value = props.plan?.mapId ?? '';
  await loadMyMaps();
}
function takeMapOff(): void {
  emit('update:plan', null);
  changing.value = false;
}

// ── The map ────────────────────────────────────────────────────────────────────────────────────────────────────────
const map = ref<PreviewMap | null>(null);
const mapError = ref('');
const floorId = ref(0);
const canvas = ref<HTMLCanvasElement | null>(null);
const scroller = ref<HTMLDivElement | null>(null);
const board = ref<HTMLDivElement | null>(null);
const zoom = ref(1);
const fitPx = ref(32);
const cellPx = computed(() => Math.max(10, Math.min(96, Math.round(fitPx.value * zoom.value))));
const images = new PreviewImages(() => redraw());
let loadedFor = '';

async function loadMap(): Promise<void> {
  const plan = props.plan;
  if (!plan) { map.value = null; loadedFor = ''; return; }
  const key = `${plan.ownerUid}/${plan.mapId}`;
  if (key === loadedFor) return;
  loadedFor = key;
  mapError.value = '';
  try {
    const api = await import('../../api/editorMaps.js');
    const data: EditorMapData = plan.ownerUid && plan.ownerUid !== props.uid
      ? await api.loadEditorMapByOwner(plan.ownerUid, plan.mapId)
      : await api.loadEditorMap(plan.mapId);
    if (loadedFor !== key) return;
    map.value = previewMap(data);
    if (!map.value.floors.some(f => f.id === floorId.value)) floorId.value = map.value.floors[0]?.id ?? 0;
    // The map may have been renamed in the Map Builder since: the encounter keeps the name it now has.
    if (data.meta?.name && data.meta.name !== plan.mapName) emit('update:plan', { ...plan, mapName: data.meta.name });
    await nextTick();
    fit();
  } catch (e) {
    map.value = null;
    mapError.value = /not found/i.test(String((e as Error).message))
      ? 'This map is no longer in My Content. Pick another map, or take the map off this encounter.'
      : `The map could not be opened: ${(e as Error).message}`;
  }
}
watch(() => props.plan && `${props.plan.ownerUid}/${props.plan.mapId}`, () => { void loadMap(); }, { immediate: true });

function fit(): void {
  const w = scroller.value?.clientWidth ?? 640;
  if (!map.value) return;
  fitPx.value = Math.max(14, Math.min(44, Math.floor((w - 4) / map.value.width)));
  redraw();
}
const floor = computed(() => (map.value ? map.value.floor(floorId.value) : null));
function redraw(): void {
  const c = canvas.value;
  const m = map.value;
  const f = floor.value;
  if (!c || !m || !f) return;
  const px = cellPx.value;
  c.width = m.width * px;
  c.height = m.height * px;
  const ctx = c.getContext('2d');
  if (ctx) drawMapPreview(ctx, m, f, px, images);
}
watch([cellPx, floorId, map], () => nextTick(redraw));
let ro: ResizeObserver | null = null;
onMounted(() => {
  if (!props.plan) void loadMyMaps();
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => { if (zoom.value === 1) fit(); });
    if (scroller.value) ro.observe(scroller.value);
  }
});
watch(scroller, (el) => { if (el && ro) ro.observe(el); });
onBeforeUnmount(() => { ro?.disconnect(); window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); });

// ── Creatures ──────────────────────────────────────────────────────────────────────────────────────────────────────
const slots = computed<PlanSlot[]>(() => rosterSlots(props.rows));
const places = computed(() => (props.plan ? prunePlaces(props.plan.places, props.rows) : []));
const placeOf = (s: { row: string; n: number }) => places.value.find(p => p.row === s.row && p.n === s.n) ?? null;
const unplaced = computed(() => slots.value.filter(s => !placeOf(s)));
const onThisFloor = computed(() => slots.value
  .map(s => ({ s, p: placeOf(s) }))
  .filter((x): x is { s: PlanSlot; p: NonNullable<ReturnType<typeof placeOf>> } => !!x.p && (x.p.floor ?? 0) === floorId.value));
const initials = (name: string) => name.replace(/\s+\d+$/, '').split(/\s+/).map(w => w[0] ?? '').join('').slice(0, 2).toUpperCase();
const slotKey = (s: { row: string; n: number }) => `${s.row}#${s.n}`;
function floorName(id: number | undefined): string {
  return map.value?.floors.find(f => f.id === (id ?? 0))?.name ?? '';
}

function setPlaces(next: ReturnType<typeof placeSlot>): void {
  if (!props.plan) return;
  emit('update:plan', { ...props.plan, places: next });
}

// Dragging a creature from the list (or from its square) onto a square. Pointer events: mouse, pen and touch alike.
const drag = ref<{ slot: PlanSlot; x: number; y: number; moved: boolean; fromBoard: boolean } | null>(null);
const hoverCell = ref<{ x: number; y: number } | null>(null);
function startDrag(slot: PlanSlot, ev: PointerEvent, fromBoard: boolean): void {
  if (ev.button !== 0) return;
  ev.preventDefault();
  drag.value = { slot, x: ev.clientX, y: ev.clientY, moved: false, fromBoard };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}
function cellAt(clientX: number, clientY: number, size?: string): { x: number; y: number } | null {
  const el = board.value;
  const m = map.value;
  if (!el || !m) return null;
  const r = el.getBoundingClientRect();
  if (clientX < r.left || clientY < r.top || clientX >= r.right || clientY >= r.bottom) return null;
  const f = footprint(size);
  const back = Math.floor((f - 1) / 2);
  const cx = Math.floor((clientX - r.left) / cellPx.value) - back;
  const cy = Math.floor((clientY - r.top) / cellPx.value) - back;
  return { x: Math.max(0, Math.min(m.width - f, cx)), y: Math.max(0, Math.min(m.height - f, cy)) };
}
function onMove(ev: PointerEvent): void {
  const d = drag.value;
  if (!d) return;
  if (!d.moved && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 3) d.moved = true;
  d.x = ev.clientX;
  d.y = ev.clientY;
  hoverCell.value = cellAt(ev.clientX, ev.clientY, d.slot.size);
}
function onUp(ev: PointerEvent): void {
  window.removeEventListener('pointermove', onMove);
  window.removeEventListener('pointerup', onUp);
  const d = drag.value;
  drag.value = null;
  hoverCell.value = null;
  if (!d || !props.plan || !map.value) return;
  const cell = cellAt(ev.clientX, ev.clientY, d.slot.size);
  if (!cell) {
    // Dragged off the map: a placed creature goes back to the list.
    if (d.fromBoard && d.moved) setPlaces(unplaceSlot(props.plan.places, d.slot));
    return;
  }
  if (!d.moved && d.fromBoard) return;
  const at = { ...cell, ...(floorId.value ? { floor: floorId.value } : {}) };
  const ok = canPlace(props.plan.places, props.rows, d.slot, at, map.value);
  if (!ok.ok) {
    toast.info(ok.why === 'occupied' ? `${d.slot.label} would stand on another creature's square there.` : `${d.slot.label} does not fit on the map there.`);
    return;
  }
  setPlaces(placeSlot(props.plan.places, d.slot, at));
}
function unplace(slot: PlanSlot): void {
  if (props.plan) setPlaces(unplaceSlot(props.plan.places, slot));
}
const ghostStyle = computed(() => {
  const d = drag.value;
  if (!d || !d.moved) return null;
  const px = footprint(d.slot.size) * cellPx.value;
  return { left: `${d.x - px / 2}px`, top: `${d.y - px / 2}px`, width: `${px}px`, height: `${px}px` };
});
const hoverStyle = computed(() => {
  const d = drag.value;
  const c = hoverCell.value;
  if (!d || !c || !props.plan || !map.value) return null;
  const f = footprint(d.slot.size) * cellPx.value;
  return { left: `${c.x * cellPx.value}px`, top: `${c.y * cellPx.value}px`, width: `${f}px`, height: `${f}px` };
});
const hoverOk = computed(() => {
  const d = drag.value;
  const c = hoverCell.value;
  if (!d || !c || !props.plan || !map.value) return true;
  return canPlace(props.plan.places, props.rows, d.slot, { ...c, floor: floorId.value }, map.value).ok;
});

// ── Notes pinned to squares ────────────────────────────────────────────────────────────────────────────────────────
const tool = ref<'place' | 'note'>('place');
const pinsHere = computed(() => (props.plan?.pins ?? []).filter(p => (p.floor ?? 0) === floorId.value));
const pinNumber = (id: string) => (props.plan?.pins ?? []).findIndex(p => p.id === id) + 1;
async function onBoardClick(ev: MouseEvent): Promise<void> {
  if (tool.value !== 'note' || !props.plan) return;
  const cell = cellAt(ev.clientX, ev.clientY);
  if (!cell) return;
  const existing = props.plan.pins.find(p => p.x === cell.x && p.y === cell.y && (p.floor ?? 0) === floorId.value);
  if (existing) { await editPin(existing.id); return; }
  if (props.plan.pins.length >= ENCOUNTER_PINS_LIMIT) { toast.info(`An encounter holds up to ${ENCOUNTER_PINS_LIMIT} notes.`); return; }
  const text = await promptDialog({
    title: `A note on square ${cell.x + 1}, ${cell.y + 1}`,
    message: `What is here — a hazard and what it does, a trap, a feature of the area. At the table only you see it (up to ${ENCOUNTER_PIN_MAX} characters).`,
    input: { placeholder: 'Pit trap: Perception DC 20 to spot; fall 2d10' }, confirmLabel: 'Pin the note',
  });
  if (!text?.trim() || !props.plan) return;
  const id = `pin-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  emit('update:plan', { ...props.plan, pins: [...props.plan.pins, { id, x: cell.x, y: cell.y, ...(floorId.value ? { floor: floorId.value } : {}), text: text.trim().slice(0, ENCOUNTER_PIN_MAX) }] });
}
async function editPin(id: string): Promise<void> {
  const pin = props.plan?.pins.find(p => p.id === id);
  if (!pin || !props.plan) return;
  const text = await promptDialog({
    title: `Note ${pinNumber(id)}`, message: 'Change the note, or leave it empty to take it off the map.',
    input: { initial: pin.text }, confirmLabel: 'Keep',
  });
  if (text == null || !props.plan) return;
  const pins = text.trim()
    ? props.plan.pins.map(p => (p.id === id ? { ...p, text: text.trim().slice(0, ENCOUNTER_PIN_MAX) } : p))
    : props.plan.pins.filter(p => p.id !== id);
  emit('update:plan', { ...props.plan, pins });
}
function removePin(id: string): void {
  if (props.plan) emit('update:plan', { ...props.plan, pins: props.plan.pins.filter(p => p.id !== id) });
}

// ── The map's own terrain markers, as symbols ─────────────────────────────────────────────────────────────────────
const MARKER_GLYPH: Record<string, { glyph: string; label: string }> = {
  difficult: { glyph: 'triangle', label: 'Difficult terrain' },
  challenging: { glyph: 'mountain', label: 'Challenging terrain (difficult at the table)' },
  hindering: { glyph: 'flame', label: 'Hindering terrain (a hazard at the table)' },
  blocking: { glyph: 'brick-wall', label: 'Blocking terrain' },
  cover: { glyph: 'shield', label: 'Cover' },
  concealment: { glyph: 'cloud-fog', label: 'Concealment' },
  squeeze: { glyph: 'move-horizontal', label: 'Squeeze' },
};
const markers = computed(() => (floor.value?.terrainMarkers ?? [])
  .filter(m => m.visible !== false && MARKER_GLYPH[m.type])
  .map(m => { const [x, y] = m.cell.split(',').map(Number); return { key: `${m.cell}|${m.type}`, x, y, ...MARKER_GLYPH[m.type] }; })
  .filter(m => Number.isFinite(m.x) && Number.isFinite(m.y)));
const markerKinds = computed(() => [...new Set(markers.value.map(m => m.glyph))].map(g => Object.values(MARKER_GLYPH).find(v => v.glyph === g)!));
const mapLabels = computed(() => (floor.value?.labels ?? []).filter(l => l.visible !== false && l.text)
  .map(l => ({ id: l.id, text: l.text, left: (l.x / (map.value?.cellSize || 64)) * cellPx.value, top: (l.y / (map.value?.cellSize || 64)) * cellPx.value })));

const placedCount = computed(() => slots.value.length - unplaced.value.length);
</script>

<template>
  <section class="emp" data-testid="enc-map-planner">
    <div class="emp-head">
      <h3><UiGlyph name="map" /> Map of the area</h3>
      <p class="emp-hint">
        Pick one of your maps, drag each creature to its starting square, and pin notes to squares — hazards, terrain,
        a trap. At the campaign table, the Encounter tab's <b>Set this encounter up</b> puts them there.
      </p>
    </div>

    <div v-if="!plan || changing" class="emp-choose">
      <div v-if="mapsLoading" class="emp-note"><UiLoading /></div>
      <div v-else-if="mapsError" class="emp-note">{{ mapsError }}</div>
      <template v-else>
        <select v-model="pickId" class="emp-select" data-testid="enc-map-pick" @focus="loadMyMaps">
          <option value="" disabled>Choose one of your maps…</option>
          <option v-for="m in myMaps" :key="m.id" :value="m.id">{{ m.name }}</option>
        </select>
        <button type="button" class="emp-btn emp-btn--go" :disabled="!pickId" data-testid="enc-map-use" @click="chooseMap">Use this map</button>
        <button v-if="changing" type="button" class="emp-btn" @click="changing = false">Cancel</button>
      </template>
    </div>

    <template v-if="plan && !changing">
      <div class="emp-bar">
        <span class="emp-mapname" data-testid="enc-map-name"><UiGlyph name="map-pin" /> {{ plan.mapName }}</span>
        <select v-if="map && map.floors.length > 1" v-model.number="floorId" class="emp-select" data-testid="enc-map-floor" aria-label="Floor">
          <option v-for="f in map.floors" :key="f.id" :value="f.id">{{ f.name }}</option>
        </select>
        <div class="emp-tools" role="group" aria-label="What a press on the map does">
          <button type="button" class="emp-btn" :class="{ on: tool === 'place' }" data-testid="enc-map-tool-place" @click="tool = 'place'"><UiGlyph name="users" /> Place creatures</button>
          <button type="button" class="emp-btn" :class="{ on: tool === 'note' }" data-testid="enc-map-tool-note" @click="tool = 'note'"><UiGlyph name="pin" /> Pin a note</button>
        </div>
        <span class="emp-zoom">
          <button type="button" class="emp-btn" aria-label="Smaller" @click="zoom = Math.max(0.5, zoom - 0.25)"><UiGlyph name="minus" /></button>
          <button type="button" class="emp-btn" aria-label="Larger" @click="zoom = Math.min(3, zoom + 0.25)"><UiGlyph name="plus" /></button>
        </span>
        <button type="button" class="emp-btn" @click="changeMap">Change map</button>
        <button type="button" class="emp-btn emp-btn--quiet" data-testid="enc-map-off" @click="takeMapOff">Take the map off</button>
      </div>
      <div v-if="mapError" class="emp-note emp-note--err">{{ mapError }}</div>

      <div class="emp-body">
        <aside class="emp-roster">
          <div class="emp-label">Creatures <span class="emp-count">{{ placedCount }} / {{ slots.length }} placed</span></div>
          <p v-if="!slots.length" class="emp-note">Add creatures to the roster above, then drag them onto the map.</p>
          <ul class="emp-list">
            <li v-for="s in unplaced" :key="slotKey(s)">
              <button
                type="button" class="emp-chip" :class="{ ally: s.ally }" :data-testid="`enc-map-chip-${slotKey(s)}`"
                :title="`Drag ${s.label} onto its starting square`" @pointerdown="startDrag(s, $event, false)"
              ><span class="emp-dot">{{ initials(s.label) }}</span>{{ s.label }}<span v-if="footprint(s.size) > 1" class="emp-size">{{ footprint(s.size) }}x{{ footprint(s.size) }}</span></button>
            </li>
          </ul>
          <ul v-if="placedCount" class="emp-list emp-list--placed">
            <template v-for="s in slots" :key="'p' + slotKey(s)">
              <li v-if="placeOf(s)">
                <span class="emp-dot" :class="{ ally: s.ally }">{{ initials(s.label) }}</span>
                <span class="emp-placed-name">{{ s.label }}</span>
                <span class="emp-at">{{ placeOf(s)!.x + 1 }}, {{ placeOf(s)!.y + 1 }}<template v-if="map && map.floors.length > 1"> · {{ floorName(placeOf(s)!.floor) }}</template></span>
                <button type="button" class="emp-x" :aria-label="`Take ${s.label} off the map`" @click="unplace(s)"><UiGlyph name="x" /></button>
              </li>
            </template>
          </ul>
          <p v-if="slots.length && unplaced.length && placedCount" class="emp-note">A creature with no square is placed where you are looking when the encounter is set up.</p>
        </aside>

        <div ref="scroller" class="emp-scroll">
          <div
            v-if="map" ref="board" class="emp-board" :class="{ 'emp-board--note': tool === 'note' }" data-testid="enc-map-board"
            :style="{ width: `${map.width * cellPx}px`, height: `${map.height * cellPx}px` }" @click="onBoardClick"
          >
            <canvas ref="canvas" class="emp-canvas" />
            <span
              v-for="mk in markers" :key="mk.key" class="emp-marker" :title="mk.label"
              :style="{ left: `${mk.x * cellPx}px`, top: `${mk.y * cellPx}px`, width: `${cellPx}px`, height: `${cellPx}px` }"
            ><UiGlyph :name="mk.glyph" :size="Math.max(10, Math.round(cellPx * 0.5))" /></span>
            <span v-for="l in mapLabels" :key="l.id" class="emp-label-text" :style="{ left: `${l.left}px`, top: `${l.top}px` }">{{ l.text }}</span>
            <div v-if="hoverStyle" class="emp-hover" :class="{ bad: !hoverOk }" :style="hoverStyle" />
            <button
              v-for="x in onThisFloor" :key="'t' + slotKey(x.s)" type="button" class="emp-token" :class="{ ally: x.s.ally, dragging: drag?.slot && slotKey(drag.slot) === slotKey(x.s) }"
              :style="{ left: `${x.p.x * cellPx}px`, top: `${x.p.y * cellPx}px`, width: `${footprint(x.s.size) * cellPx}px`, height: `${footprint(x.s.size) * cellPx}px`, fontSize: `${Math.max(9, Math.round(cellPx * 0.36))}px` }"
              :title="`${x.s.label} — drag to move, drag off the map to take it off`" :data-testid="`enc-map-token-${slotKey(x.s)}`"
              @pointerdown="startDrag(x.s, $event, true)" @click.stop
            >{{ initials(x.s.label) }}</button>
            <button
              v-for="p in pinsHere" :key="p.id" type="button" class="emp-pin"
              :style="{ left: `${p.x * cellPx}px`, top: `${p.y * cellPx}px`, width: `${cellPx}px`, height: `${cellPx}px` }"
              :title="p.text" :data-testid="`enc-map-pin-${pinNumber(p.id)}`" @click.stop="editPin(p.id)"
            ><span>{{ pinNumber(p.id) }}</span></button>
          </div>
          <div v-else-if="!mapError" class="emp-note"><UiLoading /></div>
        </div>
      </div>

      <div v-if="markerKinds.length" class="emp-legend">
        <span v-for="k in markerKinds" :key="k.glyph"><UiGlyph :name="k.glyph" /> {{ k.label }}</span>
        <span class="emp-legend-note">— from the map itself (the Map Builder's Terrain tool).</span>
      </div>

      <div class="emp-pins">
        <div class="emp-label">Notes on the map <span class="emp-count">{{ plan.pins.length }}</span></div>
        <p v-if="!plan.pins.length" class="emp-note">Choose <b>Pin a note</b> and press a square to say what is there.</p>
        <ol v-else class="emp-pinlist">
          <li v-for="p in plan.pins" :key="p.id" :data-testid="`enc-map-pinrow-${pinNumber(p.id)}`">
            <span class="emp-pinno">{{ pinNumber(p.id) }}</span>
            <span class="emp-pintext">{{ p.text }}</span>
            <span class="emp-at">{{ p.x + 1 }}, {{ p.y + 1 }}<template v-if="map && map.floors.length > 1"> · {{ floorName(p.floor) }}</template></span>
            <button type="button" class="emp-x" aria-label="Change this note" @click="editPin(p.id)"><UiGlyph name="pencil" /></button>
            <button type="button" class="emp-x" aria-label="Take this note off" @click="removePin(p.id)"><UiGlyph name="x" /></button>
          </li>
        </ol>
      </div>
    </template>

    <div v-if="ghostStyle && drag" class="emp-ghost" :style="ghostStyle">{{ initials(drag.slot.label) }}</div>
  </section>
</template>

<style scoped>
.emp { border: 1px solid var(--border-color, #333); border-radius: 8px; padding: 12px; margin-top: 12px; background: var(--bg-card, rgba(255,255,255,0.02)); }
.emp-head h3 { margin: 0 0 4px; font-size: 1rem; display: flex; align-items: center; gap: 6px; }
.emp-hint { margin: 0 0 8px; font-size: 0.85rem; opacity: 0.8; }
.emp-choose, .emp-bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 8px; }
.emp-select { padding: 4px 6px; border-radius: 4px; background: var(--bg-surface, #1c1c22); color: inherit; border: 1px solid var(--border-color, #444); min-width: 200px; }
.emp-btn { padding: 4px 10px; border-radius: 4px; border: 1px solid var(--border-color, #444); background: var(--bg-hover, #24242c); color: inherit; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; font-size: 0.85rem; }
.emp-btn.on { border-color: var(--accent, #c9a227); background: rgba(201, 162, 39, 0.15); }
.emp-btn--go { border-color: var(--accent, #c9a227); }
.emp-btn--quiet { opacity: 0.75; }
.emp-btn:disabled { opacity: 0.5; cursor: default; }
.emp-tools, .emp-zoom { display: inline-flex; gap: 4px; }
.emp-mapname { font-weight: 600; display: inline-flex; align-items: center; gap: 4px; margin-right: 6px; }
.emp-body { display: flex; gap: 10px; align-items: flex-start; }
.emp-roster { width: 220px; flex: none; }
.emp-label { font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.04em; opacity: 0.8; margin-bottom: 4px; display: flex; justify-content: space-between; }
.emp-count { opacity: 0.8; text-transform: none; }
.emp-list { list-style: none; margin: 0 0 8px; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.emp-list--placed li { display: flex; align-items: center; gap: 6px; font-size: 0.85rem; }
.emp-chip { display: flex; align-items: center; gap: 6px; width: 100%; text-align: left; padding: 4px 6px; border-radius: 4px; border: 1px dashed var(--border-color, #555); background: transparent; color: inherit; cursor: grab; touch-action: none; font-size: 0.85rem; }
.emp-chip:active { cursor: grabbing; }
.emp-dot { display: inline-grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: #a33; color: #fff; font-size: 0.7rem; font-weight: 700; flex: none; }
.emp-dot.ally, .emp-chip.ally .emp-dot { background: #3f8f5f; }
.emp-size { margin-left: auto; font-size: 0.75rem; opacity: 0.7; }
.emp-placed-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.emp-at { font-size: 0.75rem; opacity: 0.7; white-space: nowrap; }
.emp-x { background: none; border: none; color: inherit; cursor: pointer; opacity: 0.7; padding: 2px; }
.emp-x:hover { opacity: 1; }
.emp-scroll { flex: 1; min-width: 0; overflow: auto; max-height: 70vh; border: 1px solid var(--border-color, #333); border-radius: 4px; }
.emp-board { position: relative; user-select: none; }
.emp-board--note { cursor: crosshair; }
.emp-canvas { position: absolute; inset: 0; display: block; }
.emp-marker { position: absolute; display: grid; place-items: center; color: #f0a040; pointer-events: none; filter: drop-shadow(0 0 2px #000); }
.emp-label-text { position: absolute; font-size: 0.7rem; color: #fff; text-shadow: 0 0 3px #000; pointer-events: none; white-space: nowrap; }
.emp-hover { position: absolute; border: 2px solid #6cf; background: rgba(102, 204, 255, 0.18); pointer-events: none; border-radius: 4px; }
.emp-hover.bad { border-color: #e55; background: rgba(229, 85, 85, 0.2); }
.emp-token { position: absolute; display: grid; place-items: center; border-radius: 50%; border: 2px solid #fff; background: #a33; color: #fff; font-weight: 700; cursor: grab; touch-action: none; padding: 0; box-shadow: 0 1px 4px rgba(0,0,0,0.6); }
.emp-token.ally { background: #3f8f5f; }
.emp-token.dragging { opacity: 0.4; }
.emp-pin { position: absolute; display: grid; place-items: start end; background: none; border: none; padding: 0; cursor: pointer; }
.emp-pin span { display: inline-grid; place-items: center; min-width: 18px; height: 18px; border-radius: 9px; background: #f5d76e; color: #222; font-size: 0.7rem; font-weight: 700; margin: 1px; box-shadow: 0 0 3px #000; }
.emp-ghost { position: fixed; z-index: 3000; pointer-events: none; display: grid; place-items: center; border-radius: 50%; border: 2px solid #fff; background: rgba(170, 51, 51, 0.85); color: #fff; font-weight: 700; }
.emp-legend { display: flex; flex-wrap: wrap; gap: 12px; font-size: 0.8rem; margin-top: 6px; opacity: 0.85; }
.emp-legend :deep(.ui-glyph) { color: #f0a040; }
.emp-legend-note { opacity: 0.7; }
.emp-pins { margin-top: 10px; }
.emp-pinlist { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
.emp-pinlist li { display: flex; align-items: center; gap: 6px; font-size: 0.85rem; }
.emp-pinno { display: inline-grid; place-items: center; min-width: 20px; height: 20px; border-radius: 10px; background: #f5d76e; color: #222; font-size: 0.72rem; font-weight: 700; flex: none; }
.emp-pintext { flex: 1; min-width: 0; }
.emp-note { font-size: 0.85rem; opacity: 0.8; margin: 4px 0; }
.emp-note--err { color: #e88; opacity: 1; }
@media (max-width: 720px) {
  .emp-body { flex-direction: column; }
  .emp-roster { width: 100%; }
}
</style>
