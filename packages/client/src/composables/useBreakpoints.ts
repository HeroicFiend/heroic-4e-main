import { useBreakpoints as useVueUseBreakpoints } from '@vueuse/core'

/**
 * Canonical breakpoints for Heroic 4e.
 * Matches the values in styles/breakpoints.css.
 *
 * Usage:
 *   const bp = useBreakpoints()
 *   bp.isMobile.value   // true when viewport < 768
 *   bp.isTablet.value   // true when 768 <= viewport < 1024
 *   bp.isLaptop.value   // true when 1024 <= viewport < 1440
 *   bp.isDesktop.value  // true when viewport >= 1440
 *   bp.mobile.value     // true when viewport < 768  (alias)
 *   bp.tablet.value     // true when viewport >= 768
 *   bp.laptop.value     // true when viewport >= 1024
 *   bp.desktop.value    // true when viewport >= 1440
 */
export function useBreakpoints() {
  const breakpoints = useVueUseBreakpoints({
    tablet: 768,
    laptop: 1024,
    desktop: 1440,
  })

  return {
    // "is exactly this range" — mutually exclusive
    isMobile: breakpoints.smaller('tablet'),
    isTablet: breakpoints.between('tablet', 'laptop'),
    isLaptop: breakpoints.between('laptop', 'desktop'),
    isDesktop: breakpoints.greaterOrEqual('desktop'),

    // "at least this size" — inclusive upward
    mobile: breakpoints.smaller('tablet'),      // alias for isMobile
    tablet: breakpoints.greaterOrEqual('tablet'),
    laptop: breakpoints.greaterOrEqual('laptop'),
    desktop: breakpoints.greaterOrEqual('desktop'),
  }
}
