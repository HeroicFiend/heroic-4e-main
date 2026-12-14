import {test as run} from 'node:test';
import assert from 'node:assert/strict';
import {arena,pc,monster,power,runner,ev} from './harness.js';
import {replayEvents} from '../../src/combat/replay.js';
import {createEncounter} from '../../src/combat/setup.js';
import {compilePcPower} from '../../src/combat/compilePcPower.js';
import {parseEffectText} from '../../src/combat/effectText.js';

// Patched production snapshot 2026-09-08, ID_FMP_POWER_5992.
// Independent expectations: enemy close/area attack, immediate reaction,
// shift the user their speed, encounter usage. No per-ID engine handling.
const compiled = compilePcPower({
 id:'ID_FMP_POWER_5992',name:'Into the Fire',usage:'Encounter',
 actionType:'Immediate Reaction',attackType:'Personal',rangeLine:'Personal',
 keywords:[],className:'Wyrm-Hunter',level:12,target:null,attackLine:null,
 hitLine:null,missLine:null,effectLine:'You shift a number of squares equal to your speed.',
 triggerLine:'An enemy targets you with a close or area attack.',
 computedAttackBonus:null,computedDamageExpression:null,targetDefense:null,
}, {level:12,abilities:{str:18,con:16,dex:14,int:12,wis:10,cha:8}});
const fire={id:compiled.def.id,def:compiled.def};
run('complete source compiles through the normal shared compiler',()=>{
 assert.deepEqual(compiled.notAutomated,[]);
 assert.equal(fire.def.action,'immediateReaction');
 assert.equal(fire.def.usage.kind,'encounter');
 assert.deepEqual(fire.def.effect,[{kind:'shift',who:'self',squares:'speed'}]);
 assert.deepEqual(fire.def.trigger?.then.effects,fire.def.effect);
});
const pos=(r:any,id='hero')=>({x:r.at(id).pos.x,y:r.at(id).pos.y});
function fixture(def:any,{speed=6,kind='close',friendly=false,targetHero=true}:any={}){
 const strike=power({id:'strike',name:'Probe attack',area:kind==='close'?{kind:'closeBurst',size:3}:kind==='area'?{kind:'areaBurst',size:1,within:10}:kind==='melee'?{kind:'melee',reach:10}:{kind:'ranged',range:10},targets:{count:'one',filter:'creature'},attack:{vs:'ac',bonus:20,kind},hit:[{kind:'damage',damage:{flat:7,type:[]}}]});
 const setup:any={seed:42,battlefield:arena(24,24),combatants:[pc('hero',{controller:'player:u',level:20,maxHp:200,initiativeBonus:30,pos:{x:8,y:8,elev:0},speed,powers:[def]}),monster('foe',{side:friendly?'party':'enemy',initiativeBonus:20,maxHp:200,pos:{x:8,y:10,elev:0},powers:[strike]}),pc('ally',{initiativeBonus:10,pos:{x:9,y:8,elev:0},maxHp:200}),monster('sentinel',{initiativeBonus:0,pos:{x:20,y:20,elev:0}})],options:{mode:'delve',exploration:false,autoRolls:{saves:true,deathSaves:true,recharge:true,initiative:false},knockOutPolicy:'kill',reactionWindowMs:0,autoPlayerReactions:false}};
 const r=runner(createEncounter(structuredClone(setup)));r.start();
 return {r,setup,attack:{type:'Attack',actorId:'foe',powerId:'strike',...(kind==='area'?{origin:{x:8,y:8}}:{}),targetIds:[targetHero?'hero':'ally']} as any};
}
function replayCheck(r:any,setup:any){const rep=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(rep.state,r.state);assert.equal(rep.rejected.length,0);assert.equal(rep.rolls.used,rep.rolls.recorded);}

