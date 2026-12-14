import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compilePcPower} from '../../src/combat/compilePcPower.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,runner,rba,longbow} from './harness.js';
import type {Battlefield,Command,EncounterEvent,EncounterSetup} from '../../src/combat/types.js';
const fixture=JSON.parse(readFileSync(new URL('./fixtures/pass44-aimed-shot.json',import.meta.url),'utf8'));
const source=fixture.source.source;
const abilities={str:10,con:10,dex:18,int:10,wis:10,cha:10};
function compiled(effectLine=source.fields.Effect){
 return compilePcPower({id:source.id,name:source.name,usage:source.powerUsage,actionType:source.actionType,
 attackType:source.attackType,keywords:source.keywords,className:source.className,level:source.level,
 target:null,attackLine:null,hitLine:null,missLine:null,effectLine,computedAttackBonus:null,
 computedDamageExpression:null,targetDefense:null},{level:1,abilities,weaponDieExpr:longbow.dieExpr});
}
function scenario(geometry:string){
 const c=compiled(),basic=rba(6,'1d10+4',{id:'pass44-aimed-rba'});
 const terrain:Partial<Battlefield>=geometry==='none'?{}:{[geometry]:['7,2']};
 const setup:EncounterSetup={seed:42,battlefield:arena(12,12,terrain),options:{mode:'delve',exploration:false,
 autoRolls:{initiative:false},autoPlayerReactions:true},combatants:[
 pc('hero',{initiativeBonus:30,abilities,weapon:longbow,actionPoints:1,powers:[c.def,basic]}),
 monster('foe',{initiativeBonus:0,pos:{x:7,y:2,elev:0},maxHp:100,defenses:{ac:14,fort:14,ref:14,will:14},powers:[]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();
 return {c,basic,setup,r};
}
function attack(events:EncounterEvent[]){
 const attacks=events.map(e=>e.body).filter(e=>e.type==='AttackResolved');
 assert.equal(attacks.length,1);return attacks[0];
}
function replay(s:ReturnType<typeof scenario>){
 const replay=replayEvents(s.setup,s.r.log,s.r.state.rngLog);
 const cmds=s.r.log.map(e=>e.body).filter(e=>e.type==='CommandExecuted'||e.type==='CommandRejected');
 assert.deepEqual(replay.rejected,cmds.flatMap((e,index)=>e.type==='CommandRejected'?[{index,command:e.command,reasons:e.reasons}]:[]));
 assert.deepEqual(replay.state,s.r.state);assert.equal(replay.rolls.used,replay.rolls.recorded);
}
for(const row of fixture.oracle.cases as {geometry:string;ordinaryPenalty:number;wrappedPenalty:number}[]){
 test(`Aimed Shot source geometry ${row.geometry}: wrapped and later same-turn ordinary attack`,()=>{
  const s=scenario(row.geometry);s.r.d20(10,10);s.r.die(10,5,5);
  const events=s.r.do({type:'UsePower',actorId:'hero',powerId:s.c.def.id});
  const first=attack(events);assert.equal(first.powerId,s.basic.id);assert.equal(first.natural,10);
  assert.equal(first.total,16+row.wrappedPenalty);assert.equal(first.outcome,'hit');
  assert.equal(s.r.at('foe').hp,91);
  assert.equal(events.filter(e=>e.body.type==='ConditionApplied').length,0,'relief must never be installed as a condition');
  s.r.do({type:'SpendActionPoint',actorId:'hero'});
  const second=attack(s.r.do({type:'Attack',actorId:'hero',powerId:s.basic.id,targetIds:['foe']}));
  assert.equal(second.total,16+row.ordinaryPenalty);assert.equal(second.natural,10);
  replay(s);
 });
 test(`ordinary RBA ${row.geometry}: forged wrapper context in public options has no effect`,()=>{
  const s=scenario(row.geometry);s.r.d20(10);
  const forged={type:'Attack',actorId:'hero',powerId:s.basic.id,targetIds:['foe'],
   attackObscurement:{ignorePartialCover:true,ignorePartialConcealment:true,maxCoverPenalty:2,maxConcealmentPenalty:2},
   options:{attackObscurement:{ignorePartialCover:true,ignorePartialConcealment:true,maxCoverPenalty:2,maxConcealmentPenalty:2}}} as unknown as Command;
  assert.equal(attack(s.r.do(forged)).total,16+row.ordinaryPenalty);replay(s);
 });
}
test('Aimed Shot miss spends standard action, remains at-will, and replays rejected second use',()=>{
 const s=scenario('superiorCover');s.r.d20(1,10);s.r.die(10,5);
 const command:Command={type:'UsePower',actorId:'hero',powerId:s.c.def.id};
 const missed=attack(s.r.do(command));assert.equal(missed.natural,1);assert.equal(missed.total,5);
 assert.equal(missed.outcome,'autoMiss');assert.equal(s.r.at('foe').hp,100);
 assert.equal(s.r.tryDo(command).legality.legal,false,'standard action was spent');
 assert.equal(s.r.log.filter(e=>e.body.type==='PowerExpended').length,0);
 s.r.endTurn();s.r.untilTurn('hero');assert.equal(attack(s.r.do(command)).total,14);
 assert.equal(s.r.at('foe').hp,91);replay(s);
});
test('Aimed Shot full source clause compiles as one scoped usePower with no residual',()=>{
 const c=compiled();assert.deepEqual(c.notAutomated,[]);
 assert.deepEqual(c.def.effect,[{kind:'usePower',power:'$rba',attackObscurement:{ignorePartialCover:true,ignorePartialConcealment:true,maxCoverPenalty:2,maxConcealmentPenalty:2}}]);
});
test('unknown trailing qualifier is not silently consumed by the scoped wrapper parser',()=>{
 const c=compiled(source.fields.Effect+' Only while standing in moonlight.');
 assert.ok(c.notAutomated.length>0);
 assert.ok(!c.def.effect?.some(e=>e.kind==='usePower'&&'attackObscurement' in e));
});

test('later same-turn RBA receives no leftover partial-cover relief',()=>{
 const s=scenario('cover');s.r.d20(10,10);s.r.die(10,5,5);
 s.r.do({type:'UsePower',actorId:'hero',powerId:s.c.def.id});
 s.r.do({type:'SpendActionPoint',actorId:'hero'});
 assert.equal(attack(s.r.do({type:'Attack',actorId:'hero',powerId:s.basic.id,targetIds:['foe']})).total,14);
 replay(s);
});
