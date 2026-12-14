import {defenseWithTerms} from '../../src/combat/modifiers.js';
import fs from 'node:fs';
import {compileMonster} from '../../src/combat/compileMonster.js';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {arena,pc,monster,power,runner} from './harness.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {parseEffectText} from '../../src/combat/effectText.js';
import type {EncounterSetup,MonsterSetup} from '../../src/combat/types.js';
function scenario(text:string, extra:Partial<MonsterSetup>={}){
 const parsed=parseEffectText(text,{who:'effect'});assert.deepEqual(parsed.notAutomated,[]);
 const def=power({id:'apply',name:'Grouped effect',action:'free',area:{kind:'ranged',range:10},effect:parsed.effects});
 const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true,deathSaves:true,recharge:true},knockOutPolicy:'kill',reactionWindowMs:0},combatants:[pc('hero',{initiativeBonus:30,abilities:{str:18,con:14,dex:16,int:20,wis:22,cha:8},powers:[def,power({id:'hurt',name:'Damage',action:'free',area:{kind:'ranged',range:10},effect:[{kind:'damage',damage:{flat:10,type:['psychic']}}]})],pos:{x:3,y:3,elev:0}}),monster('foe',{initiativeBonus:10,maxHp:100,pos:{x:4,y:3,elev:0},...extra})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:'apply',targetIds:['foe']});return {r,setup};
}
const both='The target is dazed and immobilized (save ends both).';
const kinds=(r:ReturnType<typeof runner>)=>r.at('foe').conditions.map(c=>c.kind).sort();
function replay(r:ReturnType<typeof runner>,setup:EncounterSetup){const x=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(x.rejected,[]);assert.deepEqual(x.state,r.state);}
for(const text of [both,'The target is dazed, slowed, and weakened (save ends all).','The target takes ongoing 5 poison damage and is slowed (save ends both).'])for(const success of [false,true])test(`${text} one ${success?'successful':'failed'} save`,()=>{
 const {r,setup}=scenario(text);const initial=kinds(r);r.endTurn();r.d20(success?20:1);r.endTurn();assert.deepEqual(kinds(r),success?[]:initial);assert.equal(r.log.filter(e=>e.body.type==='SaveRolled').length,1);replay(r,setup);
});
test('one manual save against either member ends the whole effect',()=>{
 const {r,setup}=scenario(both);r.d20(20);r.do({type:'RollSave',actorId:'foe',effectId:r.at('foe').conditions[1].id});assert.deepEqual(kinds(r),[]);replay(r,setup);
});
test('manual save-all rolls once on failure, not once for each member',()=>{
 const {r,setup}=scenario(both);r.d20(1,20);r.do({type:'RollSave',actorId:'foe'});assert.deepEqual(kinds(r),['dazed','immobilized']);assert.equal(r.log.filter(e=>e.body.type==='SaveRolled').length,1);replay(r,setup);
});
test('identical group is ignored on reapplication',()=>{
 const {r,setup}=scenario(both);r.do({type:'UsePower',actorId:'hero',powerId:'apply',targetIds:['foe']});assert.equal(r.at('foe').conditions.length,2);r.endTurn();r.d20(1);r.endTurn();assert.equal(r.log.filter(e=>e.body.type==='SaveRolled').length,1);replay(r,setup);
});
test('separate dazed effect and shared dazed/immobilized effect need separate saves',()=>{
 const {r,setup}=scenario('The target is dazed (save ends). '+both);assert.equal(r.at('foe').conditions.length,3);r.endTurn();r.d20(20,1);r.endTurn();assert.deepEqual(kinds(r),['dazed','immobilized']);assert.equal(r.log.filter(e=>e.body.type==='SaveRolled').length,2);replay(r,setup);
});
test('group aftereffect applies once after success',()=>{
 const {r,setup}=scenario(both+' Aftereffect: The target takes 10 psychic damage.');r.endTurn();r.d20(20);r.endTurn();assert.equal(r.at('foe').hp,90);replay(r,setup);
});
test('single condition progresses to shared group, then to single condition',()=>{
 const {r,setup}=scenario('The target is dazed (save ends). First Failed Saving Throw: The target is dazed and immobilized (save ends both). Second Failed Saving Throw: The target is stunned (save ends).');
 r.endTurn();r.d20(1);r.endTurn();assert.deepEqual(kinds(r),['dazed','immobilized']);r.endTurn();r.d20(1);r.endTurn();assert.deepEqual(kinds(r),['stunned']);assert.equal(r.log.filter(e=>e.body.type==='SaveRolled').length,2);replay(r,setup);
});
test('ongoing group ticks once and ends with its condition',()=>{
 const {r,setup}=scenario('The target is blinded and takes ongoing 5 fire damage (save ends both).');r.endTurn();assert.equal(r.at('foe').hp,95);r.d20(20);r.endTurn();assert.deepEqual(kinds(r),[]);r.endTurn();assert.equal(r.at('foe').hp,95);replay(r,setup);
});
test('shared save state survives JSON restoration',()=>{
 const {r}=scenario(both);const copy=runner(JSON.parse(JSON.stringify(r.state)));r.endTurn();copy.endTurn();r.d20(20);copy.d20(20);r.endTurn();copy.endTurn();assert.deepEqual(copy.state,r.state);
});

