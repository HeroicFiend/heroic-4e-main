import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {damageTypes} from '../../src/rules/damageIntake.js';
import {parseEffectText} from '../../src/combat/effectText.js';
import {compileMonster} from '../../src/combat/compileMonster.js';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,power,runner} from './harness.js';
import type {Effect,EncounterSetup} from '../../src/combat/types.js';

test('compound type strings inside arrays normalize just like separate types',()=>assert.deepEqual(damageTypes(['Fire and Necrotic','fire']),['fire','necrotic']));
for(const text of ['The target takes ongoing 5 fire and necrotic damage (save ends).','The target takes ongoing fire and necrotic damage equal to 5 + your Strength modifier (save ends).'])test(`compiler preserves combined ongoing: ${text}`,()=>{
 const c=parseEffectText(text,{who:'hit'});assert.deepEqual(c.notAutomated,[]);const e=c.effects.find(e=>e.kind==='ongoing');assert.equal(e?.type,'fire and necrotic');
});
test('canonical Duergar Greatclub retains both ongoing damage types',()=>{
 const row=JSON.parse(fs.readFileSync(new URL('./fixtures/duergar-blasphemer.json',import.meta.url),'utf8'));const p=compileMonster(parseCompendiumMonster(row.source)!).powers.find(p=>p.name==='Greatclub')!;const e=p.hit.find(e=>e.kind==='ongoing');assert.equal(e?.type,'fire and necrotic');assert.equal(e?.amount,5);
});
const cases=[
 {name:'no modifiers',resist:[],vulnerable:[],immune:[],expected:5},
 {name:'one resistance is insufficient',resist:[{type:'fire',value:10}],vulnerable:[],immune:[],expected:5},
 {name:'both resistances use weakest',resist:[{type:'fire',value:10},{type:'necrotic',value:3}],vulnerable:[],immune:[],expected:2},
 {name:'second type vulnerability applies',resist:[],vulnerable:[{type:'necrotic',value:5}],immune:[],expected:10},
 {name:'one immunity is insufficient',resist:[],vulnerable:[],immune:['fire'],expected:5},
 {name:'both immunities prevent the effect',resist:[],vulnerable:[],immune:['fire','necrotic'],expected:0},
];
for(const c of cases)test(`ongoing combined tick: ${c.name}`,()=>{
 const effects=parseEffectText('The target takes ongoing 5 fire and necrotic damage (save ends).',{who:'effect'}).effects;
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true}},combatants:[pc('hero',{initiativeBonus:30,powers:[power({id:'o',name:'Ongoing',action:'minor',area:{kind:'ranged',range:10},effect:effects})],pos:{x:3,y:3,elev:0}}),monster('foe',{initiativeBonus:10,maxHp:100,pos:{x:6,y:3,elev:0},passives:{resist:c.resist,vulnerable:c.vulnerable,immune:c.immune}})]};
 const r=runner(createEncounter(structuredClone(s)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:'o',targetIds:['foe']});assert.equal(r.at('foe').hp,100);r.endTurn();assert.equal(r.at('foe').hp,100-c.expected);r.d20(20);r.endTurn();assert.equal(r.at('foe').conditions.filter(c=>c.kind==='ongoing').length,0);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.rejected,[]);assert.deepEqual(replay.state,r.state);
});
for(const type of ['fire','fire and necrotic','untyped'])test(`different ongoing amounts retain separate saves: ${type}`,()=>{
 const effects:Effect[]=[{kind:'ongoing',amount:5,type},{kind:'ongoing',amount:10,type:type==='fire and necrotic'?'necrotic and fire':type}];
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true}},combatants:[pc('hero',{initiativeBonus:30,powers:[power({id:'o',name:'Ongoing',action:'minor',area:{kind:'ranged',range:10},effect:effects})],pos:{x:3,y:3,elev:0}}),monster('foe',{initiativeBonus:10,maxHp:100,pos:{x:6,y:3,elev:0}})]};
 const r=runner(createEncounter(structuredClone(s)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:'o',targetIds:['foe']});assert.equal(r.at('foe').conditions.filter(c=>c.kind==='ongoing').length,2);r.endTurn();assert.equal(r.at('foe').hp,90);r.d20(1,20);r.endTurn();assert.equal(r.at('foe').conditions.filter(c=>c.kind==='ongoing').length,1);r.endTurn();assert.equal(r.at('foe').hp,85);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});
test('identical combined ongoing with reversed type order needs one save',()=>{
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30}),monster('foe',{initiativeBonus:10,maxHp:100})]};const r=runner(createEncounter(s));r.start();for(const type of ['fire and necrotic','necrotic and fire'])r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'foe',effect:{kind:'ongoing',amount:5,type}});assert.equal(r.at('foe').conditions.filter(c=>c.kind==='ongoing').length,1);
});

for(const [factor,score,expected] of [['twice',20,15],['one-half',20,7],['half',8,4],['',20,10]] as const)test(`ongoing modifier ${factor} binds applier score ${score} and rounds down`,()=>{
 const parsed=parseEffectText(`The target takes ongoing fire damage equal to 5 + ${factor} your Intelligence modifier (save ends).`.replace(/ +/g,' '),{who:'effect'});assert.deepEqual(parsed.notAutomated,[]);
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30,abilities:{str:10,dex:10,con:10,int:score,wis:10,cha:10}}),monster('foe',{initiativeBonus:10,maxHp:100})]};const r=runner(createEncounter(structuredClone(s)));r.start();for(const effect of parsed.effects)r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'foe',effect});assert.equal(r.at('foe').conditions.find(c=>c.kind==='ongoing')?.data?.amount,expected);r.endTurn();assert.equal(r.at('foe').hp,100-expected);assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);
});
test('ongoing shared-save identity uses resolved scaled amounts',()=>{
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30,abilities:{str:20,dex:10,con:10,int:10,wis:10,cha:10}}),monster('foe',{initiativeBonus:10,maxHp:100})]};const r=runner(createEncounter(structuredClone(s)));r.start();
 const add=(effect:Effect)=>r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'foe',effect:{kind:'saveGroup',conditions:['slowed'],effects:[effect]}});
 add({kind:'ongoing',amount:0,type:'fire',ability:'str',abilityFactor:2});add({kind:'ongoing',amount:0,type:'fire',ability:'str'});add({kind:'ongoing',amount:10,type:'fire'});
 const ongoing=r.at('foe').conditions.filter(c=>c.kind==='ongoing');assert.deepEqual(ongoing.map(c=>c.data?.amount).sort((a,b)=>Number(a)-Number(b)),[5,10]);assert.equal(r.at('foe').conditions.filter(c=>c.kind==='slowed').length,2);assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);
});
