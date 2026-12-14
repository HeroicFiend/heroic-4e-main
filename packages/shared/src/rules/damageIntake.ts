/**
 * Damage-intake pipeline (RC p.224 "Half Damage" + resistances) — the
 * book order a table tends to fumble (Discord 2026-08-14):
 *
 *   1. Modifiers first: vulnerabilities ADD, then resistance subtracts.
 *      Overlapping resistances against the same damage do NOT stack —
 *      the highest applicable value applies (RAW). The resistAllStacks
 *      house rule (campaign settings, default OFF) sums them instead.
 *   2. Halvings next, each rounded down, applied in sequence — a druid
 *      in Scattered Form who is also Insubstantial halves twice.
 *   3. Temporary hit points absorb what's left; the remainder hits HP.
 *
 * Pure and synchronous so the VTT intake form, the combat log, and the
 * tests share one authority.
 */

export interface IntakeModifiers {
  /** Applicable resistances (already matched to the damage type by the
   *  caller — "resist 5 fire" only arrives here for fire damage;
   *  "resist all" always applies). */
  resistances: Array<{ label: string; value: number }>;
  /** Applicable vulnerabilities (add BEFORE resistance/halving). */
  vulnerabilities: Array<{ label: string; value: number }>;
  /** Flat damage reductions, before any halving. */
  reductions?: Array<{label:string;value:number}>;
  /** Halving effects in play (Insubstantial, Scattered Form, a missed
   *  half-damage power…). Order preserved; each halves and rounds down. */
  halvings: Array<{ label: string }>;
  /** Temporary hit points available on the target. */
  tempHp: number;
  houseRules?: { resistAllStacks?: boolean };
}

export interface IntakeStep {
  label: string;
  kind: 'vuln' | 'resist' | 'reduction' | 'half' | 'tempHp';
  /** Signed change to the pending damage (vuln +N, resist −N, half −X);
   *  tempHp steps report the absorbed amount as a negative delta. */
  delta: number;
  /** Pending damage after this step. */
  after: number;
}

export interface IntakeResult {
  initial: number;
  steps: IntakeStep[];
  /** Damage that reaches actual hit points. */
  final: number;
  /** Temp HP consumed (callers subtract from the target's pool). */
  tempHpConsumed: number;
}

export function resolveDamageIntake(amount: number, mods: IntakeModifiers): IntakeResult {
  const steps: IntakeStep[] = [];
  let pending = Math.max(0, Math.floor(amount));

  // 1a. Vulnerabilities add (before resistance and halving — the book's
  // Albanon example: 16 + vulnerable 5 = 21, THEN halve for weakened).
  for (const v of mods.vulnerabilities) {
    if (v.value <= 0) continue;
    pending += v.value;
    steps.push({ label: v.label, kind: 'vuln', delta: v.value, after: pending });
  }

  // 1b. Resistance. RAW: overlapping resistances don't stack — highest
  // applies. House rule: sum them.
  const resists = mods.resistances.filter(r => r.value > 0);
  if (resists.length > 0) {
    if (mods.houseRules?.resistAllStacks) {
      for (const r of resists) {
        const cut = Math.min(pending, r.value);
        pending -= cut;
        steps.push({ label: r.label, kind: 'resist', delta: -cut, after: pending });
      }
    } else {
      const best = resists.reduce((a, b) => (b.value > a.value ? b : a));
      const cut = Math.min(pending, best.value);
      pending -= cut;
      const skipped = resists.filter(r => r !== best).map(r => r.label);
      steps.push({
        label: skipped.length > 0 ? `${best.label} (highest applies; ${skipped.join(', ')} overlapped)` : best.label,
        kind: 'resist', delta: -cut, after: pending,
      });
    }
  }

  for(const r of mods.reductions??[]){
    const cut=Math.min(pending,Math.max(0,r.value));pending-=cut;
    if(cut)steps.push({label:r.label,kind:'reduction',delta:-cut,after:pending});
  }
  // 2. Halvings, in order, each rounded down.
  for (const h of mods.halvings) {
    const before = pending;
    pending = Math.floor(pending / 2);
    steps.push({ label: h.label, kind: 'half', delta: pending - before, after: pending });
  }

  // 3. Temp HP absorbs.
  let tempHpConsumed = 0;
  if (mods.tempHp > 0 && pending > 0) {
    tempHpConsumed = Math.min(mods.tempHp, pending);
    pending -= tempHpConsumed;
    steps.push({ label: `Temporary HP (${mods.tempHp})`, kind: 'tempHp', delta: -tempHpConsumed, after: pending });
  }

  return { initial: Math.max(0, Math.floor(amount)), steps, final: pending, tempHpConsumed };
}

/** Match a target's typed resist/vuln lists against the incoming damage
 *  type. "all"/"" match everything; typed entries match their type. */
export function applicableEntries<T extends { type?: string | null; value: number; label?: string }>(
  entries: T[],
  damageType: string | null | undefined,
): Array<{ label: string; value: number }> {
  const dt = (damageType ?? '').toLowerCase().trim();
  return entries
    .filter(e => {
      const t = (e.type ?? '').toLowerCase().trim();
      if (!t || t === 'all' || t === 'untyped') return true;
      return dt !== '' && t === dt;
    })
    .map(e => ({ label: e.label ?? (e.type ? `Resist ${e.type} ${e.value}` : `Resist ${e.value}`), value: e.value }));
}