test('grouped ongoing and stronger independent ongoing save separately; lower damage returns',()=>{
 const {r,setup}=scenario('The target is blinded and takes ongoing 5 fire damage (save ends both). The target takes ongoing 10 fire damage (save ends).');
 assert.equal(r.at('foe').conditions.length,3);r.endTurn();assert.equal(r.at('foe').hp,90);r.d20(1,20);r.endTurn();assert.equal(r.at('foe').conditions.length,2);r.endTurn();assert.equal(r.at('foe').hp,85);replay(r,setup);
});
test('identical progression does not create another saving throw',()=>{
 const {r,setup}=scenario('The target is slowed (save ends). First Failed Saving Throw: The target is immobilized (save ends).');
 r.do({type:'UsePower',actorId:'hero',powerId:'apply',targetIds:['foe']});assert.equal(r.at('foe').conditions.length,1);r.endTurn();r.d20(1);r.endTurn();assert.deepEqual(kinds(r),['immobilized']);replay(r,setup);
});
test('an unresolved shared save is visible and not split into separate saves',()=>{
 const p=parseEffectText('The target is dazed and loses its memories (save ends both).',{who:'hit'});assert.ok(p.notAutomated.length);assert.deepEqual(p.effects,[]);
});
test('damage before a shared condition group retains source order',()=>{
 const p=parseEffectText('The target takes 10 psychic damage, and the target is dazed and immobilized (save ends both).',{who:'hit'});assert.deepEqual(p.notAutomated,[]);assert.deepEqual(p.effects.map(e=>e.kind),['damage','saveGroup']);
});

test('ability-based ongoing damage shares its save with slowed',()=>{
 const {r,setup}=scenario('The target is slowed and takes ongoing damage equal to 10 + your Dexterity modifier (save ends both).');
 r.endTurn();assert.equal(r.at('foe').hp,87);r.d20(20);r.endTurn();assert.deepEqual(kinds(r),[]);replay(r,setup);
});
test('ability-based vulnerability is active and ends with the grouped condition',()=>{
 const {r,setup}=scenario('The target is dazed and gains vulnerability to all damage equal to half your Wisdom modifier (save ends both).');
 r.do({type:'UsePower',actorId:'hero',powerId:'hurt',targetIds:['foe']});assert.equal(r.at('foe').hp,87);
 r.d20(20);r.do({type:'RollSave',actorId:'foe'});r.do({type:'UsePower',actorId:'hero',powerId:'hurt',targetIds:['foe']});assert.equal(r.at('foe').hp,77);replay(r,setup);
});
test('a bonus against the second group member applies to the shared save',()=>{
 const {r,setup}=scenario(both,{passives:{saveBonuses:[{value:2,vs:'immobilized'}]}});r.endTurn();r.d20(8);r.endTurn();assert.deepEqual(kinds(r),[]);replay(r,setup);
});
test('save trigger can match any group member and fires once',()=>{
 const {r,setup}=scenario(both,{passives:{triggers:[{label:'Saved immobilization',when:'saveSucceeded',who:'self',actionCost:'none',auto:true,filter:{condition:['immobilized']},then:{effects:[{kind:'heal',tempHp:7,who:'self'}]}}]}});
 r.endTurn();r.d20(20);r.endTurn();assert.equal(r.at('foe').tempHp,7);replay(r,setup);
});

