/**
 * Stand-in for the art half of each map theme on a copy that has no art pack: a plain preset floor, a plain wall
 * band (drawn in the wall colour, nothing requested) for walled themes, and no props. Rooms, dungeons and delves
 * still lay out the same way. See site-art-stub/assetManifest.ts for how the `@site-art/*` alias picks between
 * this stub and the real list (src/data/site-art/themeArt.ts).
 */
import type { ThemeArt, PropRole, ThemePropEntry } from '../themes.js';

/** The wall-band key's name part on a copy without the pack: `wall:plain` draws as the plain wall colour. */
const PLAIN_BAND = 'plain';

const noProps = (): Record<PropRole, ThemePropEntry[]> => ({ centerpiece: [], perimeter: [], corner: [], clutter: [] });

export const THEME_ART: Record<string, ThemeArt> = {
  crypt: { floor: 'stone', floorVariants: [], wallTexture: PLAIN_BAND, roles: noProps() },
  cave: { floor: 'dirt', floorVariants: [], wallTexture: PLAIN_BAND, roles: noProps() },
  tavern: { floor: 'wood', floorVariants: [], wallTexture: PLAIN_BAND, roles: noProps() },
  keep: { floor: 'floor', floorVariants: [], wallTexture: PLAIN_BAND, roles: noProps() },
  'forest-camp': { floor: 'grass', floorVariants: [], roles: noProps() },
  sewer: { floor: 'stone', floorVariants: [], wallTexture: PLAIN_BAND, roles: noProps() },
};
