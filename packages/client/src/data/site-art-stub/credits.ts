/**
 * Stand-in for the art pack's footer credit, on a copy that has no art pack: there is no art of anyone's to credit
 * and no logo file, so the credit is null and components/AppFooter.vue shows nothing in its place. See
 * site-art-stub/assetManifest.ts for how the `@site-art/*` alias picks between this stub and the real list.
 */

export interface ArtCredit {
  /** Shown as the logo's alt text. */
  name: string;
  /** The credit line beside the logo. */
  line: string;
  href: string;
  /** Logo for the light theme (dark text). */
  logoOnLight: string;
  /** Logo for the dark theme (light text). */
  logoOnDark: string;
}

export const ART_CREDIT: ArtCredit | null = null;
