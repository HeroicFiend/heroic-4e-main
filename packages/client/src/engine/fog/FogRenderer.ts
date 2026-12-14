import { Graphics, Container } from 'pixi.js';

export class FogRenderer {
  private graphics: Graphics;
  private cellSize: number;
  private container: Container;

  constructor(container: Container, cellSize: number) {
    this.container = container;
    this.cellSize = cellSize;
    this.graphics = new Graphics();
    this.container.addChild(this.graphics);
  }

  /**
   * Rebuild the fog overlay.
   * Only called when fogDirty is true — not every frame.
   */
  update(
    gridWidth: number,
    gridHeight: number,
    fogRevealed: Set<string>,
    exploredCells: Set<string>,
    currentlyVisible: Set<string>,
    fogMode: 'manual' | 'lineOfSight',
    isDMView: boolean,
  ): void {
    this.graphics.clear();
    const cs = this.cellSize;

    for (let y = 0; y < gridHeight; y++) {
      for (let x = 0; x < gridWidth; x++) {
        const key = `${x},${y}`;
        let alpha: number;

        if (fogMode === 'manual') {
          if (fogRevealed.has(key)) {
            alpha = 0; // visible — skip
          } else {
            alpha = isDMView ? 0.40 : 0.92; // hidden
          }
        } else {
          // lineOfSight mode — three states
          if (currentlyVisible.has(key)) {
            alpha = 0; // currently in sight
          } else if (exploredCells.has(key)) {
            // "Just a bit darker" (the maintainer): explored terrain must stay
            // clearly readable as map — 0.60, then 0.45, still buried the
            // delve floor textures at zoom-out ("I'm not understanding how
            // the layout is working"). 0.30 keeps the layout legible while
            // the LoS pocket stays clearly brighter.
            alpha = isDMView ? 0.20 : 0.30;
          } else {
            // Never seen: players get TRUE dark — 0.92 left an 8% bleed
            // that read the whole layout at a glance on bright tilesets
            // (a user's delve: "can still see the whole dungeon").
            alpha = isDMView ? 0.40 : 1.0;
          }
        }

        if (alpha > 0.01) {
          this.graphics
            .rect(x * cs, y * cs, cs, cs)
            .fill({ color: 0x000000, alpha });
          // DM view: a faint diagonal hatch so fog reads as FOG instead of
          // disappearing into dark themes/empty canvas ("can't see
          // Fog of War clearly indicated"). Players keep plain darkness —
          // the hatch is DM-facing bookkeeping, not table dressing.
          if (isDMView) {
            this.graphics
              .moveTo(x * cs, (y + 1) * cs)
              .lineTo((x + 1) * cs, y * cs)
              .stroke({ color: 0x7d88c4, alpha: 0.30, width: 1.5 });
          }
        }
      }
    }
  }

  destroy(): void {
    this.graphics.destroy();
  }
}
