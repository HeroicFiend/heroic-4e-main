/**
 * Plain-text statblock for the clipboard — the corpus showed people
 * screenshotting statblocks or hand-retyping them into notes/VTT chat
 * because no 4e tool offers copy-as-text. Format: name, type line,
 * stat-line fields in stored order (internal underscore keys skipped),
 * flavor, then tag-stripped description.
 */
import { copyText } from './clipboard.js';

interface ClipEntry {
  name?: string | null;
  displayText?: string | null;
  level?: number | null;
  flavor?: string | null;
  description?: string | null;
  fields?: Record<string, string> | null;
}

export function entryPlainText(e: ClipEntry): string {
  const lines: string[] = [];
  if (e.name) lines.push(e.name);
  if (e.displayText) lines.push(e.displayText);
  lines.push('');
  for (const [k, v] of Object.entries(e.fields ?? {})) {
    if (k.startsWith('_')) continue;
    const val = String(v ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (val) lines.push(`${k}: ${val}`);
  }
  if (e.flavor) lines.push('', e.flavor.trim());
  const desc = String(e.description ?? '')
    // Companion/summoned-creature blocks separate their lines with a bare
    // CR; pasted as-is those land as one run-on line in most editors.
    .replace(/\r\n?/g, '\n')
    .replace(/<br\s*\/?>(\s*)/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (desc) lines.push('', desc);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/** 0.8.351: through utils/clipboard (timeout + fallback; a failure is a toast, never a throw). */
export async function copyEntryText(e: ClipEntry): Promise<boolean> {
  return copyText(entryPlainText(e));
}
