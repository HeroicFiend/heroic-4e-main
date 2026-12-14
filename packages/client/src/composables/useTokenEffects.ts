/**
 * useTokenEffects — apply 4e effects (damage, healing, temp HP, conditions,
 * ongoing damage) to any VTT token, PC or monster, one or many.
 *
 * Routing rule: a PC-linked token (token.characterId set) keeps its vitals
 * on the character's live doc — writes go there with PartyPanel's exact
 * semantics (temp HP absorbs first, heal-from-0, bloodied/dying auto-flags)
 * so the player's HUD and sheet update live. Monster/NPC tokens carry
 * their state on the token doc itself (activeConditions / ongoingDamage,
 * synced by useTokenSync).
 */
import { doc, getDoc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { getDb, useFirebaseAuth } from '../firebase.js';
import type { MapToken, StatusEffect } from '../engine/types.js';
import type { ConditionDuration } from '../data/conditions4e.js';
import { conditionName, durationWords, isCustomConditionId, pcLiveForm, stampDuration, type TableTurn } from '../utils/conditionTiming.js';
import { resolveDamageIntake, matchingResistances, matchingVulnerabilities, damageTypes, type IntakeStep } from '@heroic4e/shared/rules/damageIntake.js';

/** Optional per-application intake modifiers (the itemized damage form —
 *  a user's pipeline: modifiers → halvings → temp HP, in book order). */
export interface DamageIntakeOpts {
  /** Halving effects in play, in order (Scattered Form, Insubstantial…). */
  halvings?: string[];
  /** Ad-hoc reductions the table rules in ("cover from the wall 2"). */
  extraResistances?: Array<{ label: string; value: number }>;
}

export interface TokenEffectsDeps {
  /** Push a partial token update to Firestore (useTokenSync.pushTokenUpdate). */
  pushTokenUpdate: (tokenId: string, patch: Partial<MapToken>) => void;
  /** Session-log line ("Grushnak takes 12 fire damage."). 0.8.371: `publicText` — the players' line when it differs (a
   *  creature's zone whose powers the DM has not shown: utils/zoneLabel `zoneOwnerView`). */
  log?: (message: string, opts?: { publicText?: string }) => void;
  /** Campaign house rules (resistAllStacks — DM Screen toggle). */
  getHouseRules?: () => { resistAllStacks?: boolean };
  /** PC resistances from the character's cachedStats (builder-computed).
   *  null/absent = unknown → typed damage applies raw. */
  getPcResistances?: (charId: string) =>
    Array<{ type: string; value: number; kind: 'resist' | 'vulnerable' }> | null;
  /** Baseline vitals from cachedStats — used to SEED a missing live doc so
   *  DM effects on a freshly linked character don't silently vanish. */
  getPcBaseline?: (charId: string) =>
    { maxHp?: number; surgesPerDay?: number; surgeValue?: number } | null;
  /** 0.8.363: whose turn it is now and the round (null outside a fight) — a duration laid now is stamped with it. */
  getTurn?: () => TableTurn | null;
  /** 0.8.363: a token's name by id, for the log's duration words. */
  tokenName?: (tokenId: string) => string | null | undefined;
  /** 0.8.371: what the players are told in place of a custom effect's name when it is kept from them (a creature's zone on
   *  the map whose powers the DM has not shown: "An area"), else null — for the "is no longer" line, whose caller (the
   *  end-of-turn pass) does not know where the effect came from. Read from the map, never stored on the entry. */
  publicLabelOf?: (label: string) => string | null;
}

type TokenCondition = NonNullable<MapToken['activeConditions']>[number];

/** 0.8.363 (T2 item 6): the resistances and vulnerabilities the token's timed effects carry ("gains resist 5 to all
 *  damage until the end of your next turn" — Word of Healing Assault; "has vulnerable 2 to all damage" — Word of
 *  Diminishment), in the shape the damage pipeline reads (type '' = all damage). */
export function conditionResistances(token: Pick<MapToken, 'activeConditions'>): Array<{ type: string; value: number; kind: 'resist' | 'vulnerable'; source: string }> {
  const out: Array<{ type: string; value: number; kind: 'resist' | 'vulnerable'; source: string }> = [];
  for (const c of token.activeConditions ?? []) {
    for (const [type, v] of Object.entries(c.resist ?? {})) {
      if (typeof v !== 'number' || !Number.isFinite(v) || v === 0) continue;
      out.push({ type: type === 'all' ? '' : type, value: Math.abs(v), kind: v > 0 ? 'resist' : 'vulnerable', source: c.label ?? c.source });
    }
  }
  return out;
}

function liveDocRef(charId: string) {
  return doc(getDb(), 'characters', charId, 'live', 'current');
}

export function useTokenEffects(deps: TokenEffectsDeps) {
  const auth = useFirebaseAuth();

  async function pcRead(charId: string): Promise<Record<string, unknown> | null> {
    try {
      const s = await getDoc(liveDocRef(charId));
      return s.exists() ? (s.data() as Record<string, unknown>) : null;
    } catch { return null; }
  }

  /** pcRead, but a MISSING live doc gets seeded instead of bailing. The
   *  owner's client normally bootstraps the doc — but until they do, every
   *  DM effect on their token silently vanished (builder→VTT net catch,
   *  2026-08-04: damage a freshly linked character → nothing happens).
   *  Baseline comes from the token + cachedStats via deps; the owner's
   *  listener adopts the seeded doc like any remote change. */
  async function pcReadOrSeed(token: MapToken): Promise<Record<string, unknown> | null> {
    const charId = token.characterId!;
    const v = await pcRead(charId);
    if (v) return v;
    const base = deps.getPcBaseline?.(charId) ?? null;
    const maxHp = base?.maxHp ?? token.maxHp ?? 0;
    const seeded: Record<string, unknown> = {
      currentHp: token.currentHp ?? maxHp,
      maxHp,
      tempHp: 0,
      surgesUsed: 0,
      maxSurges: base?.surgesPerDay ?? 0,
      surgeValue: base?.surgeValue ?? Math.floor(maxHp / 4),
      actionPoints: 1,
      milestones: 0,
      conditions: [],
      ongoingDamage: [],
      powersUsed: {},
      itemsUsed: {},
      deathSaves: { successes: 0, failures: 0 },
      notes: '',
      updatedAt: serverTimestamp(),
      updatedBy: auth.currentUser.value?.uid ?? '',
    };
    try {
      await setDoc(liveDocRef(charId), seeded);
      return seeded;
    } catch (e) {
      console.error(`Token effects: could not seed live doc for ${charId}:`, e);
      return null;
    }
  }

  async function pcWrite(charId: string, patch: Record<string, unknown>): Promise<void> {
    await updateDoc(liveDocRef(charId), {
      ...patch,
      updatedAt: serverTimestamp(),
      // Stamp OUR uid so the owning player's echo-suppression doesn't
      // discard the change (the PartyPanel bug, fixed same day).
      updatedBy: auth.currentUser.value?.uid ?? 'dm',
    }).catch(err => console.warn('Token effect live-doc write failed:', err));
  }

  const typeText = (t: string): string => (t === 'untyped' || !t ? '' : `${t} `);

  /** Damage with 4e semantics through the shared intake pipeline (book
   *  order: vuln → resist [highest, or stacking house rule] → halvings
   *  → temp HP). Returns the itemized steps for the combat log, or null
   *  when nothing applied. PC: floor −999, auto bloodied/dying. Monster:
   *  floor 0, bloodied mirrored to statusEffects. */
  async function applyDamage(
    token: MapToken, amount: number, damageType = 'untyped', opts?: DamageIntakeOpts,
  ): Promise<IntakeStep[] | null> {
    if (amount <= 0) return null;
    const houseRules = deps.getHouseRules?.() ?? {};
    const halvings = (opts?.halvings ?? []).map(label => ({ label }));
    const extra = (opts?.extraResistances ?? []).filter(r => r.value > 0);

    if (token.characterId) {
      const v = await pcReadOrSeed(token);
      if (!v) return null;
      // PC resist/vuln: builder cachedStats + session tempResistances
      // (potions, auras) + ad-hoc lines from the intake form.
      const all = [
        ...(deps.getPcResistances?.(token.characterId) ?? []),
        ...((v.tempResistances as Array<{ type: string; value: number; kind: string }>) ?? []),
        // 0.8.363 (T2 item 6): a timed effect's resistance or vulnerability, carried by the token.
        ...conditionResistances(token),
      ];
      const intake = resolveDamageIntake(amount, {
        resistances: [
          ...matchingResistances(all.filter(x => x.kind === 'resist').map(x => ({ type: x.type, value: x.value, label: `Resist ${x.type || 'all'} ${x.value}` })), damageType, !!houseRules.resistAllStacks),
          ...extra,
        ],
        vulnerabilities: matchingVulnerabilities(all.filter(x => x.kind === 'vulnerable').map(x => ({ type: x.type, value: x.value, label: `Vulnerable ${x.value} ${x.type || ''}`.trim() })), damageType),
        halvings,
        tempHp: (v.tempHp as number) ?? 0,
        houseRules,
      });
      const maxHp = (v.maxHp as number) ?? 1;
      const newHp = Math.max(-999, ((v.currentHp as number) ?? 0) - intake.final);
      const conditions = [...((v.conditions as string[]) ?? [])];
      if (newHp <= Math.floor(maxHp / 2) && !conditions.includes('bloodied')) conditions.push('bloodied');
      if (newHp <= 0 && !conditions.includes('dying')) conditions.push('dying');
      await pcWrite(token.characterId, {
        currentHp: newHp,
        tempHp: Math.max(0, ((v.tempHp as number) ?? 0) - intake.tempHpConsumed),
        conditions,
      });
      const note = intake.steps.length > 0 ? ` (${intake.steps.map(s => s.label).join(', ')})` : '';
      deps.log?.(`${token.name} takes ${intake.final} ${typeText(damageType)}damage${note}.`);
      return intake.steps;
    }

    // Monster/NPC token: stat-block immunities/resist/vuln + form inputs.
    let statRes: Array<{ type: string; value: number }> = [];
    let statVuln: Array<{ type: string; value: number }> = [];
    let immune = false;
    if (token.monsterData && damageType && damageType !== 'untyped') {
      try {
        const m = JSON.parse(token.monsterData) as {
          resistances?: Array<{ type: string; value: number }>;
          immunities?: string[];
          vulnerabilities?: Array<{ type: string; value: number }>;
        };
        const types=damageTypes(damageType), immunities=(m.immunities??[]).map(x=>x.toLowerCase());
        immune=immunities.includes('all')||(types.length>0&&types.every(t=>immunities.includes(t)));
        statRes = m.resistances ?? [];
        statVuln = m.vulnerabilities ?? [];
      } catch { /* malformed stat block — apply raw */ }
    }
    if (immune) {
      deps.log?.(`${token.name} is immune to ${damageType} — no damage.`);
      return [{ label: `Immune to ${damageType}`, kind: 'resist', delta: -amount, after: 0 }];
    }
    // 0.8.347: a monster's temporary hit points (a power gave them) soak first, like a character's.
    const monsterTemp = token.tempHp ?? 0;
    // 0.8.363 (T2 item 6): a timed effect's resistance or vulnerability ("the target has vulnerable 2 to all damage").
    const fx = conditionResistances(token);
    const intake = resolveDamageIntake(amount, {
      resistances: [
        ...matchingResistances([
          ...statRes.map(x => ({ type: x.type, value: x.value, label: `Resist ${x.value} ${x.type}` })),
          ...fx.filter(x => x.kind === 'resist').map(x => ({ type: x.type, value: x.value, label: `Resist ${x.value} ${x.type || 'all'} (${x.source})` })),
        ], damageType, !!houseRules.resistAllStacks),
        ...extra,
      ],
      vulnerabilities: matchingVulnerabilities([
        ...statVuln.map(x => ({ type: x.type, value: x.value, label: `Vulnerable ${x.value} ${x.type}` })),
        ...fx.filter(x => x.kind === 'vulnerable').map(x => ({ type: x.type, value: x.value, label: `Vulnerable ${x.value} ${x.type || 'all'} (${x.source})` })),
      ], damageType),
      halvings,
      tempHp: monsterTemp,
      houseRules,
    });
    const newHp = Math.max(0, (token.currentHp ?? 0) - intake.final);
    token.currentHp = newHp;
    const bloodied = token.maxHp ? newHp <= Math.floor(token.maxHp / 2) : false;
    if (bloodied && !token.statusEffects.includes('bloodied')) token.statusEffects.push('bloodied');
    const patch: Partial<MapToken> = { currentHp: newHp, statusEffects: token.statusEffects };
    if (monsterTemp > 0) {
      token.tempHp = Math.max(0, monsterTemp - intake.tempHpConsumed);
      patch.tempHp = token.tempHp;
    }
    deps.pushTokenUpdate(token.id, patch);
    const note = intake.steps.length > 0 ? ` (${intake.steps.map(s => s.label).join(', ')})` : '';
    deps.log?.(`${token.name} takes ${intake.final} ${typeText(damageType)}damage${note}.`);
    return intake.steps;
  }

  /** 0.8.347 (wFuGRZ1YbbocHOM0tLNW): temporary hit points a power gives. They never stack — the higher
   *  stands (PHB 293) — so a grant below what the token already holds leaves it alone and says so in the log.
   *  Returns the temporary hit points the token holds afterwards, or null when nothing could be read. */
  async function grantTempHp(token: MapToken, amount: number, source?: string): Promise<number | null> {
    if (amount <= 0) return null;
    const tag = source ? ` (${source})` : '';
    const say = (cur: number) => deps.log?.(amount > cur
      ? `${token.name} gains ${amount} temporary hit points${tag}.`
      : `${token.name} keeps ${cur} temporary hit points — ${source ?? 'the power'}'s ${amount} would not stack.`);
    if (token.characterId) {
      const v = await pcReadOrSeed(token);
      if (!v) return null;
      const cur = (v.tempHp as number) ?? 0;
      if (amount > cur) await pcWrite(token.characterId, { tempHp: amount });
      say(cur);
      return Math.max(cur, amount);
    }
    const cur = token.tempHp ?? 0;
    if (amount > cur) {
      token.tempHp = amount;
      deps.pushTokenUpdate(token.id, { tempHp: amount });
    }
    say(cur);
    return Math.max(cur, amount);
  }

  /** 0.8.366 (5V131eLp): the DM SETS a creature's temporary hit points to a number (0 clears them) — a hero's
   *  on its live doc, any other token's on the token. `grantTempHp` keeps the larger number, as the rule does. */
  async function setTempHp(token: MapToken, amount: number): Promise<number | null> {
    const n = Math.max(0, Math.floor(Number(amount) || 0));
    if (token.characterId) {
      const v = await pcReadOrSeed(token);
      if (!v) return null;
      await pcWrite(token.characterId, { tempHp: n });
    } else {
      token.tempHp = n;
      deps.pushTokenUpdate(token.id, { tempHp: n });
    }
    deps.log?.(n > 0 ? `${token.name} has ${n} temporary hit points (set by the DM).` : `${token.name}'s temporary hit points are cleared (by the DM).`);
    return n;
  }

  async function applyHeal(token: MapToken, amount: number): Promise<void> {
    if (amount <= 0) return;
    if (token.characterId) {
      const v = await pcReadOrSeed(token);
      if (!v) return;
      const maxHp = (v.maxHp as number) ?? 1;
      const from = Math.max(0, (v.currentHp as number) ?? 0);
      const newHp = Math.min(maxHp, from + amount);
      const conditions = ((v.conditions as string[]) ?? []).filter(c =>
        c !== 'dying' && (c !== 'bloodied' || newHp <= Math.floor(maxHp / 2)));
      await pcWrite(token.characterId, { currentHp: newHp, conditions });
    } else {
      const maxHp = token.maxHp ?? Number.MAX_SAFE_INTEGER;
      const newHp = Math.min(maxHp, Math.max(0, token.currentHp ?? 0) + amount);
      token.currentHp = newHp;
      if (token.maxHp && newHp > Math.floor(token.maxHp / 2)) {
        token.statusEffects = token.statusEffects.filter(s => s !== 'bloodied');
      }
      deps.pushTokenUpdate(token.id, { currentHp: newHp, statusEffects: token.statusEffects });
    }
    deps.log?.(`${token.name} regains ${amount} HP.`);
  }

  /** 0.8.351 (V-CTABLE): a character token spends one healing surge — its surge value plus `extra` — through its
   *  live doc (seeded when missing, like every DM effect here). Returns the hit points regained, 0 with no surge
   *  left, null when the token is not a character's or the doc cannot be read. */
  async function spendSurge(token: MapToken, extra = 0): Promise<number | null> {
    if (!token.characterId) return null;
    const v = await pcReadOrSeed(token);
    if (!v) return null;
    const maxSurges = (v.maxSurges as number) ?? 0;
    const used = (v.surgesUsed as number) ?? 0;
    if (maxSurges > 0 && used >= maxSurges) return 0;
    const maxHp = (v.maxHp as number) ?? 1;
    const value = (v.surgeValue as number) ?? Math.floor(maxHp / 4);
    const from = Math.max(0, (v.currentHp as number) ?? 0);
    const newHp = Math.min(maxHp, from + value + Math.max(0, extra));
    const conditions = ((v.conditions as string[]) ?? []).filter(c =>
      c !== 'dying' && (c !== 'bloodied' || newHp <= Math.floor(maxHp / 2)));
    await pcWrite(token.characterId, { currentHp: newHp, surgesUsed: used + 1, conditions });
    deps.log?.(`${token.name} spends a healing surge and regains ${newHp - from} HP.`);
    return newHp - from;
  }

  /** 0.8.351 (V-CTABLE): a surge marked spent (−1) or given back (+1) on a character token's live doc (seeded). */
  async function adjustSurges(token: MapToken, delta: number): Promise<boolean> {
    if (!token.characterId) return false;
    const v = await pcReadOrSeed(token);
    if (!v) return false;
    const max = Math.max(0, (v.maxSurges as number) ?? 0);
    const used = Math.max(0, Math.min(max, (v.surgesUsed as number) ?? 0));
    const next = Math.max(0, Math.min(max, used - delta));
    if (next === used) return false;
    await pcWrite(token.characterId, { surgesUsed: next });
    return true;
  }

  async function addCondition(
    token: MapToken,
    conditionId: string,
    duration: ConditionDuration,
    source: string,
    /** 0.8.354: defense adjustments that ride the condition on the token (getTokenDefense reads them) — Astral
     *  Seal's "–2 penalty to all defenses".
     *  Update 2 (W1-PENALTY): on a character's token too. A character's other conditions live on its sheet's live
     *  doc, which holds ids only — the numbers were dropped there, so a hit that lowered a character's AC left a chip
     *  that changed nothing. A condition that carries numbers is carried by the TOKEN, as a monster's is (and as a
     *  hero's own "+2 AC until the end of your next turn" already was): the next attack reads it, the table's
     *  end-of-turn pass ends it or asks for its save, and `removeCondition` takes it off. */
    bonuses?: Record<string, number>,
    /** 0.8.363 (6xzbnASO): a custom effect's own name and note (its id starts with 'custom:').
     *  0.8.371: `publicLabel` — what the players are told in place of `label` (and of a source that is that name) in the
     *  log line: "An area" for a creature's zone whose powers the DM has not shown. Never stored: the entry keeps its name. */
    custom?: { label?: string; note?: string; publicLabel?: string },
    /** 0.8.363 (T2 item 6): resistances / vulnerabilities the effect carries ({ all: 5 }, { fire: -5 }) — applyDamage
     *  reads them while it lasts; such an effect is carried by the token, like one with numbers. */
    resist?: Record<string, number>,
    /** 0.8.365 (lane R): what else the effect carries for the table to act on — `aftereffect` (the card's Aftereffect line,
     *  laid when the creature saves), `nextAttack` (spent by the next attack against it), `regeneration`. Such an effect is
     *  carried by the token. */
    extra?: Record<string, unknown>,
  ): Promise<void> {
    // 0.8.363 (JzXmCCTn): "until the end of X's next turn" laid during X's own turn lives through this turn's
    // end — the round is stamped so the end-of-turn pass waits for X's NEXT turn (utils/conditionTiming).
    const stamped = stampDuration(duration, token.id, deps.getTurn?.() ?? null) as ConditionDuration;
    const isCustom = isCustomConditionId(conditionId);
    // A character's live doc says no set end, save ends (its `saveEnds` list), the encounter, and the start / end of
    // its OWN next turn. A duration tied to another creature's turn, a custom effect, or one with numbers is carried by
    // the token instead, where the table's turn pass ends it.
    const hasResist = !!resist && Object.keys(resist).length > 0;
    const hasExtra = !!extra && Object.keys(extra).length > 0;
    const liveForm = token.characterId && !bonuses && !hasResist && !isCustom && !hasExtra ? pcLiveForm(stamped, token.id) : null;
    if (token.characterId && liveForm) {
      const v = await pcReadOrSeed(token);
      if (!v) return;
      const conditions = [...new Set([...((v.conditions as string[]) ?? []), conditionId])];
      // Persist the duration where the sheet reads it (CharacterLiveState: `conditionDurations` for the turn and
      // encounter tags, `saveEnds` for save ends, neither = removed by hand). Before 0.8.363 a save-ends condition was
      // written with neither — the sheet read it as "until removed" while the table read it as "save ends".
      const durations = { ...((v.conditionDurations as Record<string, string>) ?? {}) };
      if (liveForm.tag) durations[conditionId] = liveForm.tag;
      else delete durations[conditionId];
      const saveEnds = ((v.saveEnds as string[]) ?? []).filter(c => c !== conditionId);
      if (liveForm.saveEnds) saveEnds.push(conditionId);
      await pcWrite(token.characterId, { conditions, conditionDurations: durations, saveEnds });
      // The same condition carried by the token before (a different clock) gives way to this one.
      const statusHas = token.statusEffects.includes(conditionId as StatusEffect);
      const tokenHad = (token.activeConditions ?? []).some(c => c.conditionId === conditionId);
      if (tokenHad) token.activeConditions = (token.activeConditions ?? []).filter(c => c.conditionId !== conditionId);
      // Mirror onto the token doc too — the battlefield condition icons read
      // token state, so DM-applied conditions on PCs were invisible on the
      // map (multiplayer smoke, 2026-08-03). The live doc stays the vitals
      // authority; this is display-only.
      if (!statusHas) token.statusEffects = [...token.statusEffects, conditionId as StatusEffect];
      if (!statusHas || tokenHad) {
        deps.pushTokenUpdate(token.id, {
          statusEffects: token.statusEffects,
          ...(tokenHad ? { activeConditions: token.activeConditions } : {}),
        });
      }
    } else {
      const entry: TokenCondition = {
        conditionId, duration: stamped, source,
        ...(bonuses ? { bonuses } : {}),
        ...(hasResist ? { resist } : {}),
        ...(isCustom && custom?.label ? { label: custom.label } : {}),
        ...(isCustom && custom?.note ? { note: custom.note } : {}),
        ...(hasExtra ? extra : {}),
      };
      const list = (token.activeConditions ?? []).filter(c => c.conditionId !== conditionId);
      token.activeConditions = [...list, entry];
      // The flat legacy list holds printed ids only — a custom effect is not a StatusEffect.
      if (!isCustom && !token.statusEffects.includes(conditionId as StatusEffect)) {
        token.statusEffects = [...token.statusEffects, conditionId as StatusEffect];
      }
      deps.pushTokenUpdate(token.id, {
        activeConditions: token.activeConditions,
        statusEffects: token.statusEffects,
      });
    }
    const words = durationWords(stamped, { nameOf: deps.tokenName, afflictedId: token.id, afflictedName: token.name }, conditionId);
    const name = conditionName(conditionId, custom?.label);
    // 0.8.369 review (F6b): a named effect a creature gains ("Kael gains Form of X (until the end of the encounter)"), not
    // "Kael is Form of X … — Kael."; the source is named when it is someone else.
    const say = (n: string, from: string): string => (isCustom
      ? `${token.name} gains ${n}${words ? ` (${words})` : ''}${from && from !== token.name ? ` from ${from}` : ''}.`
      : `${token.name} is ${n}${words ? ` (${words})` : ''} — ${from}.`);
    const line = say(name, source);
    // 0.8.371: the players' line names a kept name as they are told it (the DM's keeps it).
    const kept = custom?.label?.trim();
    const pub = custom?.publicLabel?.trim();
    const shown = pub && kept && pub !== kept ? say(isCustom ? pub : name, source === custom?.label ? pub : source) : line;
    if (shown !== line) deps.log?.(line, { publicText: shown });
    else deps.log?.(line);
  }

  async function removeCondition(token: MapToken, conditionId: string): Promise<void> {
    // 0.8.363: the log says the condition's name (a custom effect's own), not its id.
    const name = conditionName(conditionId, (token.activeConditions ?? []).find(c => c.conditionId === conditionId)?.label);
    // 0.8.371: a name kept from the players (a creature's zone: publicLabelOf) is told to them as they are told it.
    const shown = isCustomConditionId(conditionId) ? deps.publicLabelOf?.(name) ?? null : null;
    const gone = (): void => {
      const line = `${token.name} is no longer ${name}.`;
      if (shown && shown !== name) deps.log?.(line, { publicText: `${token.name} is no longer ${shown}.` });
      else deps.log?.(line);
    };
    if (token.characterId) {
      // Update 2 (W1-PENALTY): a condition the character's TOKEN carries (one with numbers: a defense penalty, a
      // power's "+2 AC until the end of your next turn") comes off the token. Before, only the sheet's list was
      // touched, so the end-of-turn pass "removed" such an entry and it stayed — a hero's self-buff never ended.
      if ((token.activeConditions ?? []).some(c => c.conditionId === conditionId)) {
        token.activeConditions = (token.activeConditions ?? []).filter(c => c.conditionId !== conditionId);
        token.statusEffects = token.statusEffects.filter(s => s !== conditionId);
        deps.pushTokenUpdate(token.id, { activeConditions: token.activeConditions, statusEffects: token.statusEffects });
      }
      const v = await pcReadOrSeed(token);
      if (!v) return;
      // Nothing of that name on the sheet: the token's entry was all there was (no write, no second log line here).
      if (!((v.conditions as string[]) ?? []).includes(conditionId) && !token.statusEffects.includes(conditionId as StatusEffect)) {
        gone();
        return;
      }
      const conditions = ((v.conditions as string[]) ?? []).filter(c => c !== conditionId);
      const durations = { ...((v.conditionDurations as Record<string, string>) ?? {}) };
      delete durations[conditionId];
      const saveEnds = ((v.saveEnds as string[]) ?? []).filter(c => c !== conditionId);
      await pcWrite(token.characterId, { conditions, conditionDurations: durations, saveEnds });
      // Un-mirror from the token doc (see addCondition).
      if (token.statusEffects.includes(conditionId as StatusEffect)) {
        token.statusEffects = token.statusEffects.filter(s => s !== conditionId);
        deps.pushTokenUpdate(token.id, { statusEffects: token.statusEffects });
      }
    } else {
      token.activeConditions = (token.activeConditions ?? []).filter(c => c.conditionId !== conditionId);
      token.statusEffects = token.statusEffects.filter(s => s !== conditionId);
      deps.pushTokenUpdate(token.id, {
        activeConditions: token.activeConditions,
        statusEffects: token.statusEffects,
      });
    }
    gone();
  }

  async function addOngoing(token: MapToken, amount: number, damageType = 'untyped'): Promise<void> {
    if (amount <= 0) return;
    if (token.characterId) {
      const v = await pcReadOrSeed(token);
      if (!v) return;
      const entry = { amount, type: damageType };
      await pcWrite(token.characterId, {
        ongoingDamage: [...((v.ongoingDamage as unknown[]) ?? []), entry],
      });
    } else {
      token.ongoingDamage = [...(token.ongoingDamage ?? []), { amount, type: damageType }];
      deps.pushTokenUpdate(token.id, { ongoingDamage: token.ongoingDamage });
    }
    deps.log?.(`${token.name} takes ongoing ${amount} ${typeText(damageType)}damage (save ends).`);
  }

  async function clearEffects(token: MapToken): Promise<void> {
    if (token.characterId) {
      await pcWrite(token.characterId, { conditions: [], conditionDurations: {}, saveEnds: [], ongoingDamage: [] });
      // Un-mirror the token-side display state too — addCondition mirrors
      // icons onto the token, so clearing only the live doc left the map
      // chips (and any token-applied conditions) standing. That's a user's
      // "Clear Effects sometimes doesn't work": it half-worked on PCs.
      token.activeConditions = [];
      token.ongoingDamage = [];
      token.statusEffects = [];
      deps.pushTokenUpdate(token.id, { activeConditions: [], ongoingDamage: [], statusEffects: [] });
    } else {
      token.activeConditions = [];
      token.ongoingDamage = [];
      token.statusEffects = [];
      deps.pushTokenUpdate(token.id, { activeConditions: [], ongoingDamage: [], statusEffects: [] });
    }
    deps.log?.(`${token.name}'s effects cleared.`);
  }

  /** 0.8.351 (V-PERM-B): make sure a character token has a live doc (seeded from the token, as every effect here does)
   *  — a table-DM prompt whose claim waits on the live doc retries after this. False when it cannot be read or seeded. */
  async function ensureLive(token: MapToken): Promise<boolean> {
    if (!token.characterId) return false;
    return (await pcReadOrSeed(token)) != null;
  }

  return { applyDamage, applyHeal, grantTempHp, setTempHp, spendSurge, adjustSurges, addCondition, removeCondition, addOngoing, clearEffects, ensureLive };
}
