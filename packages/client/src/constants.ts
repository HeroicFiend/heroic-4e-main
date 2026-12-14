/** Centralized localStorage keys — prevents typos and makes keys discoverable. */
export const STORAGE_KEYS = {
  PREFERENCES: 'heroic4e_prefs',
  THEME: 'heroic4e_theme',
  SAVED_BUILDS: 'heroic4e_saved_builds',
  WORKING_BUILD: 'heroic4e_working_build',
  SHEET_MODE: 'heroic4e_sheet_mode',
  LAST_BUG_REPORT: 'heroic4e_last_bug_report',
  SHOW_ESSENTIALS: 'heroic4e_show_essentials',
  SCORING_MODE: 'heroic4e_scoring_mode',
} as const;

/** Shared timing constants. */
export const DEBOUNCE_MS = 300;