test('different bound ongoing amounts are nonidentical groups even with the same power text',()=>{
 const {setup}=scenario('The target is slowed and takes ongoing damage equal to 10 + your Dexterity modifier (save ends both).');
 const def=setup.combatants[0].powers![0];
 setup.combatants.splice(1,0,pc('second',{initiativeBonus:20,abilities:{str:18,con:14,dex:20,int:20,wis:22,cha:8},powers:[def],pos:{x:3,y:4,elev:0}}));
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:'apply',targetIds:['foe']});r.endTurn();r.do({type:'UsePower',actorId:'second',powerId:'apply',targetIds:['foe']});
 assert.equal(r.at('foe').conditions.length,4);r.endTurn();assert.equal(r.at('foe').hp,85);replay(r,setup);
});

const sources=JSON.parse(fs.readFileSync(new URL('./fixtures/shared-saves.json',import.meta.url),'utf8'));
for(const entry of sources)for(const success of [false,true])test(`${entry.source.name}: imported shared-save effects, ${success?'success':'failure'} and replay`,()=>{
 const compiled=compileMonster(parseCompendiumMonster(entry.source)!);
 const def=compiled.powers.find(p=>p.name===(entry.source.name==='High Cardinal Krozen'?'Enthralling Presence':'Breath Weapon'))!;
 assert.ok(def);assert.ok(JSON.stringify(def.hit).includes('saveGroup'));
 const {setup}=scenario(both);setup.battlefield=arena(20,20);setup.combatants[0].powers=[def];setup.combatants[1].maxHp=1000;
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(20);r.do({type:'Attack',actorId:'hero',powerId:def.id,targetIds:['foe'],...(def.area.kind==='closeBlast'?{origin:{x:4,y:2}}:{})});
 r.endTurn();r.d20(success?20:1);r.endTurn();assert.equal(r.log.filter(e=>e.body.type==='SaveRolled').length,1);
 if(entry.source.name==='High Cardinal Krozen')assert.deepEqual(kinds(r),success?[]:['dazed','immobilized']);
 else assert.deepEqual(kinds(r),success?['restrained']:['slowed']);
 replay(r,setup);
});

