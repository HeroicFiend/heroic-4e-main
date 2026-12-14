/**
 * Monster Builder Store
 *
 * Manages the state of the monster creation/editing wizard.
 * Auto-calculates stats from level, role, and abilities.
 * Supports manual overrides for any computed value.
 */

import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type {
  Monster, MonsterRole, MonsterGroupRole, MonsterOrigin, MonsterType,
  MonsterSize, MonsterAbilityScores, MonsterPower, MonsterTrait,
  MonsterResistance, SoloPhase,
} from '@heroic4e/shared';
import { createDefaultMonster, DEFAULT_ABILITY_SCORES, SUGGESTED_ABILITIES } from '@heroic4e/shared';
import { autoCalculateStats, calculateDamage, calculateAttackBonus, abilityMod } from '../engine/monsterMath.js';
import {
  validateMonster, getComplexityRating, getEncounterContext,
  getReskinSuggestions, generateQuickMonster,
  type MonsterWarning, type ComplexityRating,
} from '../engine/monsterHelpers.js';

export const useMonsterBuilderStore = defineStore('monsterBuilder', () => {
  // ── Core state ──────────────────────────────────────────────────────────────

  const monster = ref<Partial<Monster>>(createDefaultMonster(''));
  const currentStep = ref(0);

  /** Deep-link preselects (?template= / ?theme= from compendium entries):
   *  the sidebar panels read + clear these to preselect their dropdowns.
   *  Selection only — nothing is applied without an explicit click. */
  const pendingTemplateId = ref<string | null>(null);
  const pendingThemeId = ref<string | null>(null);

  // ── Steps ───────────────────────────────────────────────────────────────────

  const STEPS = [
    { id: 'basics', label: 'Basics' },
    { id: 'abilities', label: 'Abilities' },
    { id: 'defenses', label: 'Defenses' },
    { id: 'powers', label: 'Powers' },
    { id: 'traits', label: 'Traits' },
    { id: 'equipment', label: 'Equipment' },
    { id: 'review', label: 'Review' },
  ] as const;

  // ── Auto-calculated stats ───────────────────────────────────────────────────

  const autoStats = computed(() => {
    const m = monster.value;
    return autoCalculateStats(
      m.level ?? 1,
      m.role ?? 'brute',
      m.groupRole ?? 'standard',
      m.abilities ?? DEFAULT_ABILITY_SCORES,
    );
  });

  // ── Effective values (override or auto) ─────────────────────────────────────

  const effectiveHP        = computed(() => monster.value.hpOverride ?? autoStats.value.hp);
  const effectiveAC        = computed(() => monster.value.acOverride ?? autoStats.value.ac);
  const effectiveFort      = computed(() => monster.value.fortOverride ?? autoStats.value.fortitude);
  const effectiveRef       = computed(() => monster.value.refOverride ?? autoStats.value.reflex);
  const effectiveWill      = computed(() => monster.value.willOverride ?? autoStats.value.will);
  const effectiveInit      = computed(() => monster.value.initiativeOverride ?? autoStats.value.initiative);
  const effectiveBloodied  = computed(() => Math.floor(effectiveHP.value / 2));

  // ── Suggested damage for powers ─────────────────────────────────────────────

  function suggestedDamage(usage: import('@heroic4e/shared').MonsterPowerUsage): string {
    return calculateDamage(monster.value.level ?? 1, monster.value.role ?? 'brute', usage);
  }

  function suggestedAttackBonus(): number {
    return calculateAttackBonus(monster.value.level ?? 1, monster.value.role ?? 'brute');
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  function setBasics(data: {
    name: string;
    level: number;
    role: MonsterRole;
    groupRole: MonsterGroupRole;
    origin: MonsterOrigin;
    type: MonsterType;
    size: MonsterSize;
    keywords?: string[];
    alignment?: string;
  }): void {
    Object.assign(monster.value, data);
  }

  function setAbilities(abilities: MonsterAbilityScores): void {
    monster.value.abilities = { ...abilities };
  }

  function applySuggestedAbilities(): void {
    const role = monster.value.role ?? 'brute';
    monster.value.abilities = { ...SUGGESTED_ABILITIES[role] };
  }

  function setSpeed(speed: number, modifiers?: string[]): void {
    monster.value.speed = speed;
    if (modifiers !== undefined) monster.value.speedModifiers = modifiers;
  }

  function addResistance(r: MonsterResistance): void {
    if (!monster.value.resistances) monster.value.resistances = [];
    monster.value.resistances.push(r);
  }

  function removeResistance(index: number): void {
    monster.value.resistances?.splice(index, 1);
  }

  function addImmunity(type: string): void {
    if (!monster.value.immunities) monster.value.immunities = [];
    if (!monster.value.immunities.includes(type)) {
      monster.value.immunities.push(type);
    }
  }

  function removeImmunity(type: string): void {
    if (monster.value.immunities) {
      monster.value.immunities = monster.value.immunities.filter(i => i !== type);
    }
  }

  function addVulnerability(r: MonsterResistance): void {
    if (!monster.value.vulnerabilities) monster.value.vulnerabilities = [];
    monster.value.vulnerabilities.push(r);
  }

  function removeVulnerability(index: number): void {
    monster.value.vulnerabilities?.splice(index, 1);
  }

  // ── Powers ──────────────────────────────────────────────────────────────────

  function addPower(power: MonsterPower): void {
    if (!monster.value.powers) monster.value.powers = [];
    monster.value.powers.push(power);
  }

  function updatePower(powerId: string, updates: Partial<MonsterPower>): void {
    const idx = monster.value.powers?.findIndex(p => p.id === powerId);
    if (idx !== undefined && idx >= 0 && monster.value.powers) {
      Object.assign(monster.value.powers[idx], updates);
    }
  }

  function removePower(powerId: string): void {
    if (monster.value.powers) {
      monster.value.powers = monster.value.powers.filter(p => p.id !== powerId);
    }
  }

  // ── Traits ──────────────────────────────────────────────────────────────────

  function addTrait(trait: MonsterTrait): void {
    if (!monster.value.traits) monster.value.traits = [];
    monster.value.traits.push(trait);
  }

  function removeTrait(traitId: string): void {
    if (monster.value.traits) {
      monster.value.traits = monster.value.traits.filter(t => t.id !== traitId);
    }
  }

  function updateTrait(traitId: string, patch: Partial<MonsterTrait>): void {
    if (monster.value.traits) {
      monster.value.traits = monster.value.traits.map(t =>
        t.id === traitId ? { ...t, ...patch } : t);
    }
  }

  // ── Equipment ───────────────────────────────────────────────────────────────

  function addEquipment(item: string): void {
    if (!monster.value.equipment) monster.value.equipment = [];
    monster.value.equipment.push(item);
  }

  function removeEquipment(index: number): void {
    monster.value.equipment?.splice(index, 1);
  }

  // ── Senses / Languages / Skills ─────────────────────────────────────────────

  function setSenses(senses: string[]): void {
    monster.value.senses = senses;
  }

  function setLanguages(languages: string[]): void {
    monster.value.languages = languages;
  }

  function setSkill(name: string, bonus: number): void {
    if (!monster.value.skills) monster.value.skills = {};
    monster.value.skills[name] = bonus;
  }

  function removeSkill(name: string): void {
    if (monster.value.skills) delete monster.value.skills[name];
  }

  // ── Finalize ────────────────────────────────────────────────────────────────

  /**
   * Build the complete Monster object with all computed values filled in.
   */
  function finalize(): Monster {
    const m = monster.value;
    const stats = autoStats.value;
    return {
      id: m.id || crypto.randomUUID(),
      name: m.name || 'Unnamed Monster',
      level: m.level ?? 1,
      role: m.role ?? 'brute',
      groupRole: m.groupRole ?? 'standard',
      origin: m.origin ?? 'natural',
      type: m.type ?? 'humanoid',
      size: m.size ?? 'medium',
      keywords: m.keywords ?? [],
      abilities: m.abilities ?? { ...DEFAULT_ABILITY_SCORES },
      hp: effectiveHP.value,
      bloodiedValue: effectiveBloodied.value,
      ac: effectiveAC.value,
      fortitude: effectiveFort.value,
      reflex: effectiveRef.value,
      will: effectiveWill.value,
      hpOverride: m.hpOverride,
      acOverride: m.acOverride,
      fortOverride: m.fortOverride,
      refOverride: m.refOverride,
      willOverride: m.willOverride,
      speed: m.speed ?? 6,
      speedModifiers: m.speedModifiers ?? [],
      initiative: effectiveInit.value,
      initiativeOverride: m.initiativeOverride,
      actionPoints: stats.actionPoints,
      savingThrows: stats.savingThrows,
      resistances: m.resistances ?? [],
      immunities: m.immunities ?? [],
      vulnerabilities: m.vulnerabilities ?? [],
      perception: stats.perception,
      senses: m.senses ?? [],
      languages: m.languages ?? ['Common'],
      skills: m.skills ?? {},
      powers: m.powers ?? [],
      traits: m.traits ?? [],
      equipment: m.equipment ?? [],
      alignment: m.alignment ?? 'Unaligned',
      description: m.description,
      flavor: m.flavor,
      // 0.8.349 (x9Lj8dFfKcZtDoZxi1G0): the uploaded portrait. Every save goes through this builder, which
      // listed every field but this one since the upload arrived in 0.8.083 — the image uploaded, showed in the
      // Basics step, and was gone from the saved monster (imported or not) on reopen, on the stat block and on tokens.
      ...(m.portraitUrl ? { portraitUrl: m.portraitUrl } : {}),
      // Companion Characters (DMG2): surge fields ride the statblock.
      ...(m.isCompanion ? {
        isCompanion: true,
        healingSurges: m.healingSurges ?? 0,
        surgeValue: m.surgeValue ?? Math.floor(effectiveHP.value / 4),
      } : {}),
      xp: stats.xp,
      tags: m.tags ?? [],
      sourcePackId: m.sourcePackId,
      createdBy: m.createdBy ?? '',
      createdAt: m.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    };
  }

  // ── Load / Reset ────────────────────────────────────────────────────────────

  function loadMonster(data: Monster): void {
    monster.value = { ...data };
    currentStep.value = 0;
  }

  // Editing an existing homebrew entry (deep link from a pack's Edit
  // button): the review step updates that entry in place instead of
  // saving a fresh copy.
  const editingPackId = ref<string | null>(null);
  const editingEntryId = ref<string | null>(null);

  function beginHomebrewEdit(packId: string, entryId: string, data: Monster): void {
    loadMonster(data);
    editingPackId.value = packId;
    editingEntryId.value = entryId;
  }

  function reset(createdBy: string): void {
    monster.value = createDefaultMonster(createdBy);
    currentStep.value = 0;
    editingPackId.value = null;
    editingEntryId.value = null;
  }

  // ── Quick Monster ───────────────────────────────────────────────────────────

  function quickGenerate(level: number, role: MonsterRole, groupRole: MonsterGroupRole, createdBy: string): void {
    const m = generateQuickMonster(level, role, groupRole, createdBy);
    monster.value = m;
    currentStep.value = STEPS.length - 1; // Jump to review
  }

  // ── Solo Phases ─────────────────────────────────────────────────────────────

  function addSoloPhase(phase: SoloPhase): void {
    if (!monster.value.soloPhases) monster.value.soloPhases = [];
    monster.value.soloPhases.push(phase);
  }

  function removeSoloPhase(phaseId: string): void {
    if (monster.value.soloPhases) {
      monster.value.soloPhases = monster.value.soloPhases.filter(p => p.id !== phaseId);
    }
  }

  function updateSoloPhase(phaseId: string, updates: Partial<SoloPhase>): void {
    const idx = monster.value.soloPhases?.findIndex(p => p.id === phaseId);
    if (idx !== undefined && idx >= 0 && monster.value.soloPhases) {
      Object.assign(monster.value.soloPhases[idx], updates);
    }
  }

  // ── Computed Helpers ────────────────────────────────────────────────────────

  const warnings = computed(() => validateMonster(monster.value));

  const complexity = computed(() => getComplexityRating(monster.value));

  const encounterContext = computed(() =>
    getEncounterContext(monster.value.level ?? 1, monster.value.groupRole ?? 'standard'),
  );

  const reskinSuggestions = computed(() =>
    getReskinSuggestions(monster.value.role ?? 'brute', monster.value.type ?? 'humanoid'),
  );

  const isSolo = computed(() => monster.value.groupRole === 'solo');
  const isElite = computed(() => monster.value.groupRole === 'elite');
  const isMinion = computed(() => monster.value.groupRole === 'minion');

  return {
    // State
    monster,
    currentStep,
    STEPS,
    pendingTemplateId,
    pendingThemeId,

    // Computed
    autoStats,
    effectiveHP,
    effectiveAC,
    effectiveFort,
    effectiveRef,
    effectiveWill,
    effectiveInit,
    effectiveBloodied,

    // Suggestions
    suggestedDamage,
    suggestedAttackBonus,

    // Actions
    setBasics,
    setAbilities,
    applySuggestedAbilities,
    setSpeed,
    addResistance,
    removeResistance,
    addImmunity,
    removeImmunity,
    addVulnerability,
    removeVulnerability,
    addPower,
    updatePower,
    removePower,
    addTrait,
    removeTrait,
    updateTrait,
    addEquipment,
    removeEquipment,
    setSenses,
    setLanguages,
    setSkill,
    removeSkill,
    finalize,
    loadMonster,
    beginHomebrewEdit,
    editingPackId,
    editingEntryId,
    reset,

    // Quick monster
    quickGenerate,

    // Solo phases
    addSoloPhase,
    removeSoloPhase,
    updateSoloPhase,

    // Helpers
    warnings,
    complexity,
    encounterContext,
    reskinSuggestions,
    isSolo,
    isElite,
    isMinion,
  };
});
