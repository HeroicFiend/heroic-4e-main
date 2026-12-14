import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileItem} from '../../src/combat/compileItemPower.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,power,runner,longsword} from './harness.js';
// Source: frozen local ID_FMP_MAGIC_ITEM_2156; Critical Hit glossary158 RC216/PHB278.
// Full actual builder consumer and source hashes: rules-compiler/pass47-gear-*.
const compile=(text:string)=>compileItem({id:'pass47-gear',name:'Generic source weapon',fields:{Property:text}},{level:12,abilities:{str:18,con:14,dex:14,int:10,wis:12,cha:10}});
const exact='This weapon scores critical hits on a 19 or 20.';
test('pass47 exact weapon property is item-local and leaves separate unknown text visible',()=>{
 const c=compile(exact+' The moon chooses your destiny.');assert.equal(c.critRange,19);assert.ok(c.notAutomated.some(x=>x.includes('moon')));assert.ok(!c.property?.modifiers.length);
});
for(const tail of [' against bloodied targets.',' and knocks the target prone.'])test('pass47 qualifier is not erased: '+tail,()=>{const c=compile(exact.slice(0,-1)+tail);assert.equal(c.critRange,undefined);assert.ok(c.notAutomated.length);});
test('pass47 noncontiguous 18 or20 is not a threshold19/18',()=>assert.equal(compile('This weapon scores critical hits on a 18 or 20.').critRange,undefined));
for(const [hand,nat,ac,expected] of [['main',19,10,'crit'],['offHand',19,10,'hit'],['main',19,100,'miss'],['main',20,100,'hit'],['main',1,10,'autoMiss']] as const){
 test(`pass47 selected same-name weapon ${hand} roll${nat} AC${ac} ${expected} with replay`,()=>{
  const c=compile(exact);const p=power({id:'pass47-strike',name:'Source threshold control',keywords:['weapon'],attack:{kind:'melee',vs:'ac',bonus:5,weapon:true},hit:[{kind:'damage',damage:{weaponDice:1,type:[]}}]});
  const setup={seed:47,options:{mode: 'delve' as const},battlefield:arena(),combatants:[pc('hero',{initiativeBonus:30,pos:{x:3,y:3,elev:0},powers:[p],weapon:{...longsword,critRange:c.critRange},offHand:{...longsword},features:['offHandWeapon:one-handed']}),monster('foe',{initiativeBonus:-20,pos:{x:4,y:3,elev:0},maxHp:500,hp:500,defenses:{ac,fort:ac,ref:ac,will:ac}})]};
  const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(nat).die(8,2);r.do({type:'Attack',actorId:'hero',powerId:p.id,targetIds:['foe'],options:{weapon:hand}});
  const a=r.log.map(x=>x.body).find(x=>x.type==='AttackResolved');assert.ok(a&&a.type==='AttackResolved');assert.equal(a.outcome,expected);
  const replay=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);assert.deepEqual(replay.rejected,[]);assert.equal(replay.rolls.used,replay.rolls.recorded);
 });
}

for(const weaponAttack of [false,true])test(`pass47 resolved dice item usage weapon=${weaponAttack}`,()=>{
 const p=power({id:'pass47-resolved',name:'Resolved-dice usage control',keywords:weaponAttack?['weapon']:[],area:{kind:'melee',reach:1},attack:{kind:'melee',vs:'ac',bonus:30,...(weaponAttack?{weapon:true}:{})},hit:[{kind:'damage',damage:{dice:'1d8+7',type:[]}}]});
 const setup={seed:47,options:{mode:'delve' as const},battlefield:arena(),combatants:[pc('hero',{initiativeBonus:30,pos:{x:3,y:3,elev:0},powers:[p],weapon:{...longsword,enhancement:3,critDieExpr:'3d6'}}),monster('foe',{initiativeBonus:-20,pos:{x:4,y:3,elev:0},maxHp:500,hp:500,defenses:{ac:10,fort:10,ref:10,will:10}})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(20).die(6,1,1,1);r.do({type:'Attack',actorId:'hero',powerId:p.id,targetIds:['foe']});assert.equal(500-r.at('foe').hp,weaponAttack?18:15);
 assert.equal(r.log.filter(x=>x.body.type==='RollMade'&&x.body.kind==='critDice').length,weaponAttack?1:0);
 const replay=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);assert.deepEqual(replay.rejected,[]);assert.equal(replay.rolls.used,replay.rolls.recorded);
});

for(const nat of [19,20])test(`pass47 defense interrupt rejudges critical natural${nat}`,()=>{
 const p=power({id:'pass47-interrupt',name:'Critical defense control',keywords:['weapon'],attack:{kind:'melee',vs:'ac',bonus:0,weapon:true},hit:[{kind:'damage',damage:{dice:'1d8',type:[]}}]});
 const setup={seed:47,options:{mode:'delve' as const,autoPlayerReactions:false},battlefield:arena(),combatants:[pc('hero',{initiativeBonus:30,pos:{x:3,y:3,elev:0},powers:[p],weapon:{...longsword,critRange:19}}),pc('foe',{side:'enemy',controller:'host',initiativeBonus:-20,pos:{x:4,y:3,elev:0},maxHp:500,defenses:{ac:19,fort:19,ref:19,will:19},triggers:[{when:'hit' as const,who:'enemy' as const,actionCost:'immediateInterrupt' as const,label:'Shield',interruptEffect:'none' as const,then:{effects:[{kind:'defenseBonus' as const,value:4,which:['ac' as const],duration:'eont' as const,who:'self' as const}]}}]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(nat).die(8,2);r.do({type:'Attack',actorId:'hero',powerId:p.id,targetIds:['foe']});const opened=r.log.map(x=>x.body).find(x=>x.type==='DecisionOpened');assert.ok(opened&&opened.type==='DecisionOpened');r.do({type:'Interrupt',actorId:'foe',decisionId:opened.decision.id,powerId:'Shield'});const a=r.log.map(x=>x.body).find(x=>x.type==='AttackResolved');assert.ok(a&&a.type==='AttackResolved');assert.equal(a.outcome,nat===20?'hit':'miss');assert.equal(500-r.at('foe').hp,nat===20?2:0);
 const replay=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);assert.deepEqual(replay.rejected,[]);assert.equal(replay.rolls.used,replay.rolls.recorded);
});
