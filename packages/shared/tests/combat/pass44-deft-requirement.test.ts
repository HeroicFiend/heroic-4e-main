import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compilePcPower,requirementPredicate} from '../../src/combat/compilePcPower.js';
import {requirementPredicate as fallback} from '../../src/combat/engine/attack.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,runner,dagger,longsword,longbow} from './harness.js';
import type {EncounterSetup,WeaponInfo,AttackOptions} from '../../src/combat/types.js';
const rows=JSON.parse(readFileSync(new URL('./fixtures/completion-probe-sources.json',import.meta.url),'utf8'));
const row=rows.find((x:any)=>x.id==='ID_FMP_POWER_971'), source=row.source, f=source.fields;
const abilities={str:10,con:10,dex:18,int:10,wis:10,cha:10};
const crossbow:WeaponInfo={name:'Crossbow',dieExpr:'1d8',groups:['crossbow'],properties:['load minor'],ranged:{normal:15,long:30},twoHanded:true};
const sling:WeaponInfo={name:'Sling',dieExpr:'1d6',groups:['sling'],properties:['load free'],ranged:{normal:10,long:20}};
function compiled(ranged=false){return compilePcPower({id:'pass44-deft',name:source.name,level:1,usage:f['Power Usage'],actionType:f['Action Type'],
 attackType:ranged?'Ranged weapon':'Melee weapon',rangeLine:ranged?'Ranged weapon':'Melee weapon',keywords:source.keywords,className:source.className,
 target:f.Target,attackLine:f.Attack,hitLine:f.Hit,missLine:null,effectLine:null,specialLine:f.Special,requirementLine:f.Requirement,
 computedAttackBonus:7,computedDamageExpression:'1d4+4',targetDefense:'ac'}, {level:1,abilities,weaponDieExpr:'1d4'});}
