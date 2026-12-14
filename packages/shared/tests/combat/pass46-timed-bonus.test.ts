// Reproduce from clone: TSX_TSCONFIG_PATH=rules-compiler/tsconfig.test.json
// node --import file:///C:/Users/15026/Documents/CoworkWorkspace/heroic-4e/node_modules/tsx/dist/loader.mjs --test packages/shared/tests/combat/pass46-timed-bonus.test.ts
// RED history (ignored local-data/pass46-timed-bonus): red-01.log = 8 pass,
// 12 fail, including a harness label error (natural 1 is autoMiss, not miss).
// red-02.log = 9 pass, 11 fail: ten missing-bonus assertions and one separate
// Channel Divinity pool failure. Expected numeric outcomes unchanged. Strict
// typecheck passes. Replay completes before final bonus assertions in all cases.
// Torm +3 stacking control passes without the +2 implementation; the separate
// +2-only positive test prevents that control from falsely certifying the bonus.
// Pool tests are now isolated in pass46-channel-pool-deferred.test.mts.
// Primal Wolf's separate beast-form knockdown rider is not certified here.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {evalPredicate} from '../../src/combat/modifiers.js';
import {buildTerrain} from '../../src/combat/geometry.js';
import {parseEffectText} from '../../src/combat/effectText.js';
import {compilePcPower,stageLinesFrom} from '../../src/combat/compilePcPower.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,mba,runner} from './harness.js';
import type {EncounterSetup} from '../../src/combat/types.js';

