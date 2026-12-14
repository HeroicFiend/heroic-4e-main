import { homebrewMundaneWeapon } from './homebrewWeapon.js';
import { weaponNameContains } from './homebrewWeaponTie.js';
/** Source fields only; an unrecognized restriction is unresolved, never permission. */
export interface EnchantmentRestriction { type: string; weapon?: string; armor?: string }
export interface EnchantmentBase { name?: string; internalId?: string; sourceEntryId?: string; weaponCategory?: string | null; weaponProperties?: string | null; handsRequired?: string | null; weaponGroup?: string | null; armorType?: string | null; armorCategory?: string | null; implementGroup?: string | null;
 /** 0.8.351 (B-HBW2): the official weapon a custom base is tied to (utils/homebrewWeaponTie.ts). */
 countsAs?: string | null }
export type EnchantmentCheck = { status: 'compatible' | 'incompatible' | 'unresolved'; reason: string };
const norm = (s: string) => s.trim().toLowerCase().replace(/chainmail/g, 'chain').replace(/shields/g, 'shield');
const tokens = (s: string) => norm(s).split(/\s*(?:,|\bor\b)\s*/).filter(Boolean);
export function enchantmentCompatibility(base: EnchantmentBase, rule?: EnchantmentRestriction): EnchantmentCheck {
 const unknown = {status:'unresolved' as const,reason:'Compatibility could not be verified. No item or gold was changed.'};
 if (!rule) return unknown;
 const type=norm(rule.type);const weapon=type==='weapon', armor=type==='armor';
 // 0.8.285 (a shard on a Mindwarp staff): a dragonshard augment affixes to any magic weapon or
 // implement (Eberron Player's Guide p.?), and the drawer offers it only from those rows. The rule's type
 // fell into the implement-type comparison below ("dragonshard augment" against "staff"), so no shard ever
 // passed; a superior implement with no implement group even read as unresolved.
 if (type==='dragonshard augment') return {status:'compatible',reason:''};
 // 0.8.306 (qKv0ZDy4lywYqCLymIMx): a magic shield is an "Arms Slot Item", never an Armor
 // template, so a shield's enchant list has to come from that pile — and this check has to read it.
 // The printed rows mostly say nothing about the base (17 of the 270 arms rows carry an `Armor` field at
 // all), so silence is permission for any shield and a refusal for anything that is not one; when a row
 // DOES name a shield weight ("Light shield", "Heavy shield"), that decides.
 if (type==='arms slot item') {
  if (norm(base.armorType??'')!=='shield') return {status:'incompatible',reason:'Shield items go on a shield; this base is not one.'};
  const restriction=rule.armor?.trim();
  if (!restriction) return {status:'compatible',reason:''};
  const allowed=tokens(restriction);
  if (allowed.some(a=>a==='any'||a==='any shield'||a==='shield')) return {status:'compatible',reason:''};
  // "Barbed Shields" and other named bases never say light or heavy: unresolved, never a guess.
  const category=norm(base.armorCategory??'');
  const weight=/\bheavy\b/.test(category)?'heavy':/\blight\b/.test(category)?'light':null;
  if (!weight) return unknown;
  return allowed.some(a=>a.includes(weight))
   ? {status:'compatible',reason:''}
   : {status:'incompatible',reason:`Requires ${restriction}; this base is a ${weight} shield.`};
 }
 // 0.8.308 (m6rai8zCpEpFujka8QYR): the staff special case below is the general rule. A superior
 // implement files its implement type in `Group` ("Orb" on an Accurate orb), which reaches a SAVED row as
 // `weaponGroup` and never as `implementGroup` — so any base checked from its saved fields rather than from
 // a fresh source fetch read as "Compatibility unavailable", and 0.8.303's eligible-only filter then hid
 // every orb enchantment instead of greying it. A group that IS the asked-for implement type answers for it.
 const actual=weapon?base.weaponGroup:armor?(/^(?:light|heavy)$/i.test(base.armorCategory??'') ? base.armorType : base.armorCategory || base.armorType):(base.implementGroup || (tokens(base.weaponGroup??'').includes(type) ? base.weaponGroup : null));
 if (!actual) return unknown;
 if (!weapon && !armor) return norm(actual)===type?{status:'compatible',reason:''}:{status:'incompatible',reason:'This enchantment requires a different implement type.'};
 const restriction=weapon?rule.weapon:rule.armor;if (!restriction?.trim()) return unknown;
 const normalized=norm(restriction).replace(/\s*\(usually[^)]*\)/g,'');
 // 0.8.306 (qKv0ZDy4lywYqCLymIMx): "Any" on an armor template means any ARMOR — a shield
 // takes arms-slot shield items instead. Only a restriction that names a shield reaches one (exactly one
 // printed row does: Shield of Turathi Defiance, "Heavy Shields, Light Shields").
 if (armor && norm(base.armorType??'')==='shield' && !/shield/.test(normalized)) {
  return {status:'incompatible',reason:`Requires ${restriction}; a shield takes shield enchantments, not armor.`};
 }
 const category=norm(base.weaponCategory??''), properties=norm(base.weaponProperties??''), hands=norm(base.handsRequired??'');
 const outcome=(yes:boolean):EnchantmentCheck=>({status:yes?'compatible':'incompatible',reason:yes?'':`Requires ${restriction}; this base is ${actual}.`});
 if(weapon && /^(?:any |one-handed )/.test(normalized) && normalized!=='any') {
   if(['any melee','any melee weapon'].includes(normalized)) return category?outcome(category.includes('melee')):unknown;
   // 0.8.363 (Qg9RMZVf — "a dagger does count as a ranged weapon"): a thrown weapon IS a ranged weapon when
   // it is thrown. Rules Compendium p.268 (Weapon Categories): "Ranged: A ranged weapon is used to fire projectiles at a
   // target within the weapon's range. Alternatively, the weapon is thrown at a target if the weapon has the heavy thrown
   // or the light thrown property." PHB p.216-217 / RC p.269-270 (Heavy Thrown, Light Thrown): "A thrown weapon is a
   // ranged weapon that is hurled from the hand". So "Any ranged" (Distance, Weapon of Speed, Rebounding, Seeker ...)
   // goes on every thrown weapon — dagger, javelin, handaxe, throwing hammer, trident, short spear, widow's knife,
   // drow long knife ... — and the ranged-category thrown weapons (shuriken, bola) as before. A thrown melee weapon stays
   // a melee weapon too ("Any melee" still fits it); a shuriken does not become a melee weapon.
   if(['any ranged','any ranged weapon'].includes(normalized)) {
     if(!category) return unknown;
     if(category.includes('ranged')) return outcome(true);
     if(base.weaponProperties===undefined) return unknown;
     return /\b(?:light|heavy) thrown\b/.test(properties)?outcome(true)
      :{status:'incompatible',reason:`Requires ${restriction}: a ranged weapon, or a melee weapon with the light thrown or heavy thrown property. This base is a ${actual} melee weapon that cannot be thrown.`};
   }
   if(normalized==='any thrown') return base.weaponProperties!==undefined?outcome(/\b(?:light|heavy) thrown\b/.test(properties)):unknown;
   if(['any one-handed melee','one-handed melee weapon','any one-handed weapon'].includes(normalized)) return hands && (normalized==='any one-handed weapon'||category)?outcome(hands==='one-handed'&&(normalized==='any one-handed weapon'||category.includes('melee'))):unknown;
   if(normalized==='any melee except reach weapons') return category && base.weaponProperties!==undefined?outcome(category.includes('melee')&&!/\breach\b/.test(properties)):unknown;
   return unknown;
 }
 const allowed=tokens(normalized), groups=tokens(actual);
 // 0.8.362 (rDFVv6dE): a Weapon line that names THIS base goes on it, whatever the name — a .part's magic
 // weapon written for its own custom weapon ("Stormstring +2", Weapon "Quillwood Longbow") named a weapon no list below
 // knows, read as unresolved, and the Apply was refused ("Compatibility could not be verified").
 if(weapon && base.name && allowed.includes(norm(base.name))) return {status:'compatible',reason:''};
 const named=['dagger','longsword','greatsword','warhammer','scythe','scourge','triple-headed flail','whip','spiked gauntlets','hand crossbow','longbow','shortbow','sickle','scimitar','short sword','bastard sword','rapier','craghammer','falchion','battleaxe','greataxe','broadsword','shuriken','fullblade'];
 // 0.8.351 (B-HBW2): a CUSTOM base is matched by normalised containment — a Weapon line naming "Longbow" goes on
 // a "Quillwood Longbow" — or by the official weapon it is tied to. An official base keeps the exact name: a Parrying
 // Dagger is not a Dagger.
 if(weapon && allowed.every(x=>named.includes(x))) {
   if(!base.name) return unknown;
   const custom=String(base.internalId??base.sourceEntryId??'').startsWith('homebrew:')||!!base.countsAs;
   return outcome(allowed.includes(norm(base.name))||(custom&&allowed.some(x=>weaponNameContains(base.name,x)||weaponNameContains(base.countsAs,x))));
 }
 if(weapon && normalized==='light blade, axe (one-handed only)') return hands?outcome(groups.includes('light blade')||(groups.includes('axe')&&hands==='one-handed')):unknown;
 const known=weapon?['axe','bow','crossbow','flail','hammer','heavy blade','light blade','mace','pick','polearm','sling','spear','staff','unarmed']:['cloth','leather','hide','chain','scale','plate','shield','light shield','heavy shield'];
 if(allowed.some(x=>x!=='any'&&!known.includes(x))||groups.some(x=>!known.includes(x))) return unknown;
 return allowed.includes('any')||allowed.some(x=>groups.includes(x))?{status:'compatible',reason:''}:{status:'incompatible',reason:`Requires ${restriction}; this base is ${actual}.`};
}
/** A magic shield's own words. The data files every magic shield as an "Arms Slot Item" alongside bracers,
 *  vambraces and bracelets, and only 17 of the 270 arms rows carry an `Armor` field that says which. What
 *  every one of them does carry is its name: "Bashing Shield", "Shield of Deflection", "Tiamat's Bloody
 *  Bulwark". The list rows the picker holds have no fields, so the name is what it can ask. */
