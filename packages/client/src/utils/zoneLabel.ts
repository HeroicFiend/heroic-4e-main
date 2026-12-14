/**
 * 0.8.363 (yZ7aEull: "the description of the effect is ON THE MAP visible to everyone, in a text box
 * sprawling all the way across the map and off the sides").
 *
 * A zone on the map shows its NAME only — short, inside its own squares, in world units so it grows and shrinks with
 * the zoom. What it does is read on demand: the mouse resting on one of its squares, a tap (or long press) on a phone,
 * and the zone list.
 */

export interface ZoneLike {
  id: string;
  cells: string[];
  label: string;
  description?: string;
  powerName?: string;
  ownerName?: string;
  hidden?: boolean;
}

/** A zone name cut to at most `maxChars` characters, with an ellipsis when cut (never mid-surrogate). */
export function shortZoneName(label: string, maxChars: number): string {
  const name = (label || 'Zone').replace(/\s+/g, ' ').trim() || 'Zone';
  const chars = [...name];
  if (chars.length <= maxChars) return name;
  return `${chars.slice(0, Math.max(1, maxChars - 1)).join('').trimEnd()}…`;
}

/** The squares' bounding box, in squares. */
export function zoneBounds(cells: ReadonlyArray<{ x: number; y: number }>): { minX: number; maxX: number; minY: number; maxY: number } | null {
  if (cells.length === 0) return null;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const c of cells) {
    if (c.x < minX) minX = c.x;
    if (c.x > maxX) maxX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.y > maxY) maxY = c.y;
  }
  return { minX, maxX, minY, maxY };
}

/** How many characters of a name fit across `widthSquares` squares at the zone label's size (about 5.5 per square; the
 *  engine shrinks a label that still overflows). */
export function zoneNameFit(widthSquares: number): number {
  return Math.max(5, Math.floor(widthSquares * 5.5));
}

/** The zones drawn on this square (a hidden zone is not drawn, so it is not described), for the hover / tap card. */
export function zonesAtCell<Z extends ZoneLike>(zones: ReadonlyArray<Z>, cell: { x: number; y: number }): Z[] {
  const key = `${cell.x},${cell.y}`;
  return zones.filter(z => !z.hidden && z.cells.includes(key));
}

/** The card's lines for one zone: its name, then what it does (and whose it is) when the zone says. */
export function zoneTipLines(z: ZoneLike): { title: string; lines: string[] } {
  const lines: string[] = [];
  if (z.description?.trim()) lines.push(z.description.trim());
  if (z.ownerName) lines.push(`Placed by ${z.ownerName}${z.powerName && z.powerName !== z.label ? ` (${z.powerName})` : ''}`);
  return { title: z.label || 'Zone', lines };
}

/**
 * 0.8.369 (ORhjG0BD — a user asked that a zone or wall a power placed carry the power's name, and that hovering it (a
 * press on a phone) say what it does, with the numbers that depend on whoever placed it already worked out). Earlier:
 * yZ7aEull (0.8.363) took the effect text off the map and put it on this card, but the card said the zone's text in one
 * block, named the maker by the name stored at placement (a monster's true name, to a player who has not been told it)
 * and never said whose power it was or how long it lasts.
 *
 * One card for an area on the table's map:
 *  - title: the name on the map — the originating power's name when a power placed it, the maker's own name for one drawn
 *    by hand (never anything else);
 *  - whose: "<maker>'s power" (and the power's name when the area was renamed), the maker as THIS viewer is shown them
 *    (`ownerShown`: the page resolves the maker's token — a hidden creature is "an unseen creature", a creature not named
 *    to the players by its shown name);
 *  - the lines that concern the area: the zone's own sentences as stored — worked out for the maker when it was placed
 *    (utils/zoneTiming `zoneTextForOwner`), one sentence a line; nothing is added to a printed line it could not work out;
 *    `secret` (a creature whose powers the table has not shown this viewer) keeps them off the card;
 *  - its clock, in words.
 * Plain text only: every value is rendered as text (Vue text interpolation), never as HTML.
 */
