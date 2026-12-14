/**
 * Update 2 (B1): draws the table's drawings (utils/drawings.ts) into the map engine's drawing layer.
 *
 * Everything is in world space, so a mark stays on its squares when the view moves or zooms. The committed drawings
 * are one Graphics (plus a Text per piece of writing), redrawn only when the list changes; the stroke in progress is
 * its own Graphics, redrawn as the pointer moves.
 */
import { Container, Graphics, Text } from 'pixi.js';
import { arrowHead, DRAW_WIDTH_PX, textSquares, type Drawing, type DrawShape, type DrawWidth } from '../utils/drawings.js';
import { textStroke } from './textStroke.js';

export interface DrawingPreview { tool: DrawShape; points: number[]; color: string; width: DrawWidth; text?: string }

const hex = (c: string): number => parseInt(c.slice(1), 16) || 0xe05252;

export class DrawingRenderer {
  private readonly committed = new Graphics();
  private readonly words = new Container();
  private readonly preview = new Graphics();
  private readonly previewWords = new Container();

  private cellSize: number;

  constructor(layer: Container, cellSize: number) {
    this.cellSize = cellSize;
    layer.addChild(this.committed, this.words, this.preview, this.previewWords);
    layer.eventMode = 'none';
  }

  setCellSize(cellSize: number): void { this.cellSize = cellSize; }

  /** The marks that are saved. */
  setDrawings(list: ReadonlyArray<Pick<Drawing, 'tool' | 'points' | 'color' | 'width' | 'text'>>): void {
    this.committed.clear();
    for (const t of this.words.removeChildren()) t.destroy();
    for (const d of list) this.draw(this.committed, this.words, d);
  }

  /** The mark being made (null = none). */
  setPreview(p: DrawingPreview | null): void {
    this.preview.clear();
    for (const t of this.previewWords.removeChildren()) t.destroy();
    if (p) this.draw(this.preview, this.previewWords, p);
  }

  destroy(): void {
    for (const c of [this.committed, this.preview, this.words, this.previewWords]) c.destroy({ children: true });
  }

  private draw(g: Graphics, words: Container, d: Pick<Drawing, 'tool' | 'points' | 'color' | 'width' | 'text'>): void {
    const cs = this.cellSize;
    const p = d.points;
    if (p.length < 4) return;
    const color = hex(d.color);
    const width = DRAW_WIDTH_PX[d.width] * (cs / 64);
    const style = { width, color, alpha: 0.95, cap: 'round' as const, join: 'round' as const };
    const X = (i: number): number => p[i] * cs;
    switch (d.tool) {
      case 'freehand': {
        // A tap: a dot.
        if (p.length === 4 && p[0] === p[2] && p[1] === p[3]) { g.circle(X(0), X(1), width * 0.75).fill({ color, alpha: 0.95 }); break; }
        g.moveTo(X(0), X(1));
        for (let i = 2; i + 1 < p.length; i += 2) g.lineTo(X(i), X(i + 1));
        g.stroke(style);
        break;
      }
      case 'line':
        g.moveTo(X(0), X(1)).lineTo(X(2), X(3)).stroke(style);
        break;
      case 'arrow': {
        const size = Math.max(0.35, (width / cs) * 3.2);
        const [hx1, hy1, hx2, hy2] = arrowHead(p[0], p[1], p[2], p[3], size);
        g.moveTo(X(0), X(1)).lineTo(X(2), X(3)).stroke(style);
        g.poly([X(2), X(3), hx1 * cs, hy1 * cs, hx2 * cs, hy2 * cs]).fill({ color, alpha: 0.95 });
        break;
      }
      case 'rectangle':
        g.rect(Math.min(X(0), X(2)), Math.min(X(1), X(3)), Math.abs(X(2) - X(0)), Math.abs(X(3) - X(1))).stroke(style);
        break;
      case 'circle':
        g.circle(X(0), X(1), Math.hypot(X(2) - X(0), X(3) - X(1))).stroke(style);
        break;
      case 'text': {
        if (!d.text) break;
        const t = new Text({
          text: d.text,
          style: {
            fontFamily: 'Inter, Arial, sans-serif', fontWeight: '700', fontSize: Math.round(textSquares(d.width) * cs),
            fill: color, stroke: textStroke(d.color.toLowerCase() === '#1b1b1b' ? 0xffffff : 0x000000, Math.max(2, cs / 22)),
          },
        });
        t.position.set(X(0), X(1));
        words.addChild(t);
        break;
      }
    }
  }
}
