import fs from 'node:fs';
import {compileMonster,monsterPrePass} from '../../src/combat/compileMonster.js';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {applyCondition} from '../../src/combat/conditions.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {arena,pc,monster,power,runner} from './harness.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {parseEffectText} from '../../src/combat/effectText.js';
import type {EncounterSetup} from '../../src/combat/types.js';
const text='The target is slowed (save ends). First Failed Saving Throw: The target is immobilized instead of slowed (save ends). Second Failed Saving Throw: The target is petrified (no save).';
function scenario(source=text){
 const parsed=parseEffectText(source,{who:'hit'});assert.deepEqual(parsed.notAutomated,[]);
 const def=power({id:'gaze',name:'Petrifying gaze',attack:{bonus:100,vs:'fort',kind:'ranged'},area:{kind:'ranged',range:10},hit:parsed.effects});
 const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true,deathSaves:true,recharge:true},knockOutPolicy:'kill',reactionWindowMs:0},combatants:[pc('hero',{initiativeBonus:30,powers:[def],pos:{x:3,y:3,elev:0}}),monster('foe',{initiativeBonus:10,maxHp:100,pos:{x:4,y:3,elev:0}})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(15);r.do({type:'Attack',actorId:'hero',powerId:'gaze',targetIds:['foe']});return {r,setup};
}
const kinds=(r:ReturnType<typeof runner>)=>r.at('foe').conditions.map(c=>c.kind);
function replay(r:ReturnType<typeof runner>,setup:EncounterSetup){const x=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(x.rejected,[]);assert.deepEqual(x.state,r.state);}
test('failed saves advance once per end turn, replacing stages; permanent final stage and replay',()=>{
 const {r,setup}=scenario();assert.deepEqual(kinds(r),['slowed']);r.endTurn();r.d20(1);r.endTurn();assert.deepEqual(kinds(r),['immobilized']);
 assert.equal(r.log.filter(e=>e.body.type==='SaveRolled').length,1);
 r.endTurn();r.d20(1);r.endTurn();assert.deepEqual(kinds(r),['petrified']);assert.equal(r.at('foe').conditions[0].duration.kind,'permanent');replay(r,setup);
});
for(const failedFirst of [false,true])test(`successful save ends chain at stage ${failedFirst?2:1}`,()=>{
 const {r,setup}=scenario();r.endTurn();if(failedFirst){r.d20(1);r.endTurn();r.endTurn();}r.d20(20);r.endTurn();assert.deepEqual(kinds(r),[]);replay(r,setup);
});
test('unsupported additive stage is deferred, never applied on hit',()=>{
 const p=parseEffectText('The target is dazed (save ends). First Failed Saving Throw: The target is also dazed and immobilized (save ends both).',{who:'hit'});
 assert.deepEqual(p.effects.map(e=>e.kind==='condition'?e.condition:e.kind),['dazed']);assert.ok(p.notAutomated.some(n=>n.includes('First Failed')));
});
test('incompatible second stage does not leave half a chain attached',()=>{
 const p=parseEffectText(text.replace('petrified (no save)','stunned instead of dazed (save ends)'),{who:'hit'});
 assert.ok(p.notAutomated.length);assert.equal((p.effects[0] as any).duration,'saveEnds');
});

