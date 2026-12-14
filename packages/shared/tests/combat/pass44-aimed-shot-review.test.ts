import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compilePcPower} from '../../src/combat/compilePcPower.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,runner,rba,longbow} from './harness.js';
import type {Battlefield,Command,EncounterEvent,EncounterSetup} from '../../src/combat/types.js';
const aimed=JSON.parse(readFileSync(new URL('./fixtures/pass44-aimed-shot.json',import.meta.url),'utf8')).source.source;
const review=JSON.parse(readFileSync(new URL('./fixtures/pass44-aimed-shot-review.json',import.meta.url),'utf8'));
const shield=review.sources.find((r:{id:string})=>r.id==='ID_FMP_POWER_1235').source;
const abilities={str:10,con:10,dex:18,int:10,wis:10,cha:10};
function compile(s:typeof aimed){return compilePcPower({id:s.id,name:s.name,level:s.level,usage:s.powerUsage,actionType:s.actionType,
 attackType:s.attackType,keywords:s.keywords,className:s.className,target:null,attackLine:null,hitLine:null,missLine:null,
 effectLine:s.fields.Effect,triggerLine:s.fields.Trigger,computedAttackBonus:null,computedDamageExpression:null,targetDefense:null},
 {level:1,abilities,weaponDieExpr:longbow.dieExpr});}
function scenario(cover: boolean | Partial<Battlefield> = false, defenderShield=true){
 const c=compile(aimed),sh=compile(shield),basic=rba(6,'1d10+4',{id:'pass44-aimed-review-rba'});
 assert.deepEqual(sh.notAutomated,[]);
 const setup:EncounterSetup={seed:42,battlefield:arena(12,12,typeof cover==='boolean'?(cover?{superiorCover:['7,2']}:{}):cover),
 options:{mode:'delve',exploration:false,autoRolls:{initiative:false},autoPlayerReactions:false},combatants:[
 pc('hero',{controller:'player:archer',initiativeBonus:30,abilities,weapon:longbow,actionPoints:1,powers:[c.def,basic]}),
 pc('foe',{side:'enemy',controller:'player:defender',initiativeBonus:0,pos:{x:7,y:2,elev:0},maxHp:100,defenses:{ac:14,fort:14,ref:14,will:14},powers:defenderShield?[sh.def]:[]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();return {c,sh,basic,setup,r};
}
function attack(events:EncounterEvent[]){const found=events.map(e=>e.body).filter(e=>e.type==='AttackResolved');assert.equal(found.length,1);return found[0];}
function replay(s:ReturnType<typeof scenario>){const rep=replayEvents(s.setup,s.r.log,s.r.state.rngLog);assert.deepEqual(rep.state,s.r.state);assert.deepEqual(rep.rejected,[]);assert.equal(rep.rolls.used,rep.rolls.recorded);}
for(const wrapped of [false,true])test(`serialized defender interrupt/resume: ${wrapped?'Aimed Shot with superior cover':'ordinary RBA control'}`,()=>{
 const s=scenario(wrapped);s.r.d20(wrapped?10:8);s.r.die(10,5);
 s.r.do(wrapped?{type:'UsePower',actorId:'hero',powerId:s.c.def.id}:{type:'Attack',actorId:'hero',powerId:s.basic.id,targetIds:['foe']});
 const d=s.r.state.pendingDecisions.find(d=>d.kind==='attackHit'&&d.forId==='foe');
 assert.ok(d?.kind==='attackHit','defender interrupt must wait before damage');assert.ok(s.r.state.suspended);
 assert.equal(s.r.at('foe').hp,100);assert.equal(d.total,14);
 const saved=JSON.parse(JSON.stringify(s.r.state));const restored=runner(saved);
 const cmd:Command={type:'Interrupt',actorId:'foe',decisionId:d.id,powerId:s.sh.def.id};
 const events=s.r.do(cmd);restored.do(cmd);assert.deepEqual(restored.state,s.r.state);
 const resolved=attack(events);assert.equal(resolved.total,14);assert.equal(resolved.defenseValue,18);assert.equal(resolved.outcome,'miss');
 assert.equal(s.r.at('foe').hp,100);assert.equal(s.r.state.suspended,null);
 s.r.do({type:'SpendActionPoint',actorId:'hero'});s.r.d20(10);
 assert.equal(attack(s.r.do({type:'Attack',actorId:'hero',powerId:s.basic.id,targetIds:['foe']})).total,wrapped?11:16);
 replay(s);
});
test('source-defined blinded total concealment is capped only for Aimed Shot, condition remains',()=>{
 const s=scenario();
 s.r.do({type:'ApplyEffect',actorId:'host',sourceId:'foe',targetId:'hero',effect:{kind:'condition',condition:'blinded',duration:'encounter'}});
 s.r.d20(8,8); // totals12 then9: both miss, so Shield does not interrupt this isolated condition check.
 assert.equal(attack(s.r.do({type:'UsePower',actorId:'hero',powerId:s.c.def.id})).total,12);
 assert.ok(s.r.at('hero').conditions.some(c=>c.kind==='blinded'));
 s.r.do({type:'SpendActionPoint',actorId:'hero'});
 assert.equal(attack(s.r.do({type:'Attack',actorId:'hero',powerId:s.basic.id,targetIds:['foe']})).total,9);
 assert.ok(s.r.at('hero').conditions.some(c=>c.kind==='blinded'));replay(s);
});

test('serialized Aimed Shot defender decline resumes once without leaking relief',()=>{
 const s=scenario(true);s.r.d20(10);s.r.die(10,5);
 s.r.do({type:'UsePower',actorId:'hero',powerId:s.c.def.id});
 const d=s.r.state.pendingDecisions.find(d=>d.kind==='attackHit'&&d.forId==='foe');
 assert.ok(d?.kind==='attackHit');assert.equal(d.total,14);assert.equal(s.r.at('foe').hp,100);
 const restored=runner(JSON.parse(JSON.stringify(s.r.state)));
 const cmd:Command={type:'DeclineReaction',actorId:'foe',decisionId:d.id};
 const e=s.r.do(cmd);restored.do(cmd);assert.deepEqual(restored.state,s.r.state);
 assert.equal(attack(e).total,14);assert.equal(s.r.at('foe').hp,91);assert.equal(s.r.state.suspended,null);
 assert.equal(s.r.log.filter(e=>e.body.type==='AttackResolved').length,1);
 assert.equal(s.r.at('foe').powers.find(p=>p.def.id===s.sh.def.id)?.expended,false);
 s.r.do({type:'SpendActionPoint',actorId:'hero'});s.r.d20(1);
 assert.equal(attack(s.r.do({type:'Attack',actorId:'hero',powerId:s.basic.id,targetIds:['foe']})).total,2);
 replay(s);
});

for(const row of review.oracle.combinedUnambiguous as {geometry:string[];penalty:number}[])test(`combined source relief: ${row.geometry.join(' + ')}`,()=>{
 const terrain=Object.fromEntries(row.geometry.map(key=>[key,['7,2']]));
 const s=scenario(terrain,false);s.r.d20(10);s.r.die(10,5);
 const result=attack(s.r.do({type:'UsePower',actorId:'hero',powerId:s.c.def.id}));
 assert.equal(result.total,16+row.penalty);assert.equal(result.outcome,'hit');assert.equal(s.r.at('foe').hp,91);
 replay(s);
});
