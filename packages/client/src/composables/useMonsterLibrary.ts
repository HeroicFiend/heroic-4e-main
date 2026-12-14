/**
 * useMonsterLibrary — Load monsters from campaign's shared homebrew packs for VTT use.
 *
 * Fetches all monster entries from packs shared with the campaign,
 * converts HomebrewEntry → Monster format for the encounter builder and MonsterPanel.
 */

import { ref, type Ref } from 'vue';
import type { Monster, MonsterRole, MonsterGroupRole, MonsterSize, MonsterOrigin, MonsterType } from '@heroic4e/shared';
import type { FirestoreHomebrewEntry } from '@heroic4e/shared';
import { listHomebrewEntries } from '../firebaseHomebrew.js';
import { calculateXP } from '../engine/monsterMath.js';
import { splitSpeedModifiers } from '../utils/monsterBlockText.js';

/**
 * Convert a homebrew entry (category: 'monster') to a Monster object.
 * Uses the `fields` map for detailed monster data.
 */
export function homebrewToMonster(entry: FirestoreHomebrewEntry, packId: string): Monster | null {
  const f = entry.fields ?? {};

  // Monster-shaped categories only. 'companion' (DMG2 Companion Characters)
  // must convert too — the caller admits them but this guard silently
  // nulled them out of the VTT encounter list (a user's Splug).
  if (entry.category !== 'monster' && entry.category !== 'companion') return null;

  // Monster-Builder entries store the COMPLETE stat block as one JSON blob
  // (fields.monsterData) — the flat-fields fallback below has none of it,
  // so builder monsters arrived in the VTT with default HP/AC and zero
  // powers (audit 2026-08-03). Prefer the real block.
  if (f['monsterData']) {
    try {
      const m = JSON.parse(f['monsterData']) as Monster;
      if (m && m.name) {
        m.id = entry.id ?? m.id ?? `homebrew:${packId}:${entry.name}`;
        m.sourcePackId = packId;
        m.bloodiedValue = m.bloodiedValue || Math.floor((m.hp ?? 1) / 2);
        return m;
      }
    } catch { /* malformed blob — fall through to flat fields */ }
  }

  const level = entry.level ?? (parseInt(f['Level'] ?? '1', 10) || 1);
  const role = (f['Role'] ?? 'brute') as MonsterRole;
  const groupRole = (f['GroupRole'] ?? 'standard') as MonsterGroupRole;

  return {
    id: entry.id ?? `homebrew:${packId}:${entry.name}`,
    name: entry.name,
    level,
    role,
    groupRole,
    origin: (f['Origin'] ?? 'natural') as MonsterOrigin,
    type: (f['Type'] ?? 'humanoid') as MonsterType,
    size: (f['Size'] ?? 'medium') as MonsterSize,
    keywords: entry.keywords ?? [],
    abilities: {
      str: parseInt(f['Str'] ?? '10', 10),
      con: parseInt(f['Con'] ?? '10', 10),
      dex: parseInt(f['Dex'] ?? '10', 10),
      int: parseInt(f['Int'] ?? '10', 10),
      wis: parseInt(f['Wis'] ?? '10', 10),
      cha: parseInt(f['Cha'] ?? '10', 10),
    },
    hp: (parseInt(f['HP'] ?? '1', 10) || (level * 8 + 20)),
    bloodiedValue: 0, // computed below
    ac: parseInt(f['AC'] ?? '14', 10),
    fortitude: parseInt(f['Fortitude'] ?? '12', 10),
    reflex: parseInt(f['Reflex'] ?? '12', 10),
    will: parseInt(f['Will'] ?? '12', 10),
    speed: parseInt(f['Speed'] ?? '6', 10),
    speedModifiers: splitSpeedModifiers(f['SpeedModifiers']),
    initiative: parseInt(f['Initiative'] ?? '0', 10),
    actionPoints: groupRole === 'elite' ? 1 : groupRole === 'solo' ? 2 : 0,
    savingThrows: groupRole === 'elite' ? 2 : groupRole === 'solo' ? 5 : 0,
    resistances: [],
    immunities: [],
    vulnerabilities: [],
    perception: parseInt(f['Perception'] ?? '10', 10),
    senses: f['Senses']?.split(',').map(s => s.trim()).filter(Boolean) ?? [],
    languages: f['Languages']?.split(',').map(s => s.trim()).filter(Boolean) ?? [],
    skills: {},
    powers: [], // Monster powers would come from detailed monster builder data
    traits: [],
    equipment: [],
    alignment: f['Alignment'] ?? 'Unaligned',
    description: entry.description ?? f['Description'] ?? '',
    flavor: entry.flavor ?? f['Flavor'] ?? '',
    xp: calculateXP(level, groupRole),
    tags: [],
    sourcePackId: packId,
    createdBy: '',
    createdAt: 0,
    updatedAt: 0,
  };
}

export function useMonsterLibrary(sharedPackIds: Ref<string[]>) {
  const monsters = ref<Monster[]>([]);
  const loading = ref(false);
  const loaded = ref(false);

  /**
   * Load all monster entries from the campaign's shared homebrew packs.
   */
  async function loadMonsters(): Promise<void> {
    if (sharedPackIds.value.length === 0) {
      monsters.value = [];
      loaded.value = true;
      return;
    }

    loading.value = true;
    try {
      const allMonsters: Monster[] = [];

      for (const packId of sharedPackIds.value) {
        try {
          const entries = await listHomebrewEntries(packId);
          for (const entry of entries) {
            // Companion Characters (DMG2) ride the same statblock pipeline
            // — they must be placeable in encounters alongside monsters.
            if (entry.category === 'monster' || entry.category === 'companion') {
              const monster = homebrewToMonster(entry, packId);
              if (monster) {
                monster.bloodiedValue = Math.floor(monster.hp / 2);
                allMonsters.push(monster);
              }
            }
          }
        } catch (e) {
          // Skip packs that fail to load (permissions, etc.)
          console.error(`Monster library: failed to load pack ${packId}:`, e);
        }
      }

      monsters.value = allMonsters;
      loaded.value = true;
    } finally {
      loading.value = false;
    }
  }

  function getMonsterById(id: string): Monster | null {
    return monsters.value.find(m => m.id === id) ?? null;
  }

  function searchMonsters(query: string): Monster[] {
    const q = query.toLowerCase().trim();
    if (!q) return monsters.value;
    return monsters.value.filter(m => m.name.toLowerCase().includes(q));
  }

  return {
    monsters,
    loading,
    loaded,
    loadMonsters,
    getMonsterById,
    searchMonsters,
  };
}