for(const kind of ['close','area','melee','ranged'])for(const natural of [1,15])run(`Into the Fire: ${kind} attack, ${natural===1?'miss':'hit'}`,()=>{
 const {r,setup,attack}=fixture(fire.def,{kind});r.endTurn();r.d20(natural);r.do(attack);
 const d=r.state.pendingDecisions.find((x:any)=>x.kind==='reaction'&&x.forId==='hero');
 if(['melee','ranged'].includes(kind)){assert.equal(d,undefined);assert.deepEqual(pos(r),{x:8,y:8});return;}
 assert.ok(d,'Eligible reaction offered');assert.equal(r.at('hero').hp,natural===1?200:193,'Reaction follows damage');
 r.do({type:'React',actorId:'hero',decisionId:d.id,powerId:fire.id});
 const move=r.state.pendingDecisions.find(x=>x.kind==='moveDestination');assert.ok(move);assert.equal(move.forId,'hero');assert.equal(move.squares,6);assert.equal(move.mode,'shift');
 r.do({type:'ChooseMoveDestination',actorId:'hero',decisionId:move.id,cell:{x:9,y:9}});
 assert.deepEqual(pos(r),{x:9,y:9});assert.deepEqual(pos(r,'foe'),{x:8,y:10});assert.deepEqual(pos(r,'ally'),{x:9,y:8});
 assert.equal(r.at('hero').hp,natural===1?200:193,'Shift causes no extra damage');assert.equal(r.at('hero').actions.immediateUsedRound,r.state.round);
 replayCheck(r,setup);
});
for(const spec of [{friendly:true},{targetHero:false}])run('Into the Fire excludes '+JSON.stringify(spec),()=>{const {r,attack}=fixture(fire.def,spec);r.endTurn();r.d20(15);r.do(attack);assert.equal(r.state.pendingDecisions.some((d:any)=>d.kind==='reaction'&&d.forId==='hero'),false);});
for(const speed of [3,9])run(`Into the Fire binds current speed ${speed} and can be declined`,()=>{const {r,attack}=fixture(fire.def,{speed});r.endTurn();r.d20(15);r.do(attack);const d=r.state.pendingDecisions.find((d:any)=>d.kind==='reaction'&&d.forId==='hero');assert.ok(d);r.do({type:'ResolveDecision',actorId:'hero',decisionId:d.id,choice:'default'});assert.deepEqual(pos(r),{x:8,y:8});assert.equal(r.at('hero').actions.immediateUsedRound,null);});


run('two target attacks wait for the reaction and its two movement choices',()=>{
 const def=structuredClone(fire.def);
 def.trigger!.then.effects=[{kind:'shift',who:'self',squares:1},{kind:'shift',who:'self',squares:1},{kind:'heal',who:'triggering',tempHp:4}];
 const {setup,attack}=fixture(def);
 const strike=setup.combatants.find((c:any)=>c.id==='foe').powers[0];
 strike.targets={count:'each',filter:'creature'};
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.endTurn();r.d20(15,15);
 attack.targetIds=['hero','ally'];r.do(attack);
 assert.equal(r.at('hero').hp,193);assert.equal(r.at('ally').hp,200);
 const d=r.state.pendingDecisions.find((d:any)=>d.kind==='reaction'&&d.forId==='hero')!;
 r.do({type:'React',actorId:'hero',decisionId:d.id,powerId:fire.id});
 for(const cell of [{x:7,y:8},{x:6,y:8}]){
  assert.equal(r.at('ally').hp,200,'next target waits');
  assert.ok(r.state.suspended);
  const move=r.state.pendingDecisions.find((d:any)=>d.kind==='moveDestination')!;
  assert.ok(move);r.do({type:'ChooseMoveDestination',actorId:'hero',decisionId:move.id,cell});
 }
 assert.equal(r.at('hero').hp,193,'first hit never repeats');assert.equal(r.at('ally').hp,193);
 assert.equal(r.at('foe').tempHp,4,'triggering attacker survives the parked movement context');
 assert.equal(r.state.suspended,null);assert.equal(r.state.pendingDecisions.length,0);
 assert.equal(r.log.filter((e:any)=>e.body.type==='AttackResolved').length,2);
 replayCheck(r,setup);
});

