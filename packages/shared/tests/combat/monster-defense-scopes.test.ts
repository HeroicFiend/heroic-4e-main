import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {compileMonster,monsterSetupFrom} from '../../src/combat/compileMonster.js';
import {createEncounter} from '../../src/combat/setup.js';
import {defenseWithTerms,type EvalContext} from '../../src/combat/modifiers.js';
import {buildTerrain} from '../../src/combat/geometry.js';
import {arena,pc} from './harness.js';
const rows=JSON.parse(fs.readFileSync(new URL('./fixtures/monster-defense-scopes.json',import.meta.url),'utf8'));
for(const [name,key,base,total,scope] of [['Infiltrator Warforged Prototype','ac',19,21,'opportunity'],['Ring of Fire Flamerunner','ac',41,43,'opportunity'],['Deranged Champion','fort',29,31,'bloodied']] as const)for(const active of [false,true])test(`${name}: conditional ${key}, active=${active}`,()=>{
 const row=rows.find((r:any)=>r.source.name===name),m=parseCompendiumMonster(row.source)!;assert.ok(m.defenseScopes?.length);const foe=monsterSetupFrom(m,{id:'foe',pos:{x:6,y:3,elev:0}});foe.powers=[];foe.passives={};foe.hp=scope==='bloodied'&&active?Math.floor(foe.maxHp/2):foe.maxHp;const state=createEncounter({seed:42,battlefield:arena(),options:{mode:'delve',exploration:false},combatants:[pc('hero'),foe]});const attacker=state.combatants.hero,target=state.combatants.foe;
 const ctx:EvalContext={state,terrain:buildTerrain(state.battlefield),attacker,target,power:null,attackKind:'melee',weapon:attacker.weapon,charging:false,isOpportunityAttack:scope==='opportunity'&&active,ca:false,flanking:false};assert.equal(defenseWithTerms(target,key,[],{attack:ctx,attackerId:'hero'}).value,active?total:base);
});
test('matching standing bloodied defense trait is counted only once',()=>{const row=rows.find((r:any)=>r.source.name==='Deranged Champion'),m=parseCompendiumMonster(row.source)!;m.traits=[{id:'armor',name:'Bloodied Armor',description:'While bloodied, it gains a +2 bonus to Fortitude.'}];const c=compileMonster(m);assert.equal(c.modifiers.filter(x=>x.applies==='defense'&&x.defenses?.includes('fort')).reduce((n,x)=>n+x.value,0),2);});
test('unknown defense qualifiers retain a diagnostic rather than an unconditional bonus',()=>{const row=rows.find((r:any)=>r.source.name==='Deranged Champion');const m=parseCompendiumMonster({...row.source,description:row.source.description.replace('31 while bloodied','31 while bloodied and adjacent to an ally')})!;assert.equal(m.defenseScopes?.length??0,0);assert.ok(m.defenseNotes?.some(x=>x.includes('adjacent to an ally')));});
