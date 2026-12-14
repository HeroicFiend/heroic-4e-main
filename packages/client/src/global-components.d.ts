/** Update 2 (D6): components registered on the app itself (main.ts), for the template type-checker. */
import type UiGlyph from './components/ui/UiGlyph.vue';
import type UiLoading from './components/ui/UiLoading.vue';

declare module 'vue' {
  interface GlobalComponents {
    UiGlyph: typeof UiGlyph;
    UiLoading: typeof UiLoading;
  }
}

export {};