// Frozen before runtime fixes. Complete source rows are preserved byte-for-byte.
// Oracle: printed +2 applies to the CURRENT attack target, not caster bloodied
// state or activation-time state. 'Power' bonuses use highest; untyped adds to
// an independent power bonus. Next-turn duration includes that turn, then ends.
// Primal Wolf's Effect applies on hit OR miss and lasts through the encounter.
// These tests certify selected clauses, not every rider/keyword on whole cards.
const rows=readFileSync(new URL('./fixtures/pass46-timed-bonus.jsonl',import.meta.url),'utf8').trim().split('\n').map(l=>JSON.parse(l));
const MASTER='ID_FMP_POWER_8199',TORM='ID_FMP_POWER_3612',WOLF='ID_FMP_POWER_5055',WILD='ID_FMP_POWER_5032';
const abilities={str:18,con:14,dex:12,int:10,wis:18,cha:14};
function compile(id:string){
 const s=rows.find(r=>r.id===id).source,f=s.fields;
 return compilePcPower({id:s.id,name:s.name,level:s.level,usage:s.powerUsage,actionType:s.actionType,
 attackType:f['Attack Type'],rangeLine:f['Attack Type'],keywords:s.keywords,className:s.className,
 target:f.Target??null,attackLine:f.Attack??null,hitLine:f.Hit??null,missLine:f.Miss??null,effectLine:f.Effect??null,
 requirementLine:f.Requirement??null,specialLine:f.Special??null,...stageLinesFrom(f),computedAttackBonus:f.Attack?6:null,
 computedDamageExpression:null,targetDefense:null},{level:9,abilities,weaponDieExpr:'1d8'});
}
function scene(id:string){
 const c=compile(id),other=compile(id===MASTER?TORM:MASTER),wild=id===WOLF?compile(WILD):null;
 // Explicit test actor: stamped +6 attack, Wisdom 18. Not inferred character stats.
 // Zero-damage ordinary melee probe avoids changing target HP between observations.
 const basic=mba(6,'0',{id:'pass46-probe',hit:[]});
 const setup:EncounterSetup={seed:46,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false},autoPlayerReactions:true},combatants:[
 pc('hero',{initiativeBonus:30,level:9,abilities,maxHp:100,hp:100,actionPoints:1,powers:[c.def,other.def,basic,...(wild?[wild.def]:[])]}),
 monster('foe',{initiativeBonus:10,pos:{x:3,y:2,elev:0},maxHp:1000,hp:1000,defenses:{ac:10,fort:10,ref:10,will:10},powers:[]}),
 pc('ally',{initiativeBonus:-10,pos:{x:1,y:2,elev:0},maxHp:1000,hp:1000,powers:[]}),
 monster('other',{initiativeBonus:0,pos:{x:2,y:3,elev:0},maxHp:1000,hp:1000,defenses:{ac:10,fort:10,ref:10,will:10},powers:[]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();return {c,other,basic,wild,setup,r};
}
type Scene=ReturnType<typeof scene>;
function replay(s:Scene){
 const rep=replayEvents(s.setup,s.r.log,s.r.state.rngLog);
 const commands=s.r.log.map(e=>e.body).filter(e=>e.type==='CommandExecuted'||e.type==='CommandRejected');
 assert.deepEqual(rep.rejected,commands.flatMap((e,index)=>e.type==='CommandRejected'?[{index,command:e.command,reasons:e.reasons}]:[]));
 assert.deepEqual(rep.state,s.r.state);assert.equal(rep.rolls.used,rep.rolls.recorded);
}
function hp(s:Scene,id:string,value:number){s.r.do({type:'SetHp',actorId:'host',targetId:id,hp:value});}
function activate(s:Scene){s.r.do({type:'UsePower',actorId:'hero',powerId:s.c.def.id});}
function next(s:Scene){s.r.endTurn();s.r.untilTurn('hero');}
function leaveBeastForm(s:Scene){
 assert.ok(s.wild);s.r.do({type:'UsePower',actorId:'hero',powerId:s.wild.def.id,targetIds:['hero']});
 const move=s.r.state.pendingDecisions.find(d=>d.kind==='moveDestination');
 if(move?.kind==='moveDestination'){
  const here=move.candidates.find(c=>c.x===s.r.at('hero').pos.x&&c.y===s.r.at('hero').pos.y);
  assert.ok(here,'optional exit shift must allow staying put');
  s.r.do({type:'ChooseMoveDestination',actorId:'hero',decisionId:move.id,cell:here});
 }
 assert.equal(s.r.at('hero').conditions.some(c=>c.kind==='stance'&&c.data?.form==='form'),false);
}
function strike(s:Scene,target='foe'){
 s.r.d20(10);const e=s.r.do({type:'Attack',actorId:'hero',powerId:s.basic.id,targetIds:[target]}).map(e=>e.body).find(e=>e.type==='AttackResolved');
 assert.ok(e);assert.equal(e.natural,10);return e.total;
}
for(const id of [MASTER,TORM]){
 test(`${id}: whole source grants +2 against bloodied target and replays`,()=>{
  const s=scene(id);hp(s,'foe',500);activate(s);const total=strike(s);replay(s);assert.equal(total,18);
 });
 test(`${id}: bloodied caster does not grant bonus against healthy target`,()=>{
  const s=scene(id);hp(s,'hero',50);activate(s);const total=strike(s);replay(s);assert.equal(total,16);
 });
 test(`${id}: newly bloodied target gains bonus, restored target loses it within duration`,()=>{
  const s=scene(id);activate(s);hp(s,'foe',500);const bloodied=strike(s);
  s.r.do({type:'SpendActionPoint',actorId:'hero'});hp(s,'foe',501);const healthy=strike(s);replay(s);
  assert.deepEqual([bloodied,healthy],[18,16]);
 });
 test(`${id}: other healthy enemy does not inherit bloodied enemy bonus`,()=>{
  const s=scene(id);hp(s,'foe',500);activate(s);const total=strike(s,'other');replay(s);assert.equal(total,16);
 });
 test(`${id}: remains through next turn and expires after it`,()=>{
  const s=scene(id);hp(s,'foe',500);activate(s);next(s);const active=strike(s);next(s);const expired=strike(s);replay(s);
  assert.deepEqual([active,expired],[18,16]);
 });
 test(`${id}: preserves encounter expenditure and rejected reuse in replay`,()=>{
  const s=scene(id);activate(s);next(s);const result=s.r.tryDo({type:'UsePower',actorId:'hero',powerId:s.c.def.id});replay(s);
  assert.equal(result.legality.legal,false);
 });
 test(`${id}: printed bonus type with independent +3 power bonus`,()=>{
  const s=scene(id);hp(s,'foe',500);activate(s);
  s.r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'hero',label:'Independent calibration bonus',effect:{kind:'attackBonus',value:3,bonusType:'power',duration:'encounter',who:'target'}});
  const total=strike(s);replay(s);assert.equal(total,id===MASTER?21:19);
 });
}
function wolf(hit:boolean){
 const s=scene(WOLF);
 // Beast form is established by the retained source power and a recorded player command.
 assert.ok(s.wild);s.r.do({type:'UsePower',actorId:'hero',powerId:s.wild.def.id,targetIds:['hero']});
 s.r.d20(hit?10:1);s.r.die(8,2,4);
 const events=s.r.do({type:'Attack',actorId:'hero',powerId:s.c.def.id,targetIds:['foe']});
 const attack=events.map(e=>e.body).find(e=>e.type==='AttackResolved');assert.ok(attack);
 assert.equal(attack.outcome,hit?'hit':'autoMiss');assert.equal(s.r.at('foe').hp,hit?990:995);
 assert.ok(s.r.at('foe').conditions.some(c=>c.kind==='prone'));
 assert.equal(s.r.at('hero').powers.find(p=>p.def.id===s.c.def.id)?.expended,true);
 next(s);leaveBeastForm(s);return s;
}
for(const hit of [true,false])for(const prone of [true,false])test(`Primal Wolf whole ${hit?'hit':'miss'}: later ${prone?'prone':'standing'} target`,()=>{
 const s=wolf(hit);
 if(prone)s.r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'other',effect:{kind:'condition',condition:'prone',duration:'encounter'}});
 const total=strike(s,'other');replay(s);
 // Adjacent melee vs prone has ordinary +2 combat advantage, plus printed +2.
 assert.equal(total,prone?20:16);
});
test('Primal Wolf encounter bonus persists beyond next turn then ends with encounter',()=>{
 const s=wolf(false);next(s);next(s);
 s.r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'other',effect:{kind:'condition',condition:'prone',duration:'encounter'}});
 const active=strike(s,'other');s.r.do({type:'EndEncounter',actorId:'host',outcome:'manual'});
 const leftover=s.r.at('hero').conditions.filter(c=>c.sourceLabel===s.c.def.name);
 replay(s);assert.equal(active,20);assert.deepEqual(leftover,[]);
});

