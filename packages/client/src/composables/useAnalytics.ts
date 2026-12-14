/**
 * Analytics composable — wraps Firebase Analytics (GA4) with typed event helpers.
 * All functions are no-ops when analytics is not configured.
 *
 * Events tracked:
 *   Auth:       login, sign_up
 *   Builder:    builder_race_selected, builder_class_selected, builder_level_changed,
 *               builder_paragon_selected, builder_epic_selected,
 *               builder_feat_added, builder_feat_removed,
 *               builder_power_added, builder_equipment_added,
 *               builder_step_viewed, builder_choice_completed
 *   Saves:      character_save, character_load, character_new,
 *               character_export, character_import, character_delete,
 *               cloud_save, cloud_load, cloud_delete
 *   Compendium: compendium_search, compendium_entry_view, compendium_category_browse
 *   Navigation: page_view (router hook)
 *   Feedback:   bug_report_submitted
 *   Profile:    username_claimed, profile_name_updated
 *   UI:         theme_toggled, homebrew_toggled
 *   Starter:    starter_suggestion_used
 */

import { logAnalyticsEvent, setAnalyticsUserId } from '../firebase.js';

export function useAnalytics() {

  // ── Auth ────────────────────────────────────────────────────

  function trackLogin(method: 'google' | 'email') {
    logAnalyticsEvent('login', { method });
  }

  function trackSignUp(method: 'google' | 'email') {
    logAnalyticsEvent('sign_up', { method });
  }

  function identifyUser(uid: string | null) {
    setAnalyticsUserId(uid);
  }

  // ── Builder ─────────────────────────────────────────────────

  function trackRaceSelected(raceName: string) {
    logAnalyticsEvent('builder_race_selected', { race_name: raceName });
  }

  function trackClassSelected(className: string, supportLevel: string) {
    logAnalyticsEvent('builder_class_selected', { class_name: className, support_level: supportLevel });
  }

  function trackHybridClassSelected(className: string) {
    logAnalyticsEvent('builder_hybrid_class_selected', { class_name: className });
  }

  function trackLevelChanged(level: number, tier: string) {
    logAnalyticsEvent('builder_level_changed', { level, tier });
  }

  function trackParagonSelected(pathName: string) {
    logAnalyticsEvent('builder_paragon_selected', { path_name: pathName });
  }

  function trackEpicSelected(destinyName: string) {
    logAnalyticsEvent('builder_epic_selected', { destiny_name: destinyName });
  }

  function trackFeatAdded(featName: string) {
    logAnalyticsEvent('builder_feat_added', { feat_name: featName });
  }

  function trackFeatRemoved(featName: string) {
    logAnalyticsEvent('builder_feat_removed', { feat_name: featName });
  }

  function trackPowerAdded(powerUsage: string, powerLevel: number) {
    logAnalyticsEvent('builder_power_added', { power_usage: powerUsage, power_level: powerLevel });
  }

  function trackEquipmentAdded(itemSlot: string | undefined) {
    logAnalyticsEvent('builder_equipment_added', { item_slot: itemSlot ?? 'none' });
  }

  function trackStepViewed(step: string) {
    logAnalyticsEvent('builder_step_viewed', { step });
  }

  function trackChoiceCompleted(choiceType: 'language' | 'skill') {
    logAnalyticsEvent('builder_choice_completed', { choice_type: choiceType });
  }

  // ── Saves / Load ────────────────────────────────────────────

  function trackCharacterSave(params: { level: number; hasRace: boolean; hasClass: boolean; isCloud: boolean }) {
    logAnalyticsEvent('character_save', {
      level: params.level,
      has_race: params.hasRace,
      has_class: params.hasClass,
      is_cloud: params.isCloud,
    });
  }

  function trackCharacterLoad(source: 'local' | 'cloud' | 'import') {
    logAnalyticsEvent('character_load', { source });
  }

  function trackCharacterNew() {
    logAnalyticsEvent('character_new');
  }

  function trackCharacterExport() {
    logAnalyticsEvent('character_export');
  }

  function trackCharacterImport() {
    logAnalyticsEvent('character_import');
  }

  function trackCharacterDelete(source: 'local' | 'cloud') {
    logAnalyticsEvent('character_delete', { source });
  }

  // ── Compendium ──────────────────────────────────────────────

  /** Call after results arrive — queryLength instead of raw query text for privacy */
  function trackCompendiumSearch(params: { queryLength: number; category: string; resultCount: number }) {
    logAnalyticsEvent('compendium_search', {
      query_length: params.queryLength,
      category: params.category,
      result_count: params.resultCount,
    });
  }

  function trackCompendiumEntryView(category: string) {
    logAnalyticsEvent('compendium_entry_view', { category });
  }

  function trackCompendiumCategoryBrowse(category: string) {
    logAnalyticsEvent('compendium_category_browse', { category });
  }

  // ── Feedback ────────────────────────────────────────────────

  function trackBugReportSubmitted(hasScreenshot: boolean) {
    logAnalyticsEvent('bug_report_submitted', { has_screenshot: hasScreenshot });
  }

  // ── Profile / Account ───────────────────────────────────────

  function trackUsernameClaimed(source: 'signup' | 'profile') {
    logAnalyticsEvent('username_claimed', { source });
  }

  function trackProfileNameUpdated() {
    logAnalyticsEvent('profile_name_updated');
  }

  // ── UI Interactions ─────────────────────────────────────────

  function trackThemeToggled(newTheme: 'light' | 'dark') {
    logAnalyticsEvent('theme_toggled', { new_theme: newTheme });
  }

  function trackHomebrewToggled(enabled: boolean) {
    logAnalyticsEvent('homebrew_toggled', { enabled });
  }

  // ── Starter Suggestions ─────────────────────────────────────

  function trackStarterSuggestionUsed(itemName: string, groupKey: string) {
    logAnalyticsEvent('starter_suggestion_used', { item_name: itemName, group_key: groupKey });
  }

  // ── Source Filtering ───────────────────────────────────────

  function trackSourceFilterChanged(disabledCount: number, totalSources: number) {
    logAnalyticsEvent('source_filter_changed', { disabled_count: disabledCount, total_sources: totalSources });
  }

  function trackSourceFilterGroupToggled(groupKey: string, disabled: boolean) {
    logAnalyticsEvent('source_filter_group_toggled', { group_key: groupKey, disabled });
  }

  // ── Modal / Detail views ───────────────────────────────────

  function trackEntryDetailModal(category: string, entryName: string) {
    logAnalyticsEvent('entry_detail_modal', { category, entry_name: entryName });
  }

  // ── Search ─────────────────────────────────────────────────

  function trackSearchNoResults(query: string, category: string) {
    logAnalyticsEvent('search_no_results', { query_length: query.length, category });
  }

  return {
    trackLogin, trackSignUp, identifyUser,
    trackRaceSelected, trackClassSelected, trackHybridClassSelected,
    trackLevelChanged, trackParagonSelected, trackEpicSelected,
    trackFeatAdded, trackFeatRemoved, trackPowerAdded, trackEquipmentAdded,
    trackStepViewed, trackChoiceCompleted,
    trackCharacterSave, trackCharacterLoad, trackCharacterNew,
    trackCharacterExport, trackCharacterImport, trackCharacterDelete,
    trackCompendiumSearch, trackCompendiumEntryView, trackCompendiumCategoryBrowse,
    trackBugReportSubmitted,
    trackUsernameClaimed, trackProfileNameUpdated,
    trackThemeToggled, trackHomebrewToggled,
    trackStarterSuggestionUsed,
    trackSourceFilterChanged, trackSourceFilterGroupToggled,
    trackEntryDetailModal, trackSearchNoResults,
  };
}
