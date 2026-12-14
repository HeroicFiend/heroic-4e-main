/**
 * Maps each EditorToolId to the layer it operates on.
 * Empty string = no layer switch (tool is layer-agnostic).
 */
export const TOOL_LAYER_MAP: Record<string, string> = {
  // Terrain painting
  paint:         'terrain',
  erase:         'terrain',
  rect:          'terrain',
  room:          'terrain',
  corridor:      'terrain',
  fill:          'terrain',

  // Wall / door
  wall:          'walls',
  door:          'walls',

  // Object placement
  object:        'objects',
  scatter:       'objects',

  // Lighting
  light:         'lighting',

  // Zones / effects / 4e tools
  zone:           'effects',
  template:       'effects',
  terrainMarker:  'effects',
  forcedMovement: 'effects',

  // Labels
  label:         'labels',

  // Fog
  fogReveal:     'fog',
  fogHide:       'fog',

  // Token layer
  token: 'tokens',

  // Layer-agnostic (no auto-switch)
  select:  '',
  measure: '',
};
