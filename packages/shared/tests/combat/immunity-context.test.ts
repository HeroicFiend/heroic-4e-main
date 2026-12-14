import fs from 'node:fs';
import {compileMonster} from '../../src/combat/compileMonster.js';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseEffectText} from '../../src/combat/effectText.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,power,runner} from './harness.js';
import type {EncounterSetup,MonsterSetup} from '../../src/combat/types.js';
function run(text:string,keywords:string[],extra:Partial<MonsterSetup>={}){
 const parsed=parseEffectText(text,{who:'effect'});assert.deepEqual(parsed.notAutomated,[]);
 const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false,saves:true}},combatants:[pc('hero',{initiativeBonus:30,powers:[power({id:'apply',name:'Effect',keywords,action:'free',area:{kind:'ranged',range:10},effect:parsed.effects})],pos:{x:3,y:3,elev:0}}),monster('foe',{initiativeBonus:10,maxHp:100,pos:{x:4,y:3,elev:0},...extra})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:'apply',targetIds:['foe']});return {r,setup};
}
function replay(r:ReturnType<typeof runner>,setup:EncounterSetup){const replay=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(replay.rejected,[]);assert.deepEqual(replay.state,r.state);}
for(const condition of ['dazed','stunned','immobilized','unconscious'])test(`static immunity to ${condition} preserves damage`,()=>{
 const {r,setup}=run(`The target takes 10 fire damage and is ${condition} (save ends).`,[],{passives:{immune:[condition]}});assert.equal(r.at('foe').hp,90);assert.equal(r.at('foe').conditions.length,0);replay(r,setup);
});
for(const keyword of ['poison','fear','charm','illusion','sleep'])test(`${keyword} immunity blocks the non-damaging condition, not fire damage`,()=>{
 const {r,setup}=run('The target takes 10 fire damage and is dazed (save ends).',[keyword],{passives:{immune:[keyword]}});assert.equal(r.at('foe').hp,90);assert.equal(r.at('foe').conditions.length,0);replay(r,setup);
});
test('immunity to the damage type does not prevent unrelated conditions',()=>{
 const {r,setup}=run('The target takes 10 thunder damage and is dazed (save ends).',['thunder'],{passives:{immune:['thunder']}});assert.equal(r.at('foe').hp,100);assert.equal(r.at('foe').conditions[0].kind,'dazed');replay(r,setup);
});
test('immune ongoing poison is not stored as a save-ends effect',()=>{
 const {r,setup}=run('The target takes ongoing 5 poison damage (save ends).',['poison'],{passives:{immune:['poison']}});assert.equal(r.at('foe').conditions.length,0);replay(r,setup);
});
test('partial condition immunity preserves the rest of a shared effect',()=>{
 const {r,setup}=run('The target is dazed and immobilized (save ends both).',[],{passives:{immune:['dazed']}});assert.deepEqual(r.at('foe').conditions.map(c=>c.kind),['immobilized']);r.endTurn();r.d20(20);r.endTurn();assert.equal(r.at('foe').conditions.length,0);replay(r,setup);
});
test('source fear keyword applies to the initial and later saving throw',()=>{
 const {r,setup}=run('The target is slowed (save ends). First Failed Saving Throw: The target is immobilized (save ends).',['fear'],{passives:{saveBonuses:[{value:2,vs:'fear'}]}});
 assert.deepEqual(r.at('foe').conditions[0].data?.keywords,['fear']);r.endTurn();r.d20(1);r.endTurn();assert.equal(r.at('foe').conditions[0].kind,'immobilized');assert.deepEqual(r.at('foe').conditions[0].data?.keywords,['fear']);r.endTurn();r.d20(8);r.endTurn();assert.equal(r.at('foe').conditions.length,0);replay(r,setup);
});
test('source keyword survives an aftereffect for later saves',()=>{
 const {r,setup}=run('The target is stunned until the end of your next turn. Aftereffect: The target is dazed (save ends).',['fear'],{passives:{saveBonuses:[{value:2,vs:'fear'}]}});
 r.endTurn();r.endTurn();r.endTurn();assert.equal(r.at('foe').conditions[0].kind,'dazed');r.d20(8);r.endTurn();assert.equal(r.at('foe').conditions.length,0);replay(r,setup);
});
for(const which of ['fear','forced movement'])test(`${which} immunity blocks forced movement from a fear power`,()=>{
 const {r,setup}=run('You push the target 1 square.',['fear'],{passives:{immune:[which]}});assert.deepEqual(r.at('foe').pos,{x:4,y:3,elev:0});replay(r,setup);
});

test('fear immunity does not stop the HP consequences of a fear power damage packet',()=>{
 const {setup}=run('The target takes 10 fire damage.',['fear']);
 setup.combatants[1]=pc('foe',{initiativeBonus:10,maxHp:8,side:'enemy',immune:['fear'],pos:{x:4,y:3,elev:0}});
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:'apply',targetIds:['foe']});assert.ok(r.at('foe').status.dying||r.at('foe').status.dead);assert.ok(r.at('foe').conditions.some(c=>c.kind==='unconscious')||r.at('foe').status.dead);replay(r,setup);
});
test('ordinary save effects with distinct keywords retain their own save modifiers',()=>{
 const {setup}=run('The target is dazed (save ends).',['fear'],{passives:{saveBonuses:[{value:2,vs:'fear'}]}});
 setup.combatants[0].powers!.push(power({id:'plain',name:'Plain',keywords:[],action:'free',area:{kind:'ranged',range:10},effect:[{kind:'condition',condition:'dazed',duration:'saveEnds'}]}));
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:'apply',targetIds:['foe']});r.do({type:'UsePower',actorId:'hero',powerId:'plain',targetIds:['foe']});assert.equal(r.at('foe').conditions.length,2);r.endTurn();r.d20(8,8);r.endTurn();assert.equal(r.at('foe').conditions.length,1);assert.equal(r.at('foe').conditions[0].data?.keywords,undefined);replay(r,setup);
});

const immuneSources=JSON.parse(fs.readFileSync(new URL('./fixtures/immunity-context.json',import.meta.url),'utf8'));
for(const entry of immuneSources)test(`${entry.source.name}: imported static immunity is honored`,()=>{
 const compiled=compileMonster(parseCompendiumMonster(entry.source)!);const keyword=entry.source.name==='Spirit Devourer'?'poison':undefined;
 const {r,setup}=run('The target is dazed (save ends).',keyword?[keyword]:[],{passives:compiled.passives});assert.equal(r.at('foe').conditions.length,0);replay(r,setup);
});