const SHIELD_NAME = /(shield|bulwark|buckler|aegis)/i;

/** Row shape the shield-enchant list filters on — the picker's list row, which carries no fields. `shieldItem` is
 *  the server's read of the fields the row does not carry (Armor names a shield / Special says it can be one). */
export interface ShieldEnchantRow { name?: string | null; magicItemType?: string | null; itemSlot?: string | null; armorField?: string | null; shieldItem?: boolean | null }

/**
 * Is this row a shield enchantment — an arms-slot magic item that goes on a shield rather than on a wrist?
 *
 * 0.8.306 (qKv0ZDy4lywYqCLymIMx). 0.8.317 round 2: the two rows that gap left out are in — the
 * server flags `shieldItem` from fields the list row has no room for: Crest of Vigilance Eternal (an arms row
 * whose Special says it "can be either bracers, a light shield, or a heavy shield") and Shield of Turathi
 * Defiance (filed as an ARMOR template, Armor "Heavy Shields, Light Shields", no item slot).
 */
export function isShieldEnchantmentRow(row: ShieldEnchantRow | null | undefined): boolean {
 if (!row) return false;
 if (row.shieldItem) return true;
 const slot=norm(String(row.itemSlot??'')), type=norm(String(row.magicItemType??''));
 if (slot!=='arms' && type!=='arms slot item') return false;
 if (row.armorField && /\bshield\b/i.test(row.armorField)) return true;
 return SHIELD_NAME.test(String(row.name??''));
}