test('an explicit replacement preserves ongoing damage in the shared effect',()=>{
 const {r,setup}=scenario('The target takes ongoing 5 poison damage and is slowed (save ends both). First Failed Saving Throw: The target is immobilized instead of slowed (save ends).');
 r.endTurn();assert.equal(r.at('foe').hp,95);r.d20(1);r.endTurn();assert.deepEqual(kinds(r),['immobilized','ongoing']);r.endTurn();assert.equal(r.at('foe').hp,90);r.d20(20);r.endTurn();assert.deepEqual(kinds(r),[]);replay(r,setup);
});
test('also adds a condition to one shared save, then encounter unconscious replaces the group',()=>{
 const {r,setup}=scenario('The target is dazed (save ends). First Failed Saving Throw: The target is also weakened (save ends both). Second Failed Saving Throw: The target instead falls unconscious until the end of the encounter.');
 r.endTurn();r.d20(1);r.endTurn();assert.deepEqual(kinds(r),['dazed','weakened']);r.endTurn();r.d20(1);r.endTurn();assert.deepEqual(kinds(r),['prone','unconscious']);assert.equal(r.at('foe').conditions.find(c=>c.kind==='unconscious')!.duration.kind,'untilEndOfEncounter');replay(r,setup);
});
test('also adds ongoing damage and then another condition without losing the previous components',()=>{
 const {r,setup}=scenario('The target is dazed (save ends). First Failed Saving Throw: The enemy also takes ongoing 10 psychic damage (save ends all). Second Failed Saving Throw: The enemy is also stunned (save ends all).');
 r.endTurn();r.d20(1);r.endTurn();assert.deepEqual(kinds(r),['dazed','ongoing']);r.endTurn();assert.equal(r.at('foe').hp,90);r.d20(1);r.endTurn();assert.deepEqual(kinds(r),['dazed','ongoing','stunned']);r.endTurn();assert.equal(r.at('foe').hp,80);r.d20(20);r.endTurn();assert.deepEqual(kinds(r),[]);replay(r,setup);
});
for(const reverse of [false,true])test(`save ends and a fixed duration are separate, reverse=${reverse}`,()=>{
 const lines=['The target is dazed until the end of the encounter.','The target is dazed (save ends).'];if(reverse)lines.reverse();
 const {r,setup}=scenario(lines.join(' '));assert.equal(r.at('foe').conditions.length,2);r.endTurn();r.d20(20);r.endTurn();assert.deepEqual(kinds(r),['dazed']);assert.equal(r.at('foe').conditions[0].duration.kind,'untilEndOfEncounter');replay(r,setup);
});
test('slowed plus attack penalty retains both components rather than swallowing slowed',()=>{
 const {r,setup}=scenario('The target is slowed and takes a -2 penalty to attack rolls (save ends both).');assert.deepEqual(kinds(r),['attackPenalty','slowed']);r.endTurn();r.d20(20);r.endTurn();assert.deepEqual(kinds(r),[]);replay(r,setup);
});
test('First Failed Save alias has identical progression semantics',()=>{
 const {r,setup}=scenario('The target is slowed (save ends). First Failed Save: The enemy is immobilized (save ends).');r.endTurn();r.d20(1);r.endTurn();assert.deepEqual(kinds(r),['immobilized']);replay(r,setup);
});

const progressionSources=JSON.parse(fs.readFileSync(new URL('./fixtures/save-progressions.json',import.meta.url),'utf8'));
for(const entry of progressionSources)test(`${entry.source.name}: actual two-stage progression and replay`,()=>{
 const def=compileMonster(parseCompendiumMonster(entry.source)!).powers.find(p=>JSON.stringify(p.hit).includes('onFailedSave'))!;assert.ok(def);
 const {setup}=scenario(both);setup.battlefield=arena(20,20);setup.combatants[0].powers=[def];setup.combatants[1].maxHp=1000;if(def.area.kind==='ranged')setup.combatants[1].pos={x:6,y:3,elev:0};
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(20);r.do({type:'Attack',actorId:'hero',powerId:def.id,targetIds:['foe'],...(def.area.kind==='closeBlast'?{origin:{x:4,y:2}}:{})});
 r.endTurn();r.d20(1);r.endTurn();
 assert.deepEqual(kinds(r),entry.source.name==='Drow Skulker'?['slowed','weakened']:entry.source.name==='Carrion Crawler'?['immobilized','ongoing']:['immobilized']);
 r.endTurn();r.d20(1);r.endTurn();
 assert.deepEqual(kinds(r),entry.source.name==='Drow Skulker'?['prone','unconscious']:entry.source.name==='Carrion Crawler'?['ongoing','stunned']:['petrified']);
 assert.equal(r.log.filter(e=>e.body.type==='SaveRolled').length,2);replay(r,setup);
});

