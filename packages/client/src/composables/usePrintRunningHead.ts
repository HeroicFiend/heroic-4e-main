/**
 * Puts the printable sheets' running head (utils/printRunningHead.ts) on the document while the page is mounted,
 * and takes it off again when it unmounts — so no other page's printout inherits it.
 */
import { runningHeadCss } from '../utils/printRunningHead.js';
import { usePageStyle } from './usePageStyle.js';

export function usePrintRunningHead(text: () => string | null | undefined): void {
  usePageStyle(() => runningHeadCss(text()), 'data-print-running-head');
}