export interface ZoneCardZone extends ZoneLike {
  durationType?: 'rounds' | 'endOfOwnerNext' | 'saveEnds' | 'sustain' | 'endOfEncounter';
  sustainAction?: 'minor' | 'move' | 'standard';
  auraRadius?: number;
  anchorTokenId?: string;
  ownerTokenId?: string;
  ownerKind?: 'hero' | 'creature';
}

/** What the viewer's screen knows of the maker of a zone. */
export interface ZoneOwnerSight {
  isDm: boolean;
  /** The maker's token as this screen holds it — null when this screen has no such token (a player's screen holds no
   *  hidden creature at all; a hero's token may have left the map). */
  ownerTok: { name: string } | null;
  /** The maker is hidden from this viewer (hidden, or out of their sight). */
  unseen: boolean;
  /** The maker's name as this viewer is shown it. */
  shownName: string | null;
  /** The table shows this viewer the maker's powers (utils/creatureView `parts.powers`). */
  powersShown: boolean;
}

/**
 * 0.8.369 review (F1 — a hidden monster's zone showed its true name and its power's text to a player): what a viewer is
 * told of a zone's maker, the rule written once:
 *  - the DM: everything (the maker's own name);
 *  - a zone with no maker's token (drawn by hand, or placed before 0.8.369): the name stored with it — the DM's own words;
 *  - a hero's zone (`ownerKind: 'hero'` — a hero's card is public at the table): the hero as shown (a hero hidden from the
 *    viewer is "an unseen creature"; a hero whose token has left the map, by the stored name); its name and text shown;
 *  - any other maker (a creature's card): a maker this screen cannot find among its tokens, or one hidden from the viewer,
 *    is "an unseen creature", and the power's name and text are not shown; a maker in view whose powers the table has not
 *    shown this viewer: their shown name, and the power's name and text are not shown (`nameHidden`, `secret`).
 * `nameHidden` covers the name on the map as well as the card's title.
 */
export function zoneOwnerView(z: Pick<ZoneCardZone, 'ownerTokenId' | 'ownerKind' | 'ownerName'>, s: ZoneOwnerSight): { ownerShown: string | null; secret: boolean; nameHidden: boolean } {
  if (s.isDm) return { ownerShown: s.ownerTok?.name ?? z.ownerName ?? null, secret: false, nameHidden: false };
  if (!z.ownerTokenId) return { ownerShown: z.ownerName ?? null, secret: false, nameHidden: false };
  const unseen = 'an unseen creature';
  if (z.ownerKind === 'hero') {
    return { ownerShown: s.ownerTok ? (s.unseen ? unseen : s.shownName ?? s.ownerTok.name) : z.ownerName ?? null, secret: false, nameHidden: false };
  }
  if (!s.ownerTok || s.unseen) return { ownerShown: unseen, secret: true, nameHidden: true };
  const hidden = !s.powersShown;
  return { ownerShown: s.shownName ?? s.ownerTok.name, secret: hidden, nameHidden: hidden };
}

/** The title an area shows a viewer from whom its power's name is kept. */
export const UNNAMED_ZONE_TITLE = 'An area';

/**
 * What a viewer's screen calls a zone in a line of its own (the terms of a roll, an entry on the power bar): its
 * power's name, else its label; `UNNAMED_ZONE_TITLE` where the name is kept from this viewer (`zoneOwnerView`).
 */
export function zoneNameShown(z: Pick<ZoneLike, 'label' | 'powerName'>, view: { nameHidden?: boolean } = {}): string {
  return view.nameHidden ? UNNAMED_ZONE_TITLE : z.powerName || z.label;
}

/**
 * The line a screen shows when a creature's move ends inside a zone it did not start in, as this viewer may read it:
 * the zone's name and its text, or "an area" and no text where they are kept from the viewer (`zoneOwnerView`). The
 * card on hover and this line follow the same rule, so walking into an area tells a player no more than hovering it.
 */
export function zoneEntryLine(who: string, z: Pick<ZoneLike, 'label' | 'powerName' | 'description'>, view: { secret?: boolean; nameHidden?: boolean } = {}): string {
  const name = view.nameHidden ? UNNAMED_ZONE_TITLE.toLowerCase() : z.label || z.powerName || 'a zone';
  const text = view.secret ? '' : (z.description ?? '').trim();
  return `${who} enters ${name}${text ? ` — ${text}` : ''}`;
}

