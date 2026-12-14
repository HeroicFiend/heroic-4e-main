import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compilePcPower} from '../../src/combat/compilePcPower.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,runner,mba,rba,longbow,power} from './harness.js';
import type {Command,EncounterSetup} from '../../src/combat/types.js';
const source=JSON.parse(readFileSync(new URL('./fixtures/pass44-aimed-shot.json',import.meta.url),'utf8')).source.source;
const abilities={str:10,con:10,dex:18,int:10,wis:10,cha:10};
// Source grants cover/concealment relief only, no exception to ranged OA provocation.
// Synthetic adjacent enemy has +6 MBA, flat7 damage; archer AC14/HP100.
function scenario(mode:'brain'|'auto'|'take'|'decline', lethal=false, reroll=false){
 const c=compilePcPower({id:source.id,name:source.name,level:1,usage:source.powerUsage,actionType:source.actionType,
 attackType:source.attackType,keywords:source.keywords,className:source.className,target:null,attackLine:null,hitLine:null,
 missLine:null,effectLine:source.fields.Effect,computedAttackBonus:null,computedDamageExpression:null,targetDefense:null},
 {level:1,abilities,weaponDieExpr:longbow.dieExpr});
 const basic=rba(6,'1d10+4',{id:'pass44-aimed-oa-rba'}),enemy=mba(6,lethal?'200':'7',{id:'pass44-aimed-oa-mba'});
 const setup:EncounterSetup={seed:42,battlefield:arena(12,12,{cover:['3,2']}),options:{mode:'delve',exploration:false,
 autoRolls:{initiative:false},autoPlayerReactions:mode==='auto'},combatants:[
 pc('hero',{controller:'player:archer',initiativeBonus:30,abilities,weapon:longbow,maxHp:100,defenses:{ac:14,fort:14,ref:14,will:14},powers:[c.def,basic]}),
 monster('foe',{controller:mode==='brain'?'brain':'player:enemy',initiativeBonus:0,pos:{x:3,y:2,elev:0},maxHp:100,defenses:{ac:14,fort:14,ref:14,will:14},powers:[enemy,...(reroll?[power({id:'pass44-oa-reroll',name:'OA reroll test fixture',action:'free',usage:{kind:'encounter'},kind:'utility',area:{kind:'personal'},targets:{count:'one',filter:'self'},trigger:{when:'madeAttackRoll',who:'self',actionCost:'free',label:'OA reroll test fixture',interruptEffect:'rerollAttack',then:{effects:[{kind:'rerollAttack'}]}}})]:[])]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();return {r,setup,c,basic,enemy};
}
function replay(s:ReturnType<typeof scenario>){const rep=replayEvents(s.setup,s.r.log,s.r.state.rngLog);assert.deepEqual(rep.state,s.r.state);assert.deepEqual(rep.rejected,[]);assert.equal(rep.rolls.used,rep.rolls.recorded);}
for(const wrapped of [false,true])for(const mode of ['brain','auto','take','decline'] as const)test(`adjacent ${wrapped?'Aimed Shot':'ordinary RBA'}: ${mode} OA before ranged attack`,()=>{
 const s=scenario(mode);if(mode==='brain'||mode==='auto')s.r.d20(10,10);else s.r.d20(10);s.r.die(10,5);
 s.r.do(wrapped?{type:'UsePower',actorId:'hero',powerId:s.c.def.id}:{type:'Attack',actorId:'hero',powerId:s.basic.id,targetIds:['foe']});
 const provoked=s.r.log.filter(e=>e.body.type==='OAProvoked');assert.equal(provoked.length,1);
 if(mode==='take'||mode==='decline'){
  const d=s.r.state.pendingDecisions.find(d=>d.kind==='opportunityAttack');assert.ok(d?.kind==='opportunityAttack');
  assert.ok(s.r.state.suspended,'ranged attack must wait for manual OA');assert.equal(s.r.at('foe').hp,100);assert.equal(s.r.at('hero').hp,100);
  const restored=runner(JSON.parse(JSON.stringify(s.r.state)));
  // The original queued d20 is still unused at the prompt. Restoration gets the same future sequence.
  if(mode==='take'){s.r.d20(10);restored.d20(10,10);}else restored.d20(10);
  restored.die(10,5);
  const cmd:Command={type:mode==='take'?'TakeOA':'DeclineOA',actorId:'foe',decisionId:d.id};
  s.r.do(cmd);restored.do(cmd);assert.deepEqual(restored.state,s.r.state);
 }
 const results=s.r.log.map(e=>e.body).filter(e=>e.type==='AttackResolved');
 assert.deepEqual(results.map(e=>e.attackerId),mode==='decline'?['hero']:['foe','hero']);
 assert.equal(results.at(-1)?.natural,10);assert.equal(results.at(-1)?.total,wrapped?16:14);
 assert.equal(s.r.at('hero').hp,mode==='decline'?100:93);assert.equal(s.r.at('foe').hp,91);
 assert.equal(s.r.state.suspended,null);assert.equal(s.r.state.pendingDecisions.length,0);replay(s);
});
// 0.8.353 (T-WARLORD-C): a granted RANGED swing provokes like any ranged attack (RC p.246) — the unscoped `$rba` no longer
// carries the old blanket noProvoke, so both shapes provoke the adjacent foe once.
for(const scoped of [false,true])test(`effects dispatcher: ${scoped?'scoped ranged provocation':'a granted ranged basic attack provokes too'}`,()=>{
 const s=scenario('brain');s.r.d20(10,10);s.r.die(10,5);
 const effect=scoped?s.c.def.effect[0]:{kind:'usePower' as const,power:'$rba'};
 s.r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'hero',effect});
 assert.equal(s.r.log.filter(e=>e.body.type==='OAProvoked').length,1);
 assert.equal(s.r.at('hero').hp,93);assert.equal(s.r.at('foe').hp,91);replay(s);
});

for(const wrapped of [false,true])for(const lethal of [false,true])test(`${wrapped?'Aimed':'ordinary'} manual OA ${lethal?'kills archer':'misses'}: parent completes once`,()=>{
 const s=scenario('take',lethal);s.r.do(wrapped?{type:'UsePower',actorId:'hero',powerId:s.c.def.id}:{type:'Attack',actorId:'hero',powerId:s.basic.id,targetIds:['foe']});
 const d=s.r.state.pendingDecisions.find(d=>d.kind==='opportunityAttack');assert.ok(d);
 const restored=runner(JSON.parse(JSON.stringify(s.r.state)));
 s.r.d20(lethal?10:1,10);restored.d20(lethal?10:1,10);s.r.die(10,5);restored.die(10,5);
 const cmd:Command={type:'TakeOA',actorId:'foe',decisionId:d.id};s.r.do(cmd);restored.do(cmd);
 assert.deepEqual(restored.state,s.r.state);
 const attacks=s.r.log.map(e=>e.body).filter(e=>e.type==='AttackResolved');
 assert.deepEqual(attacks.map(a=>a.attackerId),lethal?['foe']:['foe','hero']);
 assert.equal(s.r.at('hero').status.dead,lethal);assert.equal(s.r.at('foe').hp,lethal?100:91);
 assert.equal(s.r.state.suspended,null);assert.equal(s.r.state.pendingDecisions.length,0);replay(s);
});
for(const rerollHit of [false,true])test(`OA nested reroll ${rerollHit?'hit':'miss'} restores Aimed parent exactly once`,()=>{
 const s=scenario('take',false,true);
 s.r.do({type:'UsePower',actorId:'hero',powerId:s.c.def.id});
 const oa=s.r.state.pendingDecisions.find(d=>d.kind==='opportunityAttack');assert.ok(oa);
 s.r.d20(1);s.r.do({type:'TakeOA',actorId:'foe',decisionId:oa.id});
 const d=s.r.state.pendingDecisions.find(d=>d.kind==='attackRoll');assert.ok(d?.kind==='attackRoll');assert.equal(s.r.at('foe').hp,100);
 const restored=runner(JSON.parse(JSON.stringify(s.r.state)));
 s.r.d20(rerollHit?10:1,10);restored.d20(rerollHit?10:1,10);s.r.die(10,5);restored.die(10,5);
 const cmd:Command={type:'Interrupt',actorId:'foe',decisionId:d.id,powerId:'pass44-oa-reroll'};
 s.r.do(cmd);restored.do(cmd);assert.deepEqual(restored.state,s.r.state);
 assert.deepEqual(s.r.log.map(e=>e.body).filter(e=>e.type==='AttackResolved').map(e=>e.attackerId),['foe','hero']);
 assert.equal(s.r.at('hero').hp,rerollHit?93:100);assert.equal(s.r.at('foe').hp,91);
 assert.equal(s.r.state.suspended,null);assert.equal(s.r.state.pendingDecisions.length,0);replay(s);
});
