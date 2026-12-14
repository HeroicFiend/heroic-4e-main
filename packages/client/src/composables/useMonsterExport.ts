/**
 * Monster Roll20 export — the copy/download pair shared by the compendium monster page and the homebrew
 * monster page.
 *
 * "Is the copy and paste feature also available for monsters? I have a DM that'd love that. They spend so
 * long having to program everything." (a user, D&D Discord.) The character side already had this; the
 * state pattern here is the same one ExportModal.vue uses — Copy → "Copied"/"Copy failed", reset after a
 * couple of seconds, with Download as the fallback for a browser that blocks the clipboard.
 */
import { ref } from 'vue';
import type { Monster } from '@heroic4e/shared';
import { buildRoll20MonsterText, monsterExportFilename } from '../export/exportRoll20MonsterMacros.js';
import { copyTextToClipboard } from './useExport.js';
import { logAnalyticsEvent } from '../firebase.js';

export function useMonsterExport() {
  /** null = idle; the copy result is shown on the button for a moment. */
  const copyState = ref<'idle' | 'copied' | 'failed'>('idle');
  let resetTimer: ReturnType<typeof setTimeout> | undefined;

  function flash(state: 'copied' | 'failed'): void {
    copyState.value = state;
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => { copyState.value = 'idle'; }, 2500);
  }

  async function copyRoll20Macros(monster: Monster | null | undefined): Promise<boolean> {
    if (!monster) return false;
    logAnalyticsEvent('monster_export', { format: 'roll20-macros' });
    let ok = false;
    try {
      ok = await copyTextToClipboard(buildRoll20MonsterText(monster));
    } catch {
      ok = false;
    }
    flash(ok ? 'copied' : 'failed');
    return ok;
  }

  function downloadRoll20Macros(monster: Monster | null | undefined): void {
    if (!monster) return;
    logAnalyticsEvent('monster_export', { format: 'roll20-macros-download' });
    const blob = new Blob([buildRoll20MonsterText(monster)], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = monsterExportFilename(monster);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function copyLabel(): string {
    if (copyState.value === 'copied') return 'Copied';
    if (copyState.value === 'failed') return 'Copy failed';
    return 'Copy Roll20 macros';
  }

  return { copyState, copyLabel, copyRoll20Macros, downloadRoll20Macros };
}
