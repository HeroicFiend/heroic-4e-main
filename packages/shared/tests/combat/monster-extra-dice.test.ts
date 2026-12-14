import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {compileMonster} from '../../src/combat/compileMonster.js';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,power,runner} from './harness.js';
import type {EncounterSetup} from '../../src/combat/types.js';
const rows=JSON.parse(fs.readFileSync(new URL('./fixtures/monster-extra-dice.json',import.meta.url),'utf8'));
for(const row of rows)test(`canonical conditional dice compile: ${row.source.name}`,()=>{
 const c=compileMonster(parseCompendiumMonster(row.source)!);assert.ok(c.modifiers.some(m=>m.dice));assert.ok(!c.coverage.misses.some(m=>m.text.includes('cannot ride a Modifier')));
});
const base=parseCompendiumMonster(rows.find((r:any)=>r.source.name==='Rage Devil').source)!;
const trait=(text:string)=>compileMonster({...base,traits:[{id:'t',name:'Extra dice',description:text}]}).modifiers;
for(const text of [
 'The devil and its allies deal 2d6 extra damage against bloodied enemies.',
 'The devil deals 2d6 extra damage against bloodied enemies while holding a relic.',
 'The devil deals 2d6 extra damage against dazed, helpless, or prone creatures.',
 'The devil scores critical hits on 18-20 and deals 2d6 extra damage against prone enemies.'
])test(`new complete reader refuses unsupported scope: ${text}`,()=>assert.equal(trait(text).some(m=>m.dice),false));
for(const [targetHp,actorHp,roll,expected] of [[100,40,15,5],[40,100,15,12],[40,100,1,0],[40,100,20,17]] as const)test(`bloodied target dice: targetHP${targetHp}, actorHP${actorHp}, roll${roll}`,()=>{
 const modifiers=compileMonster(base).modifiers;const p=power({id:'strike',name:'Strike',attack:{vs:'ac',bonus:10,kind:'melee'},area:{kind:'melee',reach:1},hit:[{kind:'damage',damage:{flat:5,type:[]}}]});
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true}},combatants:[monster('foe',{initiativeBonus:30,maxHp:100,hp:actorHp,powers:[p],modifiers,pos:{x:3,y:3,elev:0}}),pc('hero',{initiativeBonus:10,maxHp:100,hp:targetHp,pos:{x:4,y:3,elev:0}})]};const r=runner(createEncounter(structuredClone(s)));r.start();r.d20(roll);r.die(6,3,4);r.do({type:'UsePower',actorId:'foe',powerId:p.id,targetIds:['hero']});assert.equal(r.at('hero').hp,targetHp-expected);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});
for(const kind of ['melee','ranged'] as const)test(`melee-only dice scope does not leak into ${kind}`,()=>{
 const modifiers=trait('The devil deals 2d6 extra damage with melee attacks against bloodied enemies.');assert.equal(modifiers.length,1);
 const p=power({id:'strike',name:'Strike',attack:{vs:'ac',bonus:10,kind},area:kind==='melee'?{kind:'melee',reach:1}:{kind:'ranged',range:10},hit:[{kind:'damage',damage:{flat:5,type:[]}}]});const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false}},combatants:[monster('foe',{initiativeBonus:30,powers:[p],modifiers,pos:{x:3,y:3,elev:0}}),pc('hero',{initiativeBonus:10,maxHp:100,hp:40,pos:{x:kind==='melee'?4:6,y:3,elev:0}})]};const r=runner(createEncounter(s));r.start();r.d20(19);r.die(6,3,4);r.do({type:'UsePower',actorId:'foe',powerId:p.id,targetIds:['hero']});assert.equal(r.at('hero').hp,kind==='melee'?28:35);
});
