/**
 * VTT keyboard shortcuts — DM and players.
 *
 * Bindings are configurable: defaults below, personal overrides merged from
 * localStorage['vtt-keybindings'] as JSON, e.g. {"panUp":["k"]}. A settings
 * UI can write that key later; the shape is already stable.
 *
 * Camera: WASD / arrows pan, +/- zoom, F fit map to screen.
 * Panels:  I initiative, T tokens, Q dice, C chat, E encounter (DM).
 * Tools:   V select, H pan, M measure, P place token,
 *          R reveal fog (DM), X hide fog (DM).
 */
import { onMounted, onUnmounted } from 'vue';

export type VttAction =
  | 'panUp' | 'panDown' | 'panLeft' | 'panRight'
  | 'zoomIn' | 'zoomOut' | 'fitMap'
  | 'toolSelect' | 'toolPan' | 'toolMeasure' | 'toolPlaceToken'
  | 'toolFogReveal' | 'toolFogHide'
  | 'panelInitiative' | 'panelTokens' | 'panelDice' | 'panelChat' | 'panelEncounter';

export const DEFAULT_VTT_KEYBINDINGS: Record<VttAction, string[]> = {
  panUp: ['w', 'ArrowUp'],
  panDown: ['s', 'ArrowDown'],
  panLeft: ['a', 'ArrowLeft'],
  panRight: ['d', 'ArrowRight'],
  zoomIn: ['=', '+'],
  zoomOut: ['-', '_'],
  fitMap: ['f'],
  toolSelect: ['v'],
  toolPan: ['h'],
  toolMeasure: ['m'],
  toolPlaceToken: ['p'],
  toolFogReveal: ['r'],
  toolFogHide: ['x'],
  panelInitiative: ['i'],
  panelTokens: ['t'],
  panelDice: ['q'],
  panelChat: ['c'],
  panelEncounter: ['e'],
};

/** DM-only actions — ignored for players. */
const DM_ONLY: Set<VttAction> = new Set(['toolFogReveal', 'toolFogHide', 'panelEncounter']);

const PAN_STEP = 48; // screen px per key event (auto-repeat gives smooth motion)

export function loadVttKeybindings(): Record<VttAction, string[]> {
  try {
    const raw = localStorage.getItem('vtt-keybindings');
    if (!raw) return DEFAULT_VTT_KEYBINDINGS;
    const overrides = JSON.parse(raw) as Partial<Record<VttAction, string[]>>;
    return { ...DEFAULT_VTT_KEYBINDINGS, ...overrides };
  } catch {
    return DEFAULT_VTT_KEYBINDINGS;
  }
}

export interface VttKeybindingHandlers {
  isDm: () => boolean;
  panBy: (dx: number, dy: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  fitMap: () => void;
  setTool: (tool: 'select' | 'pan' | 'measure' | 'place-token' | 'fog-reveal' | 'fog-hide') => void;
  setPanel: (panel: 'initiative' | 'tokens' | 'dice' | 'chat' | 'encounter') => void;
}

/** Persist personal overrides and apply them live in any mounted VTT. */
export function saveVttKeybindings(bindings: Record<VttAction, string[]>): void {
  localStorage.setItem('vtt-keybindings', JSON.stringify(bindings));
  window.dispatchEvent(new CustomEvent('heroic4e:keybindings-changed'));
}

/** Human-readable labels for the settings UI. */
export const VTT_ACTION_LABELS: Record<VttAction, string> = {
  panUp: 'Pan up', panDown: 'Pan down', panLeft: 'Pan left', panRight: 'Pan right',
  zoomIn: 'Zoom in', zoomOut: 'Zoom out', fitMap: 'Fit map to screen',
  toolSelect: 'Select tool', toolPan: 'Pan tool', toolMeasure: 'Measure tool',
  toolPlaceToken: 'Place token', toolFogReveal: 'Reveal fog (DM)', toolFogHide: 'Hide fog (DM)',
  panelInitiative: 'Initiative panel', panelTokens: 'Tokens panel', panelDice: 'Dice panel',
  panelChat: 'Chat panel', panelEncounter: 'Encounter panel (DM)',
};

export function useVttKeybindings(handlers: VttKeybindingHandlers): { bindings: Record<VttAction, string[]> } {
  let bindings = loadVttKeybindings();
  const keyToAction = new Map<string, VttAction>();
  function rebuild(): void {
    bindings = loadVttKeybindings();
    keyToAction.clear();
    for (const [action, keys] of Object.entries(bindings) as Array<[VttAction, string[]]>) {
      for (const k of keys) keyToAction.set(k.length === 1 ? k.toLowerCase() : k, action);
    }
  }
  rebuild();
  const onChanged = () => rebuild();

  function onKeyDown(e: KeyboardEvent): void {
    // Never steal keys from text entry or with app-reserved modifiers.
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const action = keyToAction.get(e.key.length === 1 ? e.key.toLowerCase() : e.key);
    if (!action) return;
    if (DM_ONLY.has(action) && !handlers.isDm()) return;
    e.preventDefault();

    switch (action) {
      case 'panUp':    handlers.panBy(0, -PAN_STEP); break;
      case 'panDown':  handlers.panBy(0, PAN_STEP); break;
      case 'panLeft':  handlers.panBy(-PAN_STEP, 0); break;
      case 'panRight': handlers.panBy(PAN_STEP, 0); break;
      case 'zoomIn':   handlers.zoomIn(); break;
      case 'zoomOut':  handlers.zoomOut(); break;
      case 'fitMap':   handlers.fitMap(); break;
      case 'toolSelect':     handlers.setTool('select'); break;
      case 'toolPan':        handlers.setTool('pan'); break;
      case 'toolMeasure':    handlers.setTool('measure'); break;
      case 'toolPlaceToken': handlers.setTool('place-token'); break;
      case 'toolFogReveal':  handlers.setTool('fog-reveal'); break;
      case 'toolFogHide':    handlers.setTool('fog-hide'); break;
      case 'panelInitiative': handlers.setPanel('initiative'); break;
      case 'panelTokens':     handlers.setPanel('tokens'); break;
      case 'panelDice':       handlers.setPanel('dice'); break;
      case 'panelChat':       handlers.setPanel('chat'); break;
      case 'panelEncounter':  handlers.setPanel('encounter'); break;
    }
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('heroic4e:keybindings-changed', onChanged);
  });
  onUnmounted(() => {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('heroic4e:keybindings-changed', onChanged);
  });

  return { bindings };
}
