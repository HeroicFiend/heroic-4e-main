/**
 * 0.8.366 (Mz5dNTdx — "Initiate of the Old Faith … seemed to be forcing beast form powers whenever I would
 * have received an encounter power" on levelling a level-7 bard up).
 *
 * A pick is saved by its slot's position in its usage (`Encounter:2`, utils/slotKeys). A slot a FEAT adds sits after the
 * class's own slots of that usage (the interpreter lists the class's level selects first), so every class slot a level-up
 * adds goes in FRONT of it: Initiate of the Old Faith's druid beast-form pick (`Encounter:1` at level 2) was read as the
 * new level-3 class slot's pick, and the empty slot the player was asked to fill — `Encounter:2` — was the feat's, which
 * lists druid beast-form at-wills only. Each level-up did it again. The same holds for every feat whose pick is scoped to
 * a class list (Acolyte of Divine Secrets, Disciplined Talent, Primal Sharpshooter, Expanded Spellbook, Remembered
 * Wizardry, Student of Sword Magic — the interpreter's `classIdFilter` slots).
 *
 * Two pure repairs:
 *  - `rehomeMovedSlotPicks`: when the builder's slots change under a level or feat change, each pick follows ITS slot
 *    (the slot's identity — usage, source, level, scope — not its position);
 *  - `healScopedSlotPicks`: a build already saved shifted — a class-scoped feat slot empty while one pick of that class
 *    sits in an ordinary slot of the same usage, and no multiclass swap lets that class into that usage — puts the pick
 *    back in the feat's slot (the ordinary slot is then the empty one the player fills).
 * Tested in tests/unit/r366-r-slot-rehome.test.ts.
 */

export interface SlotLike {
  usage: string;
  slotLevel: number;
  source: string;
  name?: string;
  classIdFilter?: string;
  pickUsage?: string;
  multiclassPick?: true;
}

function identities(slots: readonly SlotLike[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const seen = new Map<string, number>();
  for (const s of slots) {
    const base = [s.usage, s.source, s.slotLevel, s.name ?? '', s.classIdFilter ?? '', s.pickUsage ?? '', s.multiclassPick ? 'mc' : ''].join('|');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    (out.get(s.usage) ?? out.set(s.usage, []).get(s.usage)!).push(`${base}#${n}`);
  }
  return out;
}

function splitKey(key: string): { usage: string; index: number } | null {
  const sep = key.lastIndexOf(':');
  if (sep < 0) return null;
  const index = Number(key.slice(sep + 1));
  return Number.isInteger(index) && index >= 0 ? { usage: key.slice(0, sep), index } : null;
}

/** Each pick follows its slot from `before` to `after`. A pick whose slot is gone, or that is not in a slot, stays where
 *  it is unless a moving pick needs its key — then it takes a key a moving pick left. Returns the input when nothing
 *  moves. */
export function rehomeMovedSlotPicks<T>(picks: Record<string, T>, before: readonly SlotLike[], after: readonly SlotLike[]): Record<string, T> {
  const was = identities(before);
  const now = identities(after);
  const moves = new Map<string, Map<string, string>>();
  for (const [usage, ids] of was) {
    const nowIds = now.get(usage) ?? [];
    const target = new Map<string, string>();
    for (const k of Object.keys(picks)) {
      const sk = splitKey(k);
      if (sk?.usage !== usage) continue;
      const id = sk.index < ids.length ? ids[sk.index] : null;
      const j = id ? nowIds.indexOf(id) : -1;
      if (j >= 0 && j !== sk.index) target.set(k, `${usage}:${j}`);
    }
    if (target.size) moves.set(usage, target);
  }
  if (!moves.size) return picks;
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(picks)) if (!moves.has(splitKey(k)?.usage ?? '')) out[k] = v;
  for (const [usage, target] of moves) {
    const keys = Object.keys(picks).filter(k => splitKey(k)?.usage === usage);
    const taken = new Set(target.values());
    const freed = [...target.keys()].filter(k => !taken.has(k));
    for (const [from, to] of target) out[to] = picks[from];
    let next = Math.max(...keys.map(x => splitKey(x)!.index + 1), (now.get(usage) ?? []).length);
    for (const k of keys) {
      if (target.has(k)) continue;
      if (!taken.has(k)) { out[k] = picks[k]; taken.add(k); continue; }
      // A pick that stayed (its slot is gone) where a moving pick lands: it takes a key a moving pick left.
      let to = freed.shift();
      while (to && taken.has(to)) to = freed.shift();
      if (!to) { while (taken.has(`${usage}:${next}`)) next++; to = `${usage}:${next++}`; }
      out[to] = picks[k]; taken.add(to);
    }
  }
  return out;
}

/**
 * A build saved shifted: for each class-scoped feat slot that is EMPTY, the ordinary slots of the same usage holding a
 * pick of that class. Exactly one, and no multiclass swap opens that usage (a Novice Power druid encounter power in a
 * class slot is legal): it moves to the feat's slot. `classNameOf` names a class id (the store's name map). Returns the
 * input when nothing moves.
 */
export function healScopedSlotPicks<T extends { className?: string | null }>(
  picks: Record<string, T>,
  slots: readonly SlotLike[],
  classNameOf: (classId: string) => string | null | undefined,
  swapUsages: ReadonlySet<string>,
): Record<string, T> {
  const byUsage = new Map<string, SlotLike[]>();
  for (const s of slots) (byUsage.get(s.usage) ?? byUsage.set(s.usage, []).get(s.usage)!).push(s);
  let out = picks;
  for (const [usage, list] of byUsage) {
    if (swapUsages.has(usage.toLowerCase())) continue;
    list.forEach((s, j) => {
      if (!s.classIdFilter || `${usage}:${j}` in out) return;
      const cls = (classNameOf(s.classIdFilter) ?? '').trim().toLowerCase();
      if (!cls) return;
      const held = list
        .map((o, i) => ({ o, i, p: out[`${usage}:${i}`] }))
        .filter(x => !x.o.classIdFilter && x.p && (x.p.className ?? '').trim().toLowerCase() === cls);
      if (held.length !== 1) return;
      const next: Record<string, T> = { ...out };
      delete next[`${usage}:${held[0].i}`];
      next[`${usage}:${j}`] = held[0].p as T;
      out = next;
    });
  }
  return out;
}
