import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compilePcPower} from '../../src/combat/compilePcPower.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,runner,longsword,greataxe} from './harness.js';
import type {AbilityKey,Effect} from '../../src/combat/types.js';
const words:Record<AbilityKey,string>={str:'Strength',con:'Constitution',dex:'Dexterity',int:'Intelligence',wis:'Wisdom',cha:'Charisma'};
function compiled(missLine:string,ability:AbilityKey='str',score=18,weapon=longsword){
 const abilities={str:18,con:10,dex:10,int:10,wis:10,cha:10};abilities[ability]=score;
 const c=compilePcPower({id:'generic-miss',name:'Generic miss alternative',level:1,usage:'At-Will',actionType:'Standard action',
  attackType:'Melee',rangeLine:'Melee weapon',keywords:['Martial','Weapon'],className:'Fighter',target:'One creature',
  attackLine:'Strength vs. AC',hitLine:'1[W] + Strength modifier damage.',missLine,effectLine:null,
  computedAttackBonus:Math.floor((abilities.str-10)/2)+(weapon.twoHanded?2:3),computedDamageExpression:null,targetDefense:'AC'},
  {level:1,abilities,weaponDieExpr:weapon.dieExpr});return {c,abilities};
}
function damage(missLine:string,ability:AbilityKey,score:number,twoHanded:boolean){
 const weapon=twoHanded?greataxe:longsword,{c,abilities}=compiled(missLine,ability,score,weapon);
 const setup:any={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false},autoPlayerReactions:true},combatants:[
  pc('hero',{initiativeBonus:30,abilities,weapon,powers:[c.def],...(!twoHanded?{offHand:{name:'Shield',shield:true,dieExpr:'',groups:[],properties:[]}}:{})}),
  monster('foe',{pos:{x:3,y:2,elev:0},maxHp:100,defenses:{ac:10,fort:10,ref:10,will:10},powers:[]}),
 ]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(1);
 r.do({type:'Attack',actorId:'hero',powerId:c.def.id,targetIds:['foe']});
 const replay=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);assert.deepEqual(replay.rejected,[]);
 return {amount:100-r.at('foe').hp,c};
}
for(const ability of Object.keys(words) as AbilityKey[])for(const score of [18,20])for(const twoHanded of [false,true]){
 const word=words[ability],modifier=(score-10)/2;
 test(`generic miss alternative: ${word} ${score}, ${twoHanded?'two':'one'} handed`,()=>{
  const miss=`Half ${word} modifier damage. If you're wielding a two-handed weapon, you deal damage equal to your ${word} modifier.`;
  const {amount,c}=damage(miss,ability,score,twoHanded);
  assert.deepEqual(c.notAutomated,[]);
  assert.equal(amount,twoHanded?modifier:Math.floor(modifier/2));
 });
}
test('miss alternative uses one conditional with mutually exclusive branches',()=>{
 const {c}=compiled("Half Strength modifier damage. If you're wielding a two-handed weapon, you deal damage equal to your Strength modifier.");
 assert.equal(c.def.miss?.length,1);
 const branch=c.def.miss![0] as Extract<Effect,{kind:'when'}>;
 assert.equal(branch.kind,'when');assert.deepEqual(branch.predicate,{kind:'self.wielding',what:'twoHanded'});
 assert.equal(branch.then.length,1);assert.equal(branch.else?.length,1);
});
test('explicit additional damage stays additive',()=>{
 const miss="Half Strength modifier damage. If you're wielding a two-handed weapon, you deal extra damage equal to your Strength modifier.";
 assert.equal(damage(miss,'str',18,true).amount,6);
 assert.equal(damage(miss,'str',18,false).amount,2);
});
test('a different ability in the conditional is not silently treated as a replacement',()=>{
 const {c}=compiled("Half Strength modifier damage. If you're wielding a two-handed weapon, you deal damage equal to your Dexterity modifier.");
 assert.equal(c.def.miss?.[0].kind,'damage');
});
test('unknown conditional qualifier stays diagnostic instead of becoming an unconditional alternative',()=>{
 const {c}=compiled("Half Strength modifier damage. If you're wielding a two-handed weapon while in moonlight, you deal damage equal to your Strength modifier.");
 assert.ok(c.notAutomated.length>0);
 assert.equal(c.def.miss?.[0].kind,'damage');
});
test('ordinary half-ability miss without an alternative is unchanged',()=>{
 assert.equal(damage('Half Strength modifier damage.','str',20,true).amount,2);
});
// Boundary checks: damage cannot heal a target when the named modifier is nonpositive.
for(const score of [8,10])for(const twoHanded of [false,true])test(`nonpositive Strength ${score}, ${twoHanded?'two':'one'} handed`,()=>{
 const miss="Half Strength modifier damage. If you're wielding a two-handed weapon, you deal damage equal to your Strength modifier.";
 assert.equal(damage(miss,'str',score,twoHanded).amount,0);
});