/**
 * 0.8.370 (left by 0.8.369's review of ORhjG0BD): a line the table writes to the shared log about an area — sustained, a
 * zone's action, a creature dropping in it. The DM's screen wrote the power's name and its text in it, so players read in
 * the log what the map keeps from them. One line is built twice by `line`: as the writing screen is told it (`self`) and as
 * the players are told it (`players`) — both views are `zoneOwnerView`'s answers, never a rule of their own: `name` is the
 * zone's name as shown (`zoneNameShown`: "An area" where it is kept), and `text(s)` gives back the zone's own words, or ''
 * where they are kept (`secret`). `publicText` is set only when the players' line differs (the log then writes the players'
 * line for everyone and the full one for the DM: utils/logAudience `routeLine`). Creature names are masked by the log's
 * own rule, not here.
 */
export function zoneLogLine(
  z: Pick<ZoneLike, 'label' | 'powerName'>,
  self: { secret?: boolean; nameHidden?: boolean },
  players: { secret?: boolean; nameHidden?: boolean },
  line: (say: { name: string; text: (s: string | null | undefined) => string }) => string,
): { message: string; publicText?: string } {
  const build = (v: { secret?: boolean; nameHidden?: boolean }) =>
    line({ name: zoneNameShown(z, v), text: s => (v.secret ? '' : (s ?? '').trim()) });
  const message = build(self);
  const shown = build(players);
  return shown === message ? { message } : { message, publicText: shown };
}

/** At most this many sentence lines on the card (the rest is "…"), so it stays small on a phone. */
export const ZONE_CARD_MAX_LINES = 6;

export function zoneCard(z: ZoneCardZone, opts: { ownerShown?: string | null; secret?: boolean; nameHidden?: boolean } = {}): { title: string; lines: string[] } {
  const title = opts.nameHidden ? UNNAMED_ZONE_TITLE : (z.label || z.powerName || 'Zone').replace(/\s+/g, ' ').trim() || 'Zone';
  const lines: string[] = [];
  const owner = opts.ownerShown === undefined ? (z.ownerName ?? null) : opts.ownerShown;
  const power = opts.nameHidden ? null : z.powerName?.replace(/\s+/g, ' ').trim() || null;
  if (opts.nameHidden) lines.push(owner ? `${owner}'s power` : 'A power');
  else if (power) lines.push(owner ? `${owner}'s power${power !== title ? ` (${power})` : ''}` : power !== title ? `From ${power}` : 'A power');
  else if (owner) lines.push(`Placed by ${owner}`);
  if (!opts.secret) {
    const sentences = (z.description ?? '').replace(/\s+/g, ' ').trim().replace(/\.\s+/g, '.\u0000').split('\u0000').map(s => s.trim()).filter(Boolean);
    lines.push(...sentences.slice(0, ZONE_CARD_MAX_LINES));
    if (sentences.length > ZONE_CARD_MAX_LINES) lines.push('…');
  }
  const clock = zoneClockWords(z, owner);
  if (clock) lines.push(clock);
  return { title, lines };
}

/** How long the area lasts, as the table keeps it. */
export function zoneClockWords(z: Pick<ZoneCardZone, 'durationType' | 'sustainAction' | 'auraRadius' | 'anchorTokenId'>, owner: string | null): string | null {
  const who = owner ?? 'its maker';
  const aura = z.anchorTokenId && z.auraRadius ? `Aura ${z.auraRadius} around ${who}, moving with them` : null;
  const clock = z.durationType === 'endOfOwnerNext' ? `until the end of ${who}'s next turn`
    : z.durationType === 'sustain' ? `while ${who} sustains it${z.sustainAction ? ` (a ${z.sustainAction} action)` : ''}`
      : z.durationType === 'endOfEncounter' ? 'until the end of the encounter'
        : z.durationType === 'saveEnds' ? 'until a saving throw ends it' : null;
  if (aura && clock) return `${aura}; lasts ${clock}`;
  if (aura) return aura;
  return clock ? `Lasts ${clock}` : null;
}