export interface TypedIntakeEntry {type?:string|null;value:number;label?:string}
/** A combined packet has all these types, not a choice of one of them. */
export function damageTypes(input:string|string[]|null|undefined):string[]{
  const parts=(Array.isArray(input)?input:[input??'']).flatMap(t=>t.split(/\s+and\s+|\s*,\s*/i));
  return [...new Set(parts.map(t=>t.trim().toLowerCase()).filter(t=>t&&t!=='untyped'))];
}
const entryType=(e:TypedIntakeEntry)=>(e.type??'').trim().toLowerCase()||'all';
const intakeEntry=(e:TypedIntakeEntry)=>({label:e.label??`${entryType(e)} ${e.value}`,value:e.value});
const matchesType=(e:TypedIntakeEntry,t:string)=>entryType(e)==='all'||entryType(e)===t;

/** RC 224: cover every combined type, then use the weakest coverage.
 * Keep ordinary packets' alternatives for the existing overlap/house-rule log. */
export function matchingResistances(entries:TypedIntakeEntry[],input:string|string[]|null|undefined,stack=false):Array<{label:string;value:number}>{
  const types=damageTypes(input);if(!types.length)types.push('untyped');
  if(types.length===1)return entries.filter(e=>e.value>0&&matchesType(e,types[0])).map(intakeEntry);
  const coverage=types.map(type=>{const matches=entries.filter(e=>e.value>0&&matchesType(e,type));return {type,value:stack?matches.reduce((n,e)=>n+e.value,0):Math.max(0,...matches.map(e=>e.value))};});
  const value=Math.min(...coverage.map(c=>c.value));
  return value>0?[{label:`combined resistance (${coverage.map(c=>`${c.type} ${c.value}`).join(', ')})`,value}]:[];
}

/** RC 225: match every component, never add overlapping vulnerabilities of
 * the same type. An all-damage vulnerability is an alternative to typed ones. */
export function matchingVulnerabilities(entries:TypedIntakeEntry[],input:string|string[]|null|undefined):Array<{label:string;value:number}>{
  const types=damageTypes(input);if(!types.length)types.push('untyped');
  const best=new Map<string,TypedIntakeEntry>();
  for(const e of entries){const t=entryType(e);if(e.value<=0||t!=='all'&&!types.includes(t))continue;if(e.value>(best.get(t)?.value??0))best.set(t,e);}
  const typed=types.flatMap(t=>best.has(t)?[intakeEntry(best.get(t)!)]:[]);
  const all=best.get('all');return all&&all.value>=typed.reduce((n,e)=>n+e.value,0)?[intakeEntry(all)]:typed;
}

/** pass69: one hit whose quantities carry their OWN types - "1d8+6 plus 3 force
 *  damage" is 10 untyped and 3 force, not 13 force (RC223 "no type" + RC402 "of the
 *  same type unless otherwise noted"). The hit is still ONE hit: one roll, one
 *  intake, one event, one set of triggers. Only the type-matched modifiers read the
 *  components. */
export interface DamageComponent { amount: number; types: string[] }

/** RC224: a resistance reduces the damage it covers ONCE. Applying "resist 5 all"
 *  to each component of a mixed hit would spend it twice and make it resist 10 - the
 *  same double-dip RC forbids when it says a creature with resist 5 cold that gains
 *  resist 2 all still has resist 5 cold, not resist 7. So each entry is matched per
 *  component through the ordinary matcher and then capped at the pool of damage its
 *  type actually covers. An entry that covers the WHOLE hit is left uncapped, so a
 *  vulnerability that has just raised the total is still fully resistible (RC226
 *  applies all modifiers before any halving). */
export function matchingResistancesFor(
  entries: TypedIntakeEntry[], components: DamageComponent[], stack = false,
): Array<{label: string; value: number}> {
  const total = components.reduce((n, c) => n + c.amount, 0);
  const pooled = new Map<string, {value: number; pool: number}>();
  for (const c of components) {
    for (const r of matchingResistances(entries, c.types, stack)) {
      const at = pooled.get(r.label);
      if (at) { at.pool += c.amount; at.value = Math.max(at.value, r.value); }
      else pooled.set(r.label, { value: r.value, pool: c.amount });
    }
  }
  const out: Array<{label: string; value: number}> = [];
  for (const [label, x] of pooled) {
    if (x.pool >= total) { out.push({ label, value: x.value }); continue; }
    const value = Math.min(x.value, x.pool);
    if (value > 0) out.push({ label: `${label} (covers ${x.pool} of ${total} damage)`, value });
  }
  return out;
}

/** RC225: a vulnerability ADDS a flat amount to the hit it applies to, so it is not
 *  capped by the pool it covers - but it is added ONCE however many components it
 *  matched, the same non-stacking rule the single-type matcher already applies. */
export function matchingVulnerabilitiesFor(
  entries: TypedIntakeEntry[], components: DamageComponent[],
): Array<{label: string; value: number}> {
  const best = new Map<string, number>();
  for (const c of components) {
    for (const v of matchingVulnerabilities(entries, c.types)) {
      if (v.value > (best.get(v.label) ?? 0)) best.set(v.label, v.value);
    }
  }
  return [...best].map(([label, value]) => ({ label, value }));
}