// Source-shaped exclusions: these add unresolved recipient, geometry, form or
// compound target qualifiers. They must never become the simpler self bonus.
for(const text of [
 'You gain a +2 bonus to attack rolls against bloodied creatures adjacent to an ally until the end of your next turn.',
 'While within 5 squares of the altar, you gain a +2 power bonus to attack rolls against bloodied creatures until the end of your next turn.',
 'You gain a +2 bonus to attack rolls against bloodied or prone creatures until the end of your next turn.',
])test(`qualified target bonus is not flattened: ${text}`,()=>{
 const parsed=parseEffectText(text,{who:'effect',sourceLabel:'Pass46 excluded wording'});
 assert.ok(parsed.notAutomated.length>0);
 assert.equal(parsed.effects.filter(e=>e.kind==='attackBonus'||(e.kind==='modifier'&&e.modifier.applies==='attack')).length,0);
});
// Coverage batch 4: three of the exclusions now read WHOLE — the qualifier is kept, never flattened: the user and the
// allies within 10 (the within-N who grammar took "you and" as the allies alone), the form's own clock, and the clock
// list (batch 2). Each is the +2 against bloodied creatures only.
for(const [text,who,duration] of [
 ['You and each ally within 10 squares of you gain a +2 power bonus to attack rolls against bloodied enemies until the end of your next turn.','eachAllyOrSelfWithin10','eont'],
 ['While you are in this form, you gain a +2 power bonus to attack rolls against bloodied creatures.','self','stance'],
 ['You gain a +2 bonus to attack rolls against bloodied creatures until the end of your next turn or until you move.','self',{kind:'untilEvent',event:'moves',who:'owner',also:'eont'}],
] as const)test(`qualified target bonus reads whole: ${text}`,()=>{
 const parsed=parseEffectText(text,{who:'effect',sourceLabel:'Pass46 excluded wording'});
 assert.deepEqual(parsed.notAutomated,[]);
 const mods=parsed.effects.filter(e=>e.kind==='attackBonus'||(e.kind==='modifier'&&e.modifier.applies==='attack'));
 assert.equal(mods.length,1);
 const m=mods[0];assert.ok(m.kind==='modifier');
 assert.equal(m.who,who);assert.deepEqual(m.duration,duration);
 const parts=m.modifier.predicate?.kind==='and'?m.modifier.predicate.all:[m.modifier.predicate];
 assert.ok(parts.some(p=>p?.kind==='target.isBloodied'),'the bloodied qualifier is kept');
});

for(const id of [MASTER,TORM])test(`${id}: creature versus enemy wording on a bloodied ally`,()=>{
 const s=scene(id);hp(s,'ally',500);activate(s);const total=strike(s,'ally');replay(s);
 assert.equal(total,id===MASTER?18:16);
});


test('Torm full source never grants enemy-only bonus against bloodied self',()=>{
 const s=scene(TORM);hp(s,'hero',50);activate(s);
 const effect=s.c.def.effect.find(e=>e.kind==='modifier');assert.ok(effect?.kind==='modifier');
 const actor=s.r.at('hero');assert.ok(effect.modifier.predicate);
 assert.equal(evalPredicate(effect.modifier.predicate,{state:s.r.state,terrain:buildTerrain(s.setup.battlefield),attacker:actor,target:actor,
 power:s.basic,attackKind:'melee',weapon:actor.weapon??null,charging:false,isOpportunityAttack:false,ca:false,flanking:false}).applies,false);
 // Ordinary melee self-targeting is independently rejected by existing reach rules.
 const rejected=s.r.tryDo({type:'Attack',actorId:'hero',powerId:s.basic.id,targetIds:['hero']});
 assert.equal(rejected.legality.legal,false);replay(s);
});
