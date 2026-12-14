<script setup lang="ts">
/**
 * AbilityChip — renders ability score bonuses as colored chips
 * with proper fixed/choice structure.
 *
 * Handles formats like:
 *   "+2 Constitution, +2 Strength or +2 Wisdom"  → [CON] + [STR] or [WIS]
 *   "+2 Charisma, +2 Dexterity or +2 Intelligence" → [CHA] + [DEX] or [INT]
 *   "+2 to one ability score of your choice" → "choice"
 *   "+2 Wisdom; +2 Strength or Dexterity" → [WIS] + [STR] or [DEX]
 */

defineProps<{
  /** Comma/semicolon separated ability string */
  abilities: string;
}>();

const ABILITY_MAP: Record<string, string> = {
  strength: 'Str', str: 'Str',
  constitution: 'Con', con: 'Con',
  dexterity: 'Dex', dex: 'Dex',
  intelligence: 'Int', int: 'Int',
  wisdom: 'Wis', wis: 'Wis',
  charisma: 'Cha', cha: 'Cha',
};

const ABILITY_COLORS: Record<string, string> = {
  Str: 'var(--ability-str)',
  Con: 'var(--ability-con)',
  Dex: 'var(--ability-dex)',
  Int: 'var(--ability-int)',
  Wis: 'var(--ability-wis)',
  Cha: 'var(--ability-cha)',
};

interface AbilityGroup {
  type: 'fixed' | 'choice' | 'text';
  abilities: string[]; // abbreviated names
  raw?: string; // fallback text
}

function normalize(raw: string): string | null {
  const cleaned = raw.trim().replace(/^[+-]?\d+\s+/, '').toLowerCase();
  return ABILITY_MAP[cleaned] || null;
}

function parseGroups(text: string): AbilityGroup[] {
  const groups: AbilityGroup[] = [];

  // Split by semicolon first (separates fixed groups)
  const sections = text.split(';').map(s => s.trim()).filter(Boolean);

  for (const section of sections) {
    // Check for "or" — indicates a choice
    if (/\s+or\s+/i.test(section)) {
      // Split by comma first to separate fixed from choice parts
      // e.g., "+2 Constitution, +2 Strength or +2 Wisdom"
      // The part before "or" might have commas for fixed abilities
      const parts = section.split(/,(?![^(]*\))/);

      // Find which part contains "or"
      const orPartIndex = parts.findIndex(p => /\s+or\s+/i.test(p));

      // Everything before the "or" part is fixed
      for (let i = 0; i < orPartIndex; i++) {
        const ab = normalize(parts[i]);
        if (ab) groups.push({ type: 'fixed', abilities: [ab] });
      }

      // The "or" part is a choice
      if (orPartIndex >= 0) {
        const orPart = parts[orPartIndex];
        const choiceAbilities = orPart
          .split(/\s+or\s+/i)
          .map(s => normalize(s))
          .filter((s): s is string => s !== null);
        if (choiceAbilities.length > 0) {
          groups.push({ type: 'choice', abilities: choiceAbilities });
        }
      }

      // Anything after the "or" part
      for (let i = orPartIndex + 1; i < parts.length; i++) {
        const ab = normalize(parts[i]);
        if (ab) groups.push({ type: 'fixed', abilities: [ab] });
      }
    } else {
      // No "or" — all fixed abilities
      const parts = section.split(',').map(s => s.trim());
      for (const part of parts) {
        // Check for "choice" text
        if (part.toLowerCase().includes('choice') || part.toLowerCase().includes('one ability')) {
          groups.push({ type: 'text', abilities: [], raw: 'Any' });
          continue;
        }
        const ab = normalize(part);
        if (ab) groups.push({ type: 'fixed', abilities: [ab] });
      }
    }
  }

  // If we couldn't parse anything structured, try flat comma split
  if (groups.length === 0) {
    const allParts = text.split(/[,;]/).flatMap(p => p.split(/\s+or\s+/i));
    for (const part of allParts) {
      const ab = normalize(part);
      if (ab) groups.push({ type: 'fixed', abilities: [ab] });
    }
  }

  return groups;
}

function getColor(abbrev: string): string {
  return ABILITY_COLORS[abbrev] || 'var(--text-muted)';
}
</script>

<template>
  <span class="ability-chips">
    <template v-for="(group, idx) in parseGroups(abilities)" :key="idx">
      <!-- Separator between groups -->
      <span v-if="idx > 0 && group.type !== 'choice'" class="chip-sep">+</span>
      <span v-if="group.type === 'choice' && idx > 0" class="chip-sep">+</span>

      <!-- Fixed ability -->
      <template v-if="group.type === 'fixed'">
        <span
          v-for="ab in group.abilities"
          :key="ab"
          class="ability-chip"
          :style="{ '--chip-color': getColor(ab) }"
        >{{ ab }}</span>
      </template>

      <!-- Choice between abilities -->
      <template v-if="group.type === 'choice'">
        <span class="choice-group">
          <template v-for="(ab, abIdx) in group.abilities" :key="ab">
            <span v-if="abIdx > 0" class="chip-or">or</span>
            <span
              class="ability-chip choice"
              :style="{ '--chip-color': getColor(ab) }"
            >{{ ab }}</span>
          </template>
        </span>
      </template>

      <!-- Text fallback -->
      <span v-if="group.type === 'text'" class="ability-chip any">{{ group.raw }}</span>
    </template>
  </span>
</template>

<style scoped>
.ability-chips {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

/* Tinted chips matching the compendium's .chip--str family — the old
   top-border-only coloring read as unfinished (the maintainer, 2026-07-23). */
.ability-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px 7px;
  font-size: var(--text-2xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.02em;
  /* Text mixed toward --chip-ink: pure hue over its own tint lacked
   * luminance contrast (green CON on green chip). Border carries the hue. */
  color: color-mix(in srgb, var(--chip-color) 60%, var(--chip-ink, #fff));
  background: color-mix(in srgb, var(--chip-color) 13%, transparent);
  border: 1px solid color-mix(in srgb, var(--chip-color) 35%, transparent);
  border-radius: var(--border-radius-sm);
  line-height: 1.5;
}

.ability-chip.choice {
  border-color: color-mix(in srgb, var(--chip-color) 50%, transparent);
  border-style: dashed;
  background: color-mix(in srgb, var(--chip-color) 6%, transparent);
}

.ability-chip.any {
  color: var(--accent-gold);
  background: rgba(196, 163, 90, 0.14);
  font-weight: 600;
}

.chip-sep {
  font-size: var(--text-2xs);
  color: var(--text-secondary);
  padding: 0 1px;
  font-weight: 500;
}

.chip-or {
  font-size: var(--text-2xs);
  color: var(--text-secondary);
  font-style: italic;
  padding: 0 2px;
}

.choice-group {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
</style>