export function restrictionFromSource(fields: Record<string,string>): EnchantmentRestriction {
 return {type:fields['Magic Item Type']??'',weapon:fields.Weapon,armor:fields.Armor};
}

/** Canonical source identity is separate from display name and combat-stat overrides. */
/** The implement groups a base can belong to. 0.8.285: a superior implement carries its group in
 *  `Group` ("Holy Symbol" on an Accurate symbol) and the mundane Holy Symbol is a Gear row with no group at all, so
 *  neither read as an implement and every symbol enchantment came back "Compatibility unavailable". */
const IMPLEMENT_GROUPS = ['holy symbol','orb','rod','staff','wand','tome','totem','ki focus'];
export function baseFromSource(fields: Record<string,string>, name: string, internalId: string, sourceEntryId?: string): EnchantmentBase {
 const group=fields.Group || fields['Weapon Group'];
 const implementGroup=fields['Implement Group'] || fields['Magic Item Type']
  || (group && IMPLEMENT_GROUPS.includes(norm(group)) ? group : undefined)
  || (IMPLEMENT_GROUPS.includes(norm(name)) ? name : undefined);
 return {name,internalId,sourceEntryId,weaponGroup:group,weaponCategory:fields['Weapon Category'],weaponProperties:fields.Properties??'',handsRequired:fields['Hands Required'],armorType:fields['Armor Type'],armorCategory:fields['Armor Category'],implementGroup,...(fields['_Counts As Weapon']?{countsAs:fields['_Counts As Weapon']}:{})};
}

/** Rule bundles omit item specifics. Use the existing full-entry HTTP contract. */
export async function loadCompatibilitySources(ids: string[]) {
 const unique=[...new Set(ids.map(id=>id.split('#')[0]).filter(Boolean))];
 const entries: Array<{id:string;internalId:string;name:string;specifics:Record<string,string>}> = [];
 const official=unique.filter(id=>!id.startsWith('homebrew:'));
 const local=unique.filter(id=>id.startsWith('homebrew:'));
 if(local.length){
  const {getHomebrewEntryDetail}=await import('./homebrewResolve.js');
  for(const id of local){
   try {
    const {entry}=await getHomebrewEntryDetail(id);
    if(entry.fields && typeof entry.fields==='object') {
     const specifics={...(entry.fields as Record<string,string>)};
     // 0.8.349: a mundane homebrew weapon's importer-made "Weapon" type is no magic item type (homebrewWeapon.ts).
     if(typeof entry.magicItemType==='string' && !homebrewMundaneWeapon(entry as never))specifics['Magic Item Type']=entry.magicItemType;
     entries.push({id,internalId:id,name:String(entry.name??''),specifics});
    }
   } catch { /* Missing local source stays unresolved, never an official-server ID. */ }
  }
 }
 for(let offset=0;offset<official.length;offset+=100){
  const res=await fetch(`${import.meta.env.VITE_API_URL ?? ''}/api/builder/entry-details`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:official.slice(offset,offset+100)})});
  if(!res.ok) throw new Error('Source metadata unavailable');
  const data=await res.json();if(!Array.isArray(data.entries))throw new Error('Source metadata unavailable');
  for(const e of data.entries)if(e?.internalId && e.fields && typeof e.fields==='object') entries.push({id:e.id,internalId:e.internalId,name:e.name,specifics:e.fields});
 }
 return entries;
}
