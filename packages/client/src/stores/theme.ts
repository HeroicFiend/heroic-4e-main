/**
 * Theme store — manages light/dark mode with localStorage persistence.
 */

import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { STORAGE_KEYS } from '../constants.js';

type ThemeMode = 'dark' | 'light';
const STORAGE_KEY = STORAGE_KEYS.THEME;

export const useThemeStore = defineStore('theme', () => {
  const mode = ref<ThemeMode>(loadSaved());

  function loadSaved(): ThemeMode {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {}
    return 'dark';
  }

  function toggle() {
    mode.value = mode.value === 'dark' ? 'light' : 'dark';
  }

  function apply(m: ThemeMode) {
    if (m === 'light') {
      document.documentElement.classList.add('theme-light');
    } else {
      document.documentElement.classList.remove('theme-light');
    }
    localStorage.setItem(STORAGE_KEY, m);
  }

  // Apply on change
  watch(mode, apply, { immediate: true });

  return { mode, toggle };
});