const prepassSources=JSON.parse(fs.readFileSync(new URL('./fixtures/shared-save-prepass.json',import.meta.url),'utf8'));
for(const entry of prepassSources)test(`${entry.source.name}: shared ongoing/defense penalty is preserved before monster preprocessing`,()=>{
 const def=compileMonster(parseCompendiumMonster(entry.source)!).powers.find(p=>p.name===(entry.source.name==='Imp'?'Tail Sting':'Breath Weapon'))!;assert.ok(def.hit.some(e=>e.kind==='saveGroup'));
 const {setup}=scenario(both);setup.battlefield=arena(20,20);setup.combatants[0].powers=[def];setup.combatants[1].maxHp=1000;
 const r=runner(createEncounter(structuredClone(setup)));r.start();const key=entry.source.name==='Imp'?'will':'ac';const base=defenseWithTerms(r.at('foe'),key,[]).value;
 r.d20(20);r.do({type:'Attack',actorId:'hero',powerId:def.id,targetIds:['foe'],...(def.area.kind==='closeBlast'?{origin:{x:4,y:2}}:{})});
 assert.equal(defenseWithTerms(r.at('foe'),key,[]).value,base-(key==='will'?2:4));const hp=r.at('foe').hp;r.endTurn();assert.equal(r.at('foe').hp,hp-(key==='will'?10:5));r.d20(20);r.endTurn();
 assert.equal(defenseWithTerms(r.at('foe'),key,[]).value,base);assert.deepEqual(kinds(r),[]);assert.equal(r.log.filter(e=>e.body.type==='SaveRolled').length,1);replay(r,setup);
});

for(const text of ['The target is slowed (save at -2 ends).','The target is slowed and dazed (save at -2 ends both).'])test(`printed save penalty is applied once: ${text}`,()=>{
 const {r,setup}=scenario(text);r.endTurn();r.d20(11);r.endTurn();assert.ok(kinds(r).includes('slowed'));r.endTurn();r.d20(12);r.endTurn();assert.deepEqual(kinds(r),[]);replay(r,setup);
});
test('printed positive saving bonus applies at its threshold',()=>{
 const {r,setup}=scenario('The target is slowed (save at +2 ends).');r.endTurn();r.d20(8);r.endTurn();assert.deepEqual(kinds(r),[]);replay(r,setup);
});
test('additive failed stages preserve and update the printed save penalty',()=>{
 const {r,setup}=scenario('The target is slowed (save at -2 ends). First Failed Saving Throw: The target is also dazed (save at -4 ends both).');
 r.endTurn();r.d20(11);r.endTurn();assert.deepEqual(kinds(r),['dazed','slowed']);r.endTurn();r.d20(13);r.endTurn();assert.deepEqual(kinds(r),['dazed','slowed']);r.endTurn();r.d20(14);r.endTurn();assert.deepEqual(kinds(r),[]);replay(r,setup);
});
test('a replacement in a shared group keeps its printed save penalty',()=>{
 const {r,setup}=scenario('The target takes ongoing 5 poison damage and is slowed (save at -2 ends both). First Failed Saving Throw: The target is immobilized instead of slowed (save at -2 ends).');
 r.endTurn();r.d20(11);r.endTurn();assert.deepEqual(kinds(r),['immobilized','ongoing']);r.endTurn();r.d20(11);r.endTurn();assert.deepEqual(kinds(r),['immobilized','ongoing']);r.endTurn();r.d20(12);r.endTurn();assert.deepEqual(kinds(r),[]);replay(r,setup);
});

for(const reverse of [false,true])test(`a printed penalty does not merge with an independent ordinary save, reverse=${reverse}`,()=>{
 const lines=['The target is slowed (save at -2 ends).','The target is slowed (save ends).'];if(reverse)lines.reverse();
 const {r,setup}=scenario(lines.join(' '));assert.equal(r.at('foe').conditions.length,2);r.endTurn();r.d20(11,11);r.endTurn();assert.equal(r.at('foe').conditions.length,1);assert.equal(r.log.filter(e=>e.body.type==='SaveRolled').length,2);replay(r,setup);
});