run('default destination completes the paused reaction and consumes it once',()=>{
 const {r,setup,attack}=fixture(fire.def);r.endTurn();r.d20(15);r.do(attack);
 const d=r.state.pendingDecisions.find((d:any)=>d.kind==='reaction'&&d.forId==='hero')!;
 r.do({type:'React',actorId:'hero',decisionId:d.id,powerId:fire.id});
 const move=r.state.pendingDecisions.find((d:any)=>d.kind==='moveDestination')!;
 r.do({type:'ResolveDecision',actorId:'hero',decisionId:move.id,choice:'default'});
 assert.equal(r.state.suspended,null);assert.equal(r.at('hero').hp,193);
 assert.equal(r.at('hero').powers.find(p=>p.def.id===fire.id)!.expended,true);
 replayCheck(r,setup);
});

run('attacked no-action responders fire only once across both phases',()=>{
 const {setup,attack}=fixture(fire.def);
 setup.combatants[0].triggers=[{when:'attacked',who:'enemy',actionCost:'none',label:'Count this event',then:{effects:[{kind:'heal',who:'self',tempHp:2}]}}];
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.endTurn();r.d20(15);r.do(attack);
 const d=r.state.pendingDecisions.find((d:any)=>d.kind==='reaction'&&d.forId==='hero')!;
 r.do({type:'DeclineReaction',actorId:'hero',decisionId:d.id});
 assert.equal(r.log.filter((e:any)=>e.body.type==='TriggerFired'&&e.body.label==='Count this event').length,1);
 replayCheck(r,setup);
});

for(const restriction of ['own turn','immediate spent','stunned'])run('reaction unavailable: '+restriction,()=>{
 const {setup,attack}=fixture(fire.def);
 if(restriction==='own turn'){
  // The enemy's free response attacks the hero during the hero's own turn.
  const strike=setup.combatants[1].powers[0];
  setup.combatants[1].passives={triggers:[{when:'attacked',who:'enemy',actionCost:'none',label:'Response',then:{power:strike}}]};
  setup.combatants[0].powers.push(strike);attack.actorId='hero';attack.targetIds=['foe'];
  const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(15,15);r.do(attack);
  assert.ok(r.log.some(e=>e.body.type==='AttackResolved'&&e.body.attackerId==='foe'));
  assert.equal(r.state.pendingDecisions.some((d:any)=>d.kind==='reaction'),false);replayCheck(r,setup);return;
 }
 const r=runner(createEncounter(setup));r.start();r.endTurn();
 if(restriction==='immediate spent')r.at('hero').actions.immediateUsedRound=r.state.round;
 else r.do({type:'ApplyEffect',actorId:'host',sourceId:'foe',targetId:'hero',effect:{kind:'condition',condition:'stunned',duration:{kind:'untilEndOfThisTurn'}}});
 r.d20(15);r.do(attack);assert.equal(r.state.pendingDecisions.some((d:any)=>d.kind==='reaction'&&d.forId==='hero'),false);
});

run('new speed wording preserves an unknown destination qualifier',()=>{
 const r=parseEffectText('You shift a number of squares equal to your speed, but only into moonlight.',{who:'effect'});
 assert.ok(r.notAutomated.length,'qualifier must remain visible');
});

for (const speed of [3, 9]) run(`reaction movement uses speed ${speed} and survives a saved pending state`, () => {
 const {r, setup, attack}=fixture(fire.def,{speed});r.endTurn();r.d20(15);r.do(attack);
 const d=r.state.pendingDecisions.find(x=>x.kind==='reaction'&&x.forId==='hero')!;
 r.do({type:'React',actorId:'hero',decisionId:d.id,powerId:fire.id});
 const move=r.state.pendingDecisions.find(x=>x.kind==='moveDestination')!;
 assert.equal(move.squares,speed);
 assert.ok(move.candidates.every(c=>Math.max(Math.abs(c.x-8),Math.abs(c.y-8))<=speed));
 const cmd={type:'ChooseMoveDestination' as const,actorId:'hero',decisionId:move.id,cell:{x:7,y:8}};
 const restored=runner(JSON.parse(JSON.stringify(r.state)));
 restored.do(cmd);r.do(cmd);
 assert.deepEqual(restored.state,r.state);assert.equal(r.state.suspended,null);
 replayCheck(r,setup);
});