for(const count of [0,1,2])test(`aftereffect fires on success at stage ${count+1}, never on failure`,()=>{
 const source=text.replace('petrified (no save)','petrified (save ends)')+' Aftereffect: The target is weakened (save ends).';
 const {r,setup}=scenario(source);r.endTurn();
 for(let i=0;i<count;i++){r.d20(1);r.endTurn();assert.equal(kinds(r).includes('weakened'),false);r.endTurn();}
 r.d20(20);r.endTurn();assert.deepEqual(kinds(r),['weakened']);replay(r,setup);
});
test('progression is not absorbed by an unrelated condition of the same kind',()=>{
 const {r}=scenario();const target=r.at('foe');
 applyCondition(target,{id:'other-slow',kind:'slowed',sourceId:'other',duration:{kind:'saveEnds'},appliedRound:1,armed:false});
 assert.equal(target.conditions.length,2);r.endTurn();r.d20(1,20);r.endTurn();assert.deepEqual(kinds(r),['immobilized']);
});
test('two staged sources remain independent',()=>{
 const {r}=scenario();const target=r.at('foe');
 const duration=structuredClone(target.conditions[0].duration);
 if(duration.kind==='saveEnds' && duration.onFailedSave?.[0]?.kind==='condition') duration.onFailedSave[0].condition='stunned';
 applyCondition(target,{id:'other-chain',kind:'slowed',sourceId:'hero',duration,appliedRound:1,armed:false});
 r.endTurn();r.d20(1,20);r.endTurn();assert.deepEqual(kinds(r),['immobilized']);
});
test('monster prepass cannot execute unsupported later-stage damage',()=>{
 const pre=monsterPrePass('The target is dazed (save ends). First Failed Saving Throw: The target makes a melee basic attack.',{actorName:'Monster',keywords:[],who:'hit',siblings:[]});
 assert.deepEqual(pre.effects,[]);assert.ok(pre.rest.includes('First Failed'));
});
const sources=JSON.parse(fs.readFileSync(new URL('./fixtures/failed-save-stages.json',import.meta.url),'utf8'));
for(const entry of sources.filter((e:any)=>['Cursing Heads','Medusa Abomination'].includes(e.source.name)))for(const hit of [false,true])test(`${entry.source.name}: actual imported source, ${hit?'hit and two failures':'miss'}, replay`,()=>{
 const m=parseCompendiumMonster(entry.source)!;const c=compileMonster(m);const def=c.powers.find(p=>p.name===(entry.source.name==='Cursing Heads'?'Curse of Stone':'Petrifying Gaze'))!;
 assert.ok(def);assert.ok(JSON.stringify(def.hit).includes('onFailedSave'));
 const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true,deathSaves:true,recharge:true},knockOutPolicy:'kill',reactionWindowMs:0},combatants:[monster('caster',{initiativeBonus:30,powers:[def],pos:{x:3,y:3,elev:0}}),pc('hero',{initiativeBonus:10,maxHp:200,pos:{x:4,y:3,elev:0}})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(hit?20:1);r.do({type:'Attack',actorId:'caster',powerId:def.id,targetIds:['hero']});
 assert.equal(r.at('hero').conditions.some(c=>c.kind==='slowed'),hit);
 if(hit){r.endTurn();r.d20(1);r.endTurn();assert.equal(r.at('hero').conditions.some(c=>c.kind==='immobilized'),true);r.endTurn();r.d20(1);r.endTurn();assert.equal(r.at('hero').conditions.some(c=>c.kind==='petrified'),true);}
 replay(r,setup);
});

test('an extra save failure does not advance the chain (local Failed Saving Throw glossary)',()=>{
 const {r,setup}=scenario();r.d20(1);r.do({type:'RollSave',actorId:'foe',effectId:r.at('foe').conditions[0].id});assert.deepEqual(kinds(r),['slowed']);
 r.endTurn();r.d20(1);r.endTurn();assert.deepEqual(kinds(r),['immobilized']);replay(r,setup);
});
test('an extra successful save ends the chain and applies its aftereffect',()=>{
 const {r,setup}=scenario(text+' Aftereffect: The target is weakened (save ends).');r.d20(20);r.do({type:'RollSave',actorId:'foe',effectId:r.at('foe').conditions[0].id});assert.deepEqual(kinds(r),['weakened']);replay(r,setup);
});
test('JSON-restored encounter continues the same saved progression',()=>{
 const {r}=scenario();r.endTurn();r.d20(1);r.endTurn();
 const restored=runner(JSON.parse(JSON.stringify(r.state)));
 r.endTurn();restored.endTurn();r.d20(1);restored.d20(1);r.endTurn();restored.endTurn();assert.deepEqual(restored.state,r.state);
});

