/**
 * Stand-in for the ambient-effect and animated-prop art on a copy that has no art pack: the drawn effects (rain,
 * snow, embers…) need none; the art ones are hidden from the Objects panel; nothing animates. See
 * site-art-stub/assetManifest.ts for how the `@site-art/*` alias picks between this stub and the real list.
 */
import type { WeatherEmitterType } from '../../engine/types.js';
import type { PropAnim } from '../../engine/weather/WeatherSystem.js';

export const WEATHER_VARIANTS: Partial<Record<WeatherEmitterType, string[]>> = {};

export const WEATHER_THUMBS: Partial<Record<WeatherEmitterType, string>> = {};

export function artPropAnimation(_assetPath: string): PropAnim | null {
  return null;
}
