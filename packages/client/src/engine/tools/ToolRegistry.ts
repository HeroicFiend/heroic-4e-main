import type { EditorToolBase } from './EditorToolBase.js';
import type { EditorToolId } from '../types.js';
import { PaintTool }          from './PaintTool.js';
import { EraseTool }          from './EraseTool.js';
import { RectTool }           from './RectTool.js';
import { RoomTool }           from './RoomTool.js';
import { CorridorTool }       from './CorridorTool.js';
import { FillTool }           from './FillTool.js';
import { SelectTool }         from './SelectTool.js';
import { WallTool }           from './WallTool.js';
import { DoorTool }           from './DoorTool.js';
import { ObjectTool }         from './ObjectTool.js';
import { ScatterTool }        from './ScatterTool.js';
import { LightTool }          from './LightTool.js';
import { FogRevealTool }      from './FogRevealTool.js';
import { FogHideTool }        from './FogHideTool.js';
import { TemplateTool }       from './TemplateTool.js';
import { TerrainMarkerTool }  from './TerrainMarkerTool.js';
import { MeasureTool }        from './MeasureTool.js';
import { ForcedMovementTool } from './ForcedMovementTool.js';
import { TokenTool }          from './TokenTool.js';
import { LabelTool }          from './LabelTool.js';
import { PanTool }            from './PanTool.js';
import { TrapTool }           from './TrapTool.js';
import { ElevationTool }      from './ElevationTool.js';
import { StampTool }          from './StampTool.js';

// All registered tools — order determines display order in ToolPanel
const ALL_TOOLS: EditorToolBase[] = [
  new PaintTool(),
  new EraseTool(),
  new RectTool(),
  new RoomTool(),
  new CorridorTool(),
  new FillTool(),
  new WallTool(),
  new DoorTool(),
  new ObjectTool(),
  new ScatterTool(),
  new LightTool(),
  new FogRevealTool(),
  new FogHideTool(),
  new TemplateTool(),
  new TerrainMarkerTool(),
  new TrapTool(),
  new ElevationTool(),
  new StampTool(),
  new MeasureTool(),
  new ForcedMovementTool(),
  new TokenTool(),
  new LabelTool(),
  new SelectTool(),
  new PanTool(),
];

const toolMap = new Map<EditorToolId, EditorToolBase>();
for (const tool of ALL_TOOLS) {
  toolMap.set(tool.id, tool);
}

export function getTool(id: EditorToolId): EditorToolBase | undefined {
  return toolMap.get(id);
}

export function getAllTools(): EditorToolBase[] {
  return ALL_TOOLS;
}