function scenario(weapon:WeaponInfo,ranged=false,offHand?:WeaponInfo){
 const c=compiled(ranged); const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false},autoPlayerReactions:false},combatants:[
 pc('pass44-deft-hero',{controller:'player:pass44-deft',initiativeBonus:30,abilities,weapon,offHand,powers:[c.def],pos:{x:3,y:3,elev:0}}),
 monster('pass44-deft-foe',{initiativeBonus:0,pos:{x:ranged?7:4,y:3,elev:0},maxHp:100,defenses:{ac:10,fort:10,ref:10,will:10},powers:[]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();return {c,setup,r};
}
function use(s:ReturnType<typeof scenario>,options?:AttackOptions){return s.r.tryDo({type:'Attack',actorId:'pass44-deft-hero',powerId:s.c.def.id,targetIds:['pass44-deft-foe'],...(options?{options}:{})});}
function replay(s:ReturnType<typeof scenario>){const x=replayEvents(s.setup,s.r.log,s.r.state.rngLog);assert.deepEqual(x.state,s.r.state);assert.equal(x.rolls.used,x.rolls.recorded);
 const commands=s.r.log.map(e=>e.body).filter(e=>e.type==='CommandExecuted'||e.type==='CommandRejected');
 assert.deepEqual(x.rejected,commands.flatMap((e,index)=>e.type==='CommandRejected'?[{index,command:e.command,reasons:e.reasons}]:[]));}
const alternatives={kind:'or',any:[{kind:'self.wielding',what:'crossbow'},{kind:'self.wielding',what:'lightBlade'},{kind:'self.wielding',what:'sling'}]};
test('pass44-deft frozen source produces complete OR in compiler and legacy fallback',()=>{
 assert.equal(row.sourceHash,'c31b0564fe6c92eac500e5126c5e5c489cde7c72f7b5a04ba70098a646728882');
 assert.deepEqual(requirementPredicate(f.Requirement),alternatives);
 const {requires,...legacy}=compiled().def;assert.deepEqual(fallback(legacy),alternatives);
});
for(const [weapon,ranged,legal] of [[dagger,false,true],[crossbow,true,true],[sling,true,true],[longbow,true,false],[longsword,false,false]] as const){
 test(`pass44-deft source weapon ${weapon.name} legality and replay`,()=>{
  const s=scenario(weapon,ranged);s.r.d20(15).die(4,2);assert.equal(use(s).legality.legal,legal);
  if(legal){const move=s.r.state.pendingDecisions.find(d=>d.kind==='moveDestination');assert.ok(move&&move.kind==='moveDestination');assert.equal(move.squares,2);assert.equal(move.mode,'move');
   assert.equal(s.r.log.filter(e=>e.body.type==='AttackResolved').length,0);
   s.r.do({type:'ChooseMoveDestination',actorId:'pass44-deft-hero',decisionId:move.id,cell:{x:4,y:4}});
   assert.deepEqual(s.r.at('pass44-deft-hero').pos,{x:4,y:4,elev:0});
   assert.equal(s.r.log.filter(e=>e.body.type==='AttackResolved').length,1);assert.equal(s.r.at('pass44-deft-foe').hp,94);
   assert.equal(use(s).legality.legal,false,'standard action spent');
  }else{assert.equal(s.r.state.pendingDecisions.length,0);assert.equal(s.r.at('pass44-deft-foe').hp,100);}
  replay(s);
 });
}
test('pass44-deft selected weapon is checked, not any equipped alternative',()=>{
 const s=scenario(dagger,false,longsword);assert.equal(use(s,{weapon:'offHand'}).legality.legal,false);replay(s);
 const t=scenario(longsword,false,dagger);assert.equal(use(t,{weapon:'offHand'}).legality.legal,true);replay(t);
});
test('pass44-deft two-way bow OR crossbow is generic; conjunction stays AND',()=>{
 assert.deepEqual(requirementPredicate('You must be wielding a bow or a crossbow.'),{kind:'or',any:[{kind:'self.wielding',what:'bow'},{kind:'self.wielding',what:'crossbow'}]});
 assert.deepEqual(requirementPredicate('You must be wielding a light blade and a crossbow.'),{kind:'and',all:[{kind:'self.wielding',what:'lightBlade'},{kind:'self.wielding',what:'crossbow'}]});
 assert.deepEqual(requirementPredicate('You must be wielding two melee weapons.'),{kind:'self.wielding',what:'offhand'});
});
for(const line of ['You must be wielding a bow or a mystery weapon.','You must be wielding a bow or a crossbow while bloodied.','You must be wielding a bow, a crossbow. or a sling.']){
 test(`pass44-deft partial alternative never silently accepted: ${line}`,()=>{
  assert.deepEqual(requirementPredicate(line),{kind:'manual',label:line});
  const {requires,...legacy}=compiled().def;assert.deepEqual(fallback({...legacy,requirement:line}),{kind:'manual',label:line});
 });
}
test('pass44-deft weapon-count alternative retains both source branches without entering named-weapon grammar',()=>{
 const line='You must be wielding two melee weapons or a ranged weapon.';
 // The old offhand-only AST dropped the printed ranged alternative (live
 // Twin Strike bug). Preserve the original parser-boundary intent, but require
 // the complete mode-specific OR; weapon identity is also checked at use time.
 const expected={kind:'or',any:[
  {kind:'and',all:[{kind:'attackType',any:['melee']},{kind:'self.wielding',what:'offhand'}]},
  {kind:'attackType',any:['ranged']},
 ]};
 assert.deepEqual(requirementPredicate(line),expected);
 const {requires,...legacy}=compiled().def;assert.deepEqual(fallback({...legacy,requirement:line}),expected);
 for(const textFallback of [false,true]) for(const row of [
  {weapon:longbow,ranged:true,offHand:undefined,legal:true},
  {weapon:longsword,ranged:false,offHand:dagger,legal:true},
  {weapon:longsword,ranged:false,offHand:undefined,legal:false},
  {weapon:longsword,ranged:false,offHand:{...dagger,shield:true},legal:false},
  {weapon:longsword,ranged:true,offHand:dagger,legal:false},
 ]){
  const s=scenario(row.weapon,row.ranged,row.offHand);
  const def=s.r.at('pass44-deft-hero').powers[0].def;
  def.requirement=line;
  if(textFallback)delete def.requires;else def.requires=requirementPredicate(line)!;
  const cmd={type:'Attack' as const,actorId:'pass44-deft-hero',powerId:def.id,targetIds:['pass44-deft-foe']};
  assert.equal(s.r.check(cmd).legal,row.legal,JSON.stringify({textFallback,...row}));
  if(!row.legal){const before=JSON.stringify({actors:s.r.state.combatants,rng:s.r.state.rngLog});assert.equal(s.r.tryDo(cmd).legality.legal,false);assert.equal(JSON.stringify({actors:s.r.state.combatants,rng:s.r.state.rngLog}),before);}
 }
});