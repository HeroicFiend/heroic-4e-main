/**
 * 0.8.369 (labels after a lost context): a phone drops the map's WebGL context when the tab goes to the background or the
 * GPU runs short, and gives it back later. Pixi (8.17) then uploads every picture again from what it still holds —
 * which is right for an image, wrong for two kinds of picture the map draws:
 *
 *   - Text (nameplates, initials, badges, zone names, map labels, measuring text): Pixi draws a text on a canvas, uploads
 *     it once and hands the canvas back to a shared pool, where the next text draws over it or it is cleared. Uploaded
 *     again after the restore, every text came out blank — "the names are gone" on a phone, while a desktop that never
 *     lost its context looked right. A text came back only when its token was drawn again for another reason, which is
 *     why the names returned on their own hours later.
 *   - Render textures (the painted terrain, the lighting): they live only on the GPU, so they come back empty.
 *
 * The renderer announces a restored context through its `contextChange` runner; the engine listens there and calls
 * `reloadTextsAfterContextRestore` (each text gives up its picture, using Pixi's public `unload()`, so the next frame draws
 * it afresh), then draws its render textures again (MapEditorEngine.onContextRestored).
 */

/** The part of a Pixi node this needs: its children, whether it is gone, and (for a text) `unload`. */
export interface RestoreNode {
  children?: readonly RestoreNode[];
  destroyed?: boolean;
  unload?: () => void;
}

/** Every text under `root`, shown or hidden (a hidden one is shown again later, with the same picture). */
export function collectTexts<T extends RestoreNode>(root: RestoreNode, isText: (n: RestoreNode) => n is T): T[] {
  const out: T[] = [];
  const stack: RestoreNode[] = [root];
  while (stack.length) {
    const node = stack.pop()!;
    if (!node || node.destroyed) continue;
    if (isText(node)) { out.push(node); continue; }
    if (node.children) for (const ch of node.children) stack.push(ch);
  }
  return out;
}

/**
 * Make every text under `root` draw its picture again on the next frame. All of them at once: texts with the same words
 * and style share one picture, which Pixi keeps until the last of them lets go, so a text left out would hand the stale
 * picture back to the others. Returns how many texts were reset.
 */
export function reloadTextsAfterContextRestore(root: RestoreNode, isText: (n: RestoreNode) => n is RestoreNode): number {
  const texts = collectTexts(root, isText);
  for (const t of texts) t.unload?.();
  return texts.length;
}