for(const clock of ['until the end of your next turn','until the start of your next turn',"until the end of the target's next turn"])test(`timed aftereffect follows ${clock}`,()=>{
 const {r,setup}=scenario(`The target is stunned ${clock}. Aftereffect: The target takes a -2 penalty to attack rolls (save ends).`);
 assert.deepEqual(kinds(r),['stunned']);r.endTurn();assert.deepEqual(kinds(r),['stunned']);r.endTurn();
 if(clock==='until the end of your next turn'){assert.deepEqual(kinds(r),['stunned']);r.endTurn();}
 assert.deepEqual(kinds(r),['attackPenalty']);replay(r,setup);
});
for(const manual of [false,true])test(`aftereffects wait until every saving throw has rolled, manual=${manual}`,()=>{
 const {setup}=scenario('The target is slowed (save ends). Aftereffect: The target takes 7 damage.');
 setup.combatants[0].powers![0].effect.push({kind:'condition',condition:'dazed',duration:'saveEnds'});
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:'apply',targetIds:['foe']});r.d20(20,20);
 if(manual)r.do({type:'RollSave',actorId:'foe'});else {r.endTurn();r.endTurn();}
 const saves=r.log.map((e,i)=>e.body.type==='SaveRolled'?i:-1).filter(i=>i>=0);const damage=r.log.findIndex(e=>e.body.type==='DamageApplied');
 assert.equal(saves.length,2);assert.ok(damage>saves[1]);assert.equal(r.at('foe').hp,93);assert.deepEqual(kinds(r),[]);replay(r,setup);
});
test('ending a timed condition early applies its aftereffect once',()=>{
 const {r,setup}=scenario('The target is stunned until the end of your next turn. Aftereffect: The target takes 7 damage.');
 const id=r.at('foe').conditions[0].id;r.do({type:'RemoveCondition',actorId:'hero',targetId:'foe',effectId:id});assert.equal(r.at('foe').hp,93);r.endTurn();r.endTurn();r.endTurn();assert.equal(r.at('foe').hp,93);replay(r,setup);
});

const timedSources=JSON.parse(fs.readFileSync(new URL('./fixtures/timed-aftereffects.json',import.meta.url),'utf8'));
for(const entry of timedSources)test(`${entry.source.name}: Frightful Presence timed aftereffect and replay`,()=>{
 const compiled=compileMonster(parseCompendiumMonster(entry.source)!);const def=compiled.powers.find(p=>p.name==='Frightful Presence')!;
 assert.ok(def.hit.some(e=>e.kind==='condition'&&e.condition==='stunned'&&e.aftereffect?.length));
 const {setup}=scenario(both);setup.battlefield=arena(30,30);setup.combatants[0].powers=[def];setup.combatants[1].maxHp=1000;
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(20);r.do({type:'Attack',actorId:'hero',powerId:def.id,targetIds:['foe']});assert.deepEqual(kinds(r),['stunned']);
 r.endTurn();r.endTurn();assert.deepEqual(kinds(r),['stunned']);r.endTurn();assert.deepEqual(kinds(r),['attackPenalty']);r.d20(20);r.endTurn();assert.deepEqual(kinds(r),[]);replay(r,setup);
});

for(const which of ['oneSaveEnds','all'] as const)test(`ending ${which} runs a shared aftereffect once`,()=>{
 const {setup}=scenario('The target is dazed and immobilized (save ends both). Aftereffect: The target takes 7 damage.');
 setup.combatants[0].powers!.push(power({id:'clear',name:'Clear',action:'free',area:{kind:'ranged',range:10},effect:[{kind:'endEffects',which,who:'target'}]}));
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:'apply',targetIds:['foe']});r.do({type:'UsePower',actorId:'hero',powerId:'clear',targetIds:['foe']});assert.deepEqual(kinds(r),[]);assert.equal(r.at('foe').hp,93);replay(r,setup);
});
