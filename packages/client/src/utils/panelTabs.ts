/**
 * Update 2 (A1): the table's panel tabs — their names, their order, and how many fit.
 *
 * The tabs said Enc, Init, SC, p42, Msgs; at 1280 wide four of the DM's thirteen ran off the edge of a row that
 * scrolled with no scrollbar. Each panel now has its full name and an icon, in three groups (Run the fight, Talk,
 * Prepare), most-used first. What does not fit goes into a "More" menu by itself — nothing is ever off-screen, and
 * nothing has a name that must be learned by hovering.
 *
 * Pure: the icon is a KEY (the component maps keys to Lucide components). Tested in tests/unit/u2-panel-tabs.test.ts.
 */
export type PanelGroup = 'run' | 'talk' | 'prepare';

export interface PanelTabDef {
  id: string;
  label: string;
  /** A shorter word for a narrow row; the full name is still the accessible name. */
  short?: string;
  icon: string;
  group: PanelGroup;
  /** One line for the More menu and the tooltip. */
  hint: string;
}

export const PANEL_GROUP_LABEL: Record<PanelGroup, string> = { run: 'Run the fight', talk: 'Talk', prepare: 'Prepare' };

/** Every panel the table can open, in the order the row shows them. */
export const PANEL_TABS: ReadonlyArray<PanelTabDef> = [
  { id: 'initiative', label: 'Initiative', icon: 'initiative', group: 'run', hint: 'Whose turn it is, and the order' },
  { id: 'party', label: 'Party', icon: 'party', group: 'run', hint: 'Every character: hit points, surges, conditions' },
  { id: 'powercards', label: 'Cards', icon: 'cards', group: 'run', hint: 'A character’s powers, ready to use' },
  { id: 'dice', label: 'Dice', icon: 'dice', group: 'run', hint: 'Roll anything' },
  { id: 'chat', label: 'Chat', icon: 'chat', group: 'talk', hint: 'Talk to the table' },
  { id: 'messages', label: 'Messages', icon: 'messages', group: 'talk', hint: 'Private conversations in this campaign' },
  { id: 'log', label: 'Log', icon: 'log', group: 'talk', hint: 'What has happened, in order' },
  { id: 'encounter', label: 'Encounters', icon: 'encounters', group: 'prepare', hint: 'Build a fight and place it' },
  { id: 'tokens', label: 'Tokens', icon: 'tokens', group: 'prepare', hint: 'Everything on the map, as a list' },
  { id: 'plan', label: 'Plan', icon: 'plan', group: 'prepare', hint: 'Tonight’s scenes and notes' },
  { id: 'challenge', label: 'Skill challenge', short: 'Challenge', icon: 'challenge', group: 'run', hint: 'Run a skill challenge' },
  { id: 'page42', label: 'Improvise', icon: 'improvise', group: 'run', hint: 'DCs and damage for anything (DMG p.42)' },
  { id: 'handouts', label: 'Files', icon: 'files', group: 'prepare', hint: 'Handouts and pictures to show the table' },
];

/** The tabs for the panels a seat has, in row order; a label override wins (Cards reads "Decks" beside the power bar). */
export function panelTabsFor(ids: ReadonlyArray<string>, labels: Readonly<Record<string, string>> = {}): PanelTabDef[] {
  const want = new Set(ids);
  return PANEL_TABS.filter(t => want.has(t.id)).map(t => (labels[t.id] ? { ...t, label: labels[t.id], short: undefined } : t));
}

/**
 * How many tabs fit in `available` px, given each tab's width in row order, the gap between them and the width the
 * "More" button needs when anything is left over. All fit → all; otherwise as many as fit beside More (at least 0).
 * An open panel is never hidden by this: the component moves an overflowed open tab into the last visible slot.
 */
export function fitCount(widths: ReadonlyArray<number>, available: number, moreWidth: number, gap = 4): number {
  if (!widths.length) return 0;
  const total = widths.reduce((n, w) => n + w, 0) + gap * (widths.length - 1);
  if (total <= available) return widths.length;
  let used = moreWidth;
  let n = 0;
  for (const w of widths) {
    const next = used + gap + w;
    if (next > available) break;
    used = next; n += 1;
  }
  return n;
}

/**
 * Which tabs show in the row and which go under More. The first `count` show; an OPEN panel that would be hidden
 * takes the place of the last visible tab that is not open (so the row always shows what is open on screen).
 */
export function splitTabs<T extends { id: string }>(tabs: ReadonlyArray<T>, count: number, open: ReadonlySet<string>): { row: T[]; more: T[] } {
  const row = tabs.slice(0, Math.max(0, count));
  const more = tabs.slice(Math.max(0, count));
  for (let i = 0; i < more.length; i++) {
    if (!open.has(more[i].id)) continue;
    let swap = -1;
    for (let j = row.length - 1; j >= 0; j--) if (!open.has(row[j].id)) { swap = j; break; }
    if (swap < 0) break;
    const out = row[swap];
    row[swap] = more[i];
    more[i] = out;
  }
  // Keep both lists in the tabs' own order.
  const order = new Map(tabs.map((t, i) => [t.id, i]));
  const byOrder = (a: T, b: T): number => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
  return { row: row.sort(byOrder), more: more.sort(byOrder) };
}
