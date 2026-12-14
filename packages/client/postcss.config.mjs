// 0.8.353 (O-OPS-C): Vite loads this for every stylesheet and <style> block.
// color-mix() over CSS variables gets an @supports-not fallback for Safari 16.0-16.1 (see the plugin's header).
import colorMixFallback from './scripts/postcss-color-mix-fallback.mjs';

export default {
  plugins: [colorMixFallback()],
};
