/**
 * Place the pinned area template as a persistent zone — the template panel's "Place as Zone" button and, at the table,
 * Enter (0.8.363, yZ7aEull). Moved out of TemplatePanel.vue so both reach the same placement.
 */
import { useMapEditorStore } from '../stores/mapEditor.js';
import { zoneMovedCells1206 } from '../utils/zoneActs1206Table.js';

/** Places the pinned template as a zone; false when nothing is pinned. */
export function placeTemplateAsZone(): boolean {
  const store = useMapEditorStore();
  const { previewCells, color, type, size } = store.templateState;
  if (previewCells.length === 0) return false;
  store.pushUndo();
  // Power-card placements stage their metadata (name, owner, 4e duration)
  // in pendingZoneMeta — the zone lands already wired for sustain/expiry
  // prompts instead of as an anonymous colored region.
  const meta = store.pendingZoneMeta;
  // 0.8.365 (lane Z3): a zone's own move action — the zone moves toward the pinned template, at most its squares.
  const moving = meta?.moveZoneId ? store.effects.find(z => z.id === meta.moveZoneId) : undefined;
  if (moving && meta?.moveSquares) {
    store.updateZone(moving.id, { cells: zoneMovedCells1206(moving.cells, previewCells, meta.moveSquares) });
    store.pendingZoneMeta = null;
    store.clearTemplatePreview();
    return true;
  }
  store.addZone({
    id: crypto.randomUUID(),
    cells: previewCells.map(c => `${c.x},${c.y}`),
    color,
    opacity: 0.35,
    label: meta?.label || `${type} ${size}`,
    sourceType: type,
    sourceSize: size,
    roundPlaced: meta?.roundPlaced ?? store.currentRound,
    duration: null,
    ...(meta?.description ? { description: meta.description } : {}),
    ...(meta?.durationType ? { durationType: meta.durationType } : {}),
    ...(meta?.sustainAction ? { sustainAction: meta.sustainAction } : {}),
    ...(meta?.ownerCombatantId ? { ownerCombatantId: meta.ownerCombatantId } : {}),
    ...(meta?.ownerName ? { ownerName: meta.ownerName } : {}),
    ...(meta?.ownerTokenId ? { ownerTokenId: meta.ownerTokenId } : {}),
    ...(meta?.ownerKind ? { ownerKind: meta.ownerKind } : {}),
    ...(meta?.powerName ? { powerName: meta.powerName } : {}),
    ...(meta?.sustainLine ? { sustainLine: meta.sustainLine } : {}),
  });
  store.pendingZoneMeta = null;
  store.clearTemplatePreview();
  return true;
}

/** Drop the template being aimed (and a power card's staged zone): Escape, or Reset. */
export function cancelTemplatePlacement(): void {
  const store = useMapEditorStore();
  store.pendingZoneMeta = null;
  store.clearTemplatePreview();
}
