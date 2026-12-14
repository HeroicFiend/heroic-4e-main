import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createContext,getStackedStat,revalidateWearingConditions} from '../../src/interpreter/context.js';
import {evaluateEntry} from '../../src/interpreter/evaluator.js';
import type {EntryWithRules} from '../../src/interpreter/types.js';
const rows=JSON.parse(readFileSync(new URL('./fixtures/pass48-swordmage-boundary-sources.json',import.meta.url),'utf8'));
const source=(id:string):EntryWithRules=>{const r=rows.find((x:any)=>x.internal_id===id);assert.ok(r);return {internalId:id,name:r.name,elementType:r.element_type,rules:r.rules};};
// Exact Canny Defense source requires light armor, not merely no heavy armor.
for(const [armor,expected] of [[null,0],['leather',2],['plate',0]] as const)test('pass48 source Canny Defense worn armor boundary '+armor,()=>{
 const ctx=createContext(16);evaluateEntry(source('ID_FMP_CLASS_FEATURE_1905'),ctx);
 ctx.equipment.mainHand={internalId:'ID_FMP_WEAPON_19',name:'Longsword',itemSlot:'mainHand',weaponGroups:['heavy blade']};
 if(armor)ctx.equipment.armor={internalId:'pass48-armor',name:armor,itemSlot:'armor',armorType:armor};
 revalidateWearingConditions(ctx);assert.deepEqual([getStackedStat(ctx,'AC'),getStackedStat(ctx,'Reflex Defense')],[expected,expected]);
});
