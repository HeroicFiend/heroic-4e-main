import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolveNamedEffectBonuses,resolveTypedBonuses} from '../../src/rules/bonusStacking.js';
import {parseEffectText} from '../../src/combat/effectText.js';
import {defenseWithTerms} from '../../src/combat/modifiers.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,power,runner} from './harness.js';
import type {Effect,EncounterSetup,ModifierType} from '../../src/combat/types.js';
for(const type of ['power','racial','shield','item','feat','enhancement','untyped'] as const)for(const stat of ['attack rolls','all defenses'])test(`printed ${type} bonus to ${stat}`,()=>{
 const c=parseEffectText(`You gain a +2 ${type==='untyped'?'':type+' '}bonus to ${stat} until the end of your next turn.`,{who:'effect'});assert.deepEqual(c.notAutomated,[]);const e=c.effects[0];assert.ok(e?.kind==='attackBonus'||e?.kind==='defenseBonus');assert.equal(e.bonusType??'power',type);
});
test('conditional power defense bonus keeps its type',()=>{
 const e=parseEffectText('You gain a +2 power bonus to all defenses while you are bloodied until the end of your next turn.',{who:'effect'}).effects[0];assert.equal(e?.kind,'modifier');if(e?.kind==='modifier')assert.equal(e.modifier.type,'power');
});
test('raw additive feature contributions remain additive until resolved as applied effects',()=>{
 const raw=[{value:1,type:'untyped' as const,source:'Battlerager Vigor',conditional:null},{value:1,type:'untyped' as const,source:'Battlerager Vigor',conditional:null}];assert.equal(resolveTypedBonuses(raw).total,2);assert.equal(resolveNamedEffectBonuses(raw).total,2);assert.equal(resolveNamedEffectBonuses(raw.map(b=>({...b,stackingKey:b.source}))).total,1);
});
const cases:Array<{name:string;bonuses:Array<[string,number,ModifierType]>;expected:number}>=[
 {name:'same typed bonuses use highest',bonuses:[['A',2,'power'],['B',3,'power']],expected:3},
 {name:'different typed bonuses add',bonuses:[['A',2,'power'],['B',3,'racial']],expected:5},
 {name:'different untyped sources add',bonuses:[['A',2,'untyped'],['B',3,'untyped']],expected:5},
 {name:'same untyped named element uses highest',bonuses:[['Same Power',2,'untyped'],['same power',3,'untyped']],expected:3},
 {name:'distinct penalties add',bonuses:[['A',-2,'power'],['B',-3,'power']],expected:-5},
 {name:'repeated penalty uses worst',bonuses:[['Same Power',-2,'untyped'],['Same Power',-3,'untyped']],expected:-3},
];
for(const c of cases)for(const stat of ['attack','defense'] as const)test(`${stat}: ${c.name}`,()=>{
 const p=power({id:'strike',name:'Strike',attack:{vs:'ac',bonus:10,kind:'ranged'},area:{kind:'ranged',range:10},hit:[{kind:'damage',damage:{flat:5,type:[]}}]});const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30,powers:[p],pos:{x:3,y:3,elev:0}}),monster('foe',{initiativeBonus:10,maxHp:100,pos:{x:6,y:3,elev:0}})]};const r=runner(createEncounter(structuredClone(s)));r.start();
 for(const [label,value,bonusType] of c.bonuses){const effect:Effect=stat==='defense'?{kind:'defenseBonus',value,bonusType,which:'all',duration:'encounter',who:'target'}:value<0?{kind:'attackPenalty',value,duration:'encounter',who:'target'}:{kind:'attackBonus',value,bonusType,duration:'encounter',who:'target'};r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'hero',effect,label});}
 if(stat==='defense')assert.equal(defenseWithTerms(r.at('hero'),'ac',[]).value,r.at('hero').defenses.ac+c.expected);
 else {r.d20(10);r.do({type:'UsePower',actorId:'hero',powerId:p.id,targetIds:['foe']});const event=r.log.find(e=>e.body.type==='AttackResolved')!.body;assert.equal(event.type,'AttackResolved');if(event.type==='AttackResolved')assert.equal(event.total,20+c.expected);}
 const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});
test('ending strongest repeated bonus exposes the still-active weaker effect',()=>{
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30}),monster('foe')]};const r=runner(createEncounter(s));r.start();for(const value of [2,4])r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'hero',label:'Same Blessing',effect:{kind:'defenseBonus',value,bonusType:'untyped',which:'all',duration:'encounter',who:'target'}});const base=r.at('hero').defenses.ac;assert.equal(defenseWithTerms(r.at('hero'),'ac',[]).value,base+4);const high=r.at('hero').conditions.find(c=>c.kind==='defenseBonus'&&c.data?.value===4)!;r.do({type:'RemoveCondition',actorId:'host',targetId:'hero',effectId:high.id});assert.equal(defenseWithTerms(r.at('hero'),'ac',[]).value,base+2);
});