test('MM3 standalone failed-save label survives the importer',()=>{
 const entry=sources.find((e:any)=>e.source.name==='Tainted Warpriest');const m=parseCompendiumMonster(entry.source)!;
 const p=m.powers.find(p=>p.hitEffect?.includes('first failed saving throw'))!;assert.ok(p);
 const def=compileMonster(m).powers.find(x=>x.id===p.id)!;assert.ok(JSON.stringify(def.hit).includes('onFailedSave'));
});
test('actual Ghost aftereffect survives import and is attached at every save stage',()=>{
 const entry=sources.find((e:any)=>e.source.name==='Ghost of Graefmotte');const m=parseCompendiumMonster(entry.source)!;
 const p=m.powers.find(p=>p.name==='Shared Nightmare')!;assert.ok(p.hitEffect?.includes('aftereffect:'));
 const def=compileMonster(m).powers.find(p=>p.name==='Shared Nightmare')!;
 let condition:any=def.hit.find(e=>e.kind==='condition');let stages=0;
 while(condition){assert.equal(condition.duration.aftereffect[0].condition,'dazed');assert.equal(condition.duration.aftereffect[0].duration,'eont');stages++;condition=condition.duration.onFailedSave?.[0];}
 assert.equal(stages,3);
});
for(const tail of [
 'First Failed Saving Throw: The target is also immobilized (save ends).',
 'First Failed Saving Throw: The target is stunned (save ends). First Failed Saving Throw: The target is petrified (no save).',
 'First Failed Saving Throw: The target is stunned (save ends). Second Failed Saving Throw: The target dies.'
])test(`unsupported stage sequence stays unexecuted: ${tail}`,()=>{
 const p=parseEffectText('The target is slowed (save ends). '+tail,{who:'hit'});assert.ok(p.notAutomated.length);assert.deepEqual(p.effects,[{kind:'condition',condition:'slowed',duration:'saveEnds',who:'target'}]);
});

test('partly understood aftereffect cannot execute fragments of a different attack',()=>{
 const p=parseEffectText('The target is restrained (save ends). Aftereffect: The target takes 10 psychic damage. 2-Telekinetic Ray: Ranged 10; +20 vs. Fortitude; 4d8 fire damage.',{who:'hit'});
 assert.ok(p.notAutomated.length);assert.equal((p.effects[0] as any).duration,'saveEnds');
});

for(const hit of [false,true])test(`Coils of Lubar: restored ordinary aftereffect damage, ${hit?'hit':'miss'}, replay`,()=>{
 const entry=sources.find((e:any)=>e.source.name==='Maetan Lubar');const def=compileMonster(parseCompendiumMonster(entry.source)!).powers.find(p=>p.name==='Coils of Lubar')!;
 const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true,deathSaves:true,recharge:true},knockOutPolicy:'kill',reactionWindowMs:0},combatants:[monster('caster',{initiativeBonus:30,powers:[def],pos:{x:3,y:3,elev:0}}),pc('hero',{initiativeBonus:10,maxHp:200,pos:{x:6,y:3,elev:0}})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(hit?20:1);r.do({type:'Attack',actorId:'caster',powerId:def.id,origin:{x:6,y:3},targetIds:['hero']});
 if(hit){
  const inst=r.at('hero').conditions.find(c=>c.kind==='restrained')!;assert.ok(inst);const hp=r.at('hero').hp;
  r.d20(1);r.do({type:'RollSave',actorId:'hero',effectId:inst.id});assert.equal(r.at('hero').hp,hp);
  r.d20(20);r.do({type:'RollSave',actorId:'hero',effectId:inst.id});assert.equal(r.at('hero').hp,hp-10);assert.equal(r.at('hero').conditions.some(c=>c.kind==='restrained'),false);
 }else{assert.equal(r.at('hero').hp,200);assert.equal(r.at('hero').conditions.length,0);}
 replay(r,setup);
});
