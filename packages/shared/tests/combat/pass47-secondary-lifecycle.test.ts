/** Pass47 additional lifecycle controls; copied source adapter from the unchanged independent contract.
 * Promoted into the active combat glob; source aliases are used by the local research gate.
 * Exact source -> real power math/compiler -> engine; NOT builder/UI certification.
 * Failures at the target-choice assertion block later Shield/replay assertions;
 * those later assertions must not be reported as independently exercised.
 */
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {monsterSetupFrom} from '../../src/combat/compileMonster.js';
import {compilePcPower,stageLinesFrom} from '../../src/combat/compilePcPower.js';
import {computePowerWorkup,resolveDualAttackType} from '../../src/powerMath.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,runner,power} from './harness.js';
import type {Command,EncounterSetup,WeaponInfo} from '../../src/combat/types.js';
const fixtureBytes=fs.readFileSync(new URL('./fixtures/completion-probe-sources.json',import.meta.url));
assert.equal(createHash('sha256').update(fixtureBytes).digest('hex'),'1095c7f1c10a25b02168ea413ea927964ee9df0ed54aa8fd90b98bd7cbe99f0e');
const hack=JSON.parse(fixtureBytes.toString()).find((r:any)=>r.id==='ID_FMP_POWER_10474');
assert.equal(hack.sourceHash,'ad61d7adf23b8670f833107cd629b03a6e894abb1fd21ba801585178b013b9ff');
const shield=JSON.parse(fs.readFileSync(new URL('./fixtures/pass44-aimed-shot-review.json',import.meta.url),'utf8')).sources.find((r:any)=>r.id==='ID_FMP_POWER_1235');
assert.equal(shield.sourceHash,'8fa70034bd0e71225b427466d051b27cf076e1332f2f6be41190a909f0c31fb4');
const spear=JSON.parse(fs.readFileSync(new URL('./fixtures/pass47-secondary-longspear.json',import.meta.url),'utf8'));
assert.equal(spear?.sourceHash,'7a97d4cf18bd973ffb1f3e4605ada4d104c697c9e44229f187d257573f61c29c');
const abilities={str:18,con:10,dex:10,int:18,wis:10,cha:10};
const f=spear.source.fields;
// Explicit source-derived synthetic weapon binding; no compiled PowerDef patch.
const weapon:WeaponInfo={name:spear.source.name,dieExpr:f.Damage,groups:f.Group.toLowerCase().split(', '),properties:['reach'],reach:2,twoHanded:true,enhancement:0};
function compile(row:any,attack=false){
 const e=row.source,f=e.fields;
 const attackType=resolveDualAttackType(f['Attack Type']??'',false);
 const workup=attack?computePowerWorkup({level:1,abilityMods:{str:4,con:0,dex:0,int:4,wis:0,cha:0},stats:new Map(),statBonuses:new Map(),implement:null,
 weapon:{name:weapon.name,groups:weapon.groups,properties:weapon.properties,damageDice:weapon.dieExpr,enhancement:0,proficient:true,proficiencyBonus:Number(spear.source.fields['Proficiency Bonus']),handsRequired:'Two-Handed'}},
 {id:row.id,name:e.name,keywords:e.keywords.map((k:string)=>k.toLowerCase()),attackType,attackLine:f.Attack??f['Primary Attack']??null,hitLine:f.Hit??null,className:e.className}):null;
 return compilePcPower({id:row.id,name:e.name,level:e.level,usage:f['Power Usage'],actionType:f['Action Type'],attackType,rangeLine:e.attackTypeDetail??f['Attack Type'],keywords:e.keywords,className:e.className,
 target:f.Target??f['Primary Target']??null,attackLine:f.Attack??f['Primary Attack']??null,hitLine:f.Hit??null,missLine:f.Miss??null,effectLine:f.Effect??null,triggerLine:f.Trigger??null,...stageLinesFrom(f),
 computedAttackBonus:workup?.attack?.total??null,computedDamageExpression:workup?.damage?.expression??null,targetDefense:workup?.attack?.defense??null},{level:1,abilities,weaponDieExpr:weapon.dieExpr});
}
const compiled=compile(hack,true),shieldCompiled=compile(shield);
type Primary='hit'|'miss'|'lethal';
function scenario(primary:Primary,withShield=false,alternatives=2,configure?:(setup:EncounterSetup)=>void,childRoll=10){
 const power=structuredClone(compiled.def);
 const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false},autoPlayerReactions:false,knockOutPolicy:'kill'},combatants:[
 pc('hero',{controller:'player:owner',initiativeBonus:30,level:1,abilities,weapon,maxHp:100,pos:{x:3,y:3,elev:0},powers:[power]}),
 monster('primary',{initiativeBonus:0,pos:{x:4,y:3,elev:0},maxHp:primary==='lethal'?8:100,defenses:{ac:10,fort:10,ref:10,will:10},powers:[]}),
 ...(alternatives>=2?[monster('near',{initiativeBonus:0,pos:{x:3,y:4,elev:0},maxHp:100,defenses:{ac:14,fort:14,ref:14,will:14},powers:[]})]:[]),
 pc('far',{side:'enemy',controller:withShield?'player:defender':'brain',initiativeBonus:-10,pos:{x:3,y:alternatives?5:9,elev:0},maxHp:100,defenses:{ac:14,fort:14,ref:14,will:14},powers:withShield?[shieldCompiled.def]:[]})]};
 configure?.(setup);
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(primary==='miss'?1:15,childRoll,10,10,10).die(10,4,4).die(6,2,3,2,3,2,3,2,3);
 r.do({type:'Attack',actorId:'hero',powerId:power.id,targetIds:['primary']});
 return {r,setup,power,primary};
}
function replay(s:ReturnType<typeof scenario>){const rep=replayEvents(s.setup,s.r.log,s.r.state.rngLog);
 assert.deepEqual(rep.state,s.r.state);assert.equal(rep.rolls.used,rep.rolls.recorded);
 const commands=s.r.log.map(e=>e.body).filter(e=>e.type==='CommandExecuted'||e.type==='CommandRejected');
 assert.deepEqual(rep.rejected,commands.flatMap((e,index)=>e.type==='CommandRejected'?[{index,command:e.command,reasons:e.reasons}]:[]));
}
function primaryResult(s:ReturnType<typeof scenario>){
 const es=s.r.log.map(e=>e.body).filter(e=>e.type==='AttackResolved'&&e.targetId==='primary');assert.equal(es.length,1);
 assert.equal(s.r.at('primary').hp,s.primary==='miss'?100:s.primary==='lethal'?0:92);
 assert.equal(s.r.at('primary').status.dead,s.primary==='lethal');
}
function choice(s:ReturnType<typeof scenario>){primaryResult(s);
 const d=s.r.state.pendingDecisions.find(d=>d.kind==='chooseTarget');
 assert.ok(d?.kind==='chooseTarget','INTENTIONAL RED: secondary target choice absent; downstream choice/Shield/replay checks BLOCKED');
 assert.equal(d.forId,'hero');assert.deepEqual([...d.candidates].sort(),['far','near']);assert.ok(!d.candidates.includes('primary'));
 assert.equal(s.r.log.filter(e=>e.body.type==='AttackResolved').length,1,'secondary must wait');
 assert.equal(s.r.at('near').hp,100);assert.equal(s.r.at('far').hp,100);assert.ok(s.r.state.suspended);return d;
}
function cost(s:ReturnType<typeof scenario>){assert.equal(s.r.at('hero').actions.standard,0);
 assert.equal(s.r.at('hero').powers.find(p=>p.def.id===s.power.id)?.expended,true);
 assert.equal(s.r.log.filter(e=>e.body.type==='ActionSpent'&&e.body.combatantId==='hero'&&e.body.action==='standard').length,1);
 assert.equal(s.r.log.filter(e=>e.body.type==='PowerUsed'&&e.body.powerId===s.power.id).length,1);
 assert.equal(s.r.log.filter(e=>e.body.type==='PowerExpended'&&e.body.powerId===s.power.id).length,1);
}

// These controls extend the canonical source scenario; explicit synthetic tails/observers stress frame ownership.
function chooseNear(s:ReturnType<typeof scenario>){const d=choice(s);s.r.do({type:'ResolveDecision',actorId:'host',decisionId:d.id,choice:'default'});return d;}
test('pass47 secondary: default choice and duplicate response spend once/replay',()=>{
 const s=scenario('hit');const d=chooseNear(s);assert.equal(s.r.at('near').hp,92);assert.equal(s.r.at('far').hp,100);
 assert.equal(s.r.tryDo({type:'ResolveDecision',actorId:'host',decisionId:d.id,choice:'default'}).legality.legal,false);cost(s);replay(s);
});
test('pass47 secondary: stale target rejected; restored default uses surviving offer',()=>{
 const s=scenario('hit'),d=choice(s);s.r.state=JSON.parse(JSON.stringify(s.r.state));s.r.at('near').status.removed=true;
 assert.equal(s.r.tryDo({type:'ChooseTarget',actorId:'hero',decisionId:d.id,targetId:'near'}).legality.legal,false);
 assert.equal(s.r.state.pendingDecisions.length,1);const restored=runner(JSON.parse(JSON.stringify(s.r.state)));restored.d20(10).die(10,4);
 const cmd:Command={type:'ResolveDecision',actorId:'host',decisionId:d.id,choice:'default'};s.r.do(cmd);restored.do(cmd);
 assert.deepEqual(restored.state,s.r.state);assert.equal(s.r.at('far').hp,92);assert.equal(s.r.state.suspended,null);cost(s);
});
test('pass47 secondary: all stale offers finish synthetic parent tail without extra attack',()=>{
 const s=scenario('hit',false,2,setup=>setup.combatants[0].powers![0].effect.push({kind:'heal',tempHp:7,who:'self'}));const d=choice(s);
 assert.equal(s.r.at('hero').tempHp,0);s.r.state=JSON.parse(JSON.stringify(s.r.state));s.r.at('near').status.removed=true;s.r.at('far').status.removed=true;
 s.r.do({type:'ResolveDecision',actorId:'host',decisionId:d.id,choice:'default'});
 assert.equal(s.r.at('hero').tempHp,7);assert.equal(s.r.log.filter(e=>e.body.type==='AttackResolved').length,1);assert.equal(s.r.state.suspended,null);cost(s);
});
test('pass47 secondary: missing actor record rejects before consuming saved parent',()=>{
 const s=scenario('hit'),d=choice(s);s.r.state=JSON.parse(JSON.stringify(s.r.state));delete s.r.state.combatants.hero;
 const parent=structuredClone(s.r.state.suspended);
 assert.equal(s.r.tryDo({type:'ResolveDecision',actorId:'host',decisionId:d.id,choice:'default'}).legality.legal,false);
 assert.deepEqual(s.r.state.suspended,parent);assert.equal(s.r.state.pendingDecisions.length,1);
});
for(const automatic of [false,true])test(`pass47 secondary: primary miss/child hit suppresses false whole-use missedAll, auto=${automatic}`,()=>{
 const s=scenario('miss',false,2,setup=>{setup.options!.autoPlayerReactions=automatic;const hero=setup.combatants[0];if(hero.kind==='pc')hero.triggers=[{when:'missedAll',who:'self',actionCost:'none',auto:true,label:'pass47 missed-all observer',then:{effects:[{kind:'heal',tempHp:9,who:'self'}]}}];});
 if(!automatic)chooseNear(s);
 assert.equal(s.r.at('hero').tempHp,0);assert.equal(s.r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.label==='pass47 missed-all observer').length,0);cost(s);replay(s);
});
for(const accept of [false,true])test(`pass47 secondary: synthetic parent tail waits for child Shield ${accept?'accept':'decline'}`,()=>{
 const s=scenario('lethal',true,2,setup=>setup.combatants[0].powers![0].effect.push({kind:'heal',tempHp:7,who:'self'})),d=choice(s);
 s.r.do({type:'ChooseTarget',actorId:'hero',decisionId:d.id,targetId:'far'});assert.equal(s.r.at('hero').tempHp,0);
 const hit=s.r.state.pendingDecisions.find(d=>d.kind==='attackHit');assert.ok(hit);s.r.state=JSON.parse(JSON.stringify(s.r.state));
 s.r.do(accept?{type:'Interrupt',actorId:'far',decisionId:hit.id,powerId:shieldCompiled.def.id}:{type:'DeclineReaction',actorId:'far',decisionId:hit.id});
 assert.equal(s.r.at('hero').tempHp,7);assert.equal(s.r.log.filter(e=>e.body.type==='TempHpGranted'&&e.body.amount===7).length,1);
 assert.equal(s.r.state.suspended,null);cost(s);replay(s);
});

for(const accept of [false,true])test(`pass47 secondary: primary lethal Boneshard response/Shield precedes secondary, accept=${accept}`,()=>{
 const bytes=fs.readFileSync(new URL('./fixtures/pass44-death-boneshard.json',import.meta.url));
 assert.equal(createHash('sha256').update(bytes).digest('hex'),'0975991672902cd38e0776870fcf56ed5d3ce7b010d2dec4b2ca8991357086cf');
 const s=scenario('lethal',false,2,setup=>{
  const bones=monsterSetupFrom(parseCompendiumMonster(JSON.parse(bytes.toString()).source)!,{id:'primary',pos:{x:4,y:3,elev:0}});
  bones.hp=8; // Injured before encounter; printed max HP and burst remain unchanged.
  bones.initiativeBonus=-10;setup.combatants[1]=bones;
  setup.combatants[0].powers![0].effect.push({kind:'heal',tempHp:7,who:'self'});
  setup.combatants.push(pc('pass47-witness',{controller:'player:witness',initiativeBonus:-5,pos:{x:5,y:3,elev:0},maxHp:100,defenses:{ac:15,fort:15,ref:15,will:15},powers:[shieldCompiled.def]}));
 });
 assert.equal(s.r.at('primary').status.dead,true);
 assert.equal(s.r.state.pendingDecisions.some(d=>d.kind==='chooseTarget'),false,'finish primary death response before offering the secondary');
 const shield=s.r.state.pendingDecisions.find(d=>d.kind==='attackHit'&&d.forId==='pass47-witness');assert.ok(shield,'living witness may Shield death burst');
 assert.equal(s.r.at('hero').tempHp,0);s.r.state=JSON.parse(JSON.stringify(s.r.state));
 s.r.do(accept?{type:'Interrupt',actorId:'pass47-witness',decisionId:shield.id,powerId:shieldCompiled.def.id}:{type:'DeclineReaction',actorId:'pass47-witness',decisionId:shield.id});
 const d=s.r.state.pendingDecisions.find(d=>d.kind==='chooseTarget');assert.ok(d?.kind==='chooseTarget');assert.ok(d.candidates.includes('far'));assert.ok(!d.candidates.includes('primary'));
 assert.equal(s.r.at('hero').tempHp,0);s.r.state=JSON.parse(JSON.stringify(s.r.state));s.r.do({type:'ChooseTarget',actorId:'hero',decisionId:d.id,targetId:'far'});
 assert.equal(s.r.at('far').hp,92);assert.equal(s.r.at('hero').tempHp,7);assert.equal(s.r.state.suspended,null);
 assert.equal(s.r.log.filter(e=>e.body.type==='Died'&&e.body.combatantId==='primary').length,1);
 assert.equal(s.r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.ownerId==='primary'&&e.body.when==='drops').length,1);cost(s);replay(s);
});

for(const state of ['dead','removed'] as const)test(`pass47 secondary: ${state} restored attacker cannot execute child`,()=>{
 const s=scenario('hit'),d=choice(s);s.r.state=JSON.parse(JSON.stringify(s.r.state));s.r.at('hero').status[state]=true;
 const parent=structuredClone(s.r.state.suspended);
 assert.equal(s.r.tryDo({type:'ChooseTarget',actorId:'hero',decisionId:d.id,targetId:'far'}).legality.legal,false);assert.deepEqual(s.r.state.suspended,parent);
 s.r.do({type:'ResolveDecision',actorId:'host',decisionId:d.id,choice:'default'});
 assert.equal(s.r.at('near').hp,100);assert.equal(s.r.at('far').hp,100);assert.equal(s.r.log.filter(e=>e.body.type==='AttackResolved').length,1);
 assert.equal(s.r.state.suspended,null);assert.equal(s.r.state.pendingDecisions.length,0);cost(s);
});
// Reliable is a synthetic usage variant, not a claim that Hack and Hew is a reliable daily.
for(const primary of ['hit','miss'] as const)for(const childHit of [false,true])test(`pass47 secondary: Reliable aggregates primary ${primary}, child hit=${childHit}`,()=>{
 const s=scenario(primary,false,2,setup=>{setup.combatants[0].powers![0].usage={kind:'daily',reliable:true};},childHit?10:1);
 chooseNear(s);assert.equal(s.r.at('hero').powers.find(p=>p.def.id===s.power.id)!.expended,primary==='hit'||childHit);
 assert.equal(s.r.log.filter(e=>e.body.type==='ActionSpent'&&e.body.combatantId==='hero'&&e.body.action==='standard').length,1);
 assert.equal(s.r.state.suspended,null);replay(s);
});
test('pass47 secondary: Shield child miss refunds Reliable only after resumed outcome',()=>{
 const s=scenario('miss',true,2,setup=>{setup.combatants[0].powers![0].usage={kind:'daily',reliable:true};}),d=choice(s);
 s.r.do({type:'ChooseTarget',actorId:'hero',decisionId:d.id,targetId:'far'});const hit=s.r.state.pendingDecisions.find(d=>d.kind==='attackHit');assert.ok(hit);
 assert.equal(s.r.at('hero').powers.find(p=>p.def.id===s.power.id)!.expended,true);
 s.r.state=JSON.parse(JSON.stringify(s.r.state));s.r.do({type:'Interrupt',actorId:'far',decisionId:hit.id,powerId:shieldCompiled.def.id});
 assert.equal(s.r.at('hero').powers.find(p=>p.def.id===s.power.id)!.expended,false);assert.equal(s.r.state.suspended,null);replay(s);
});

test('pass47 secondary: last-enemy child kill cannot clear encounter before outer tail',()=>{
 const s=scenario('lethal',false,1,setup=>{setup.combatants[0].powers![0].effect.push({kind:'heal',tempHp:7,who:'self'});
  setup.combatants[2]=monster('far',{pos:{x:3,y:5,elev:0},maxHp:8,defenses:{ac:14,fort:14,ref:14,will:14},powers:[]});});
 const tail=s.r.log.findIndex(e=>e.body.type==='TempHpGranted'&&e.body.amount===7),clear=s.r.log.findIndex(e=>e.body.type==='EncounterCleared');
 assert.ok(tail>=0);assert.ok(clear>tail,'outer tail must finish before encounter cleanup');replay(s);
});
test('pass47 secondary: child reroll retains paid primary and synthetic tail across JSON',()=>{
 const s=scenario('hit',false,2,setup=>{setup.combatants[0].powers![0].effect.push({kind:'heal',tempHp:7,who:'self'});
  setup.combatants[0].powers!.push(power({id:'pass47-reroll',name:'pass47 synthetic reroll',kind:'utility',action:'free',usage:{kind:'encounter'},area:{kind:'personal'},targets:{count:'one',filter:'self'},trigger:{when:'madeAttackRoll',who:'self',actionCost:'free',interruptEffect:'rerollAttack',then:{effects:[{kind:'rerollAttack'}]},label:'pass47 synthetic reroll'}}));},1);
 chooseNear(s);const d=s.r.state.pendingDecisions.find(d=>d.kind==='attackRoll');assert.ok(d);assert.equal(s.r.at('hero').tempHp,0);
 s.r.state=JSON.parse(JSON.stringify(s.r.state));s.r.do({type:'Interrupt',actorId:'hero',decisionId:d.id,powerId:'pass47-reroll'});
 assert.equal(s.r.at('near').hp,92);assert.equal(s.r.at('hero').tempHp,7);assert.equal(s.r.state.suspended,null);
 assert.equal(s.r.at('hero').powers.find(p=>p.def.id==='pass47-reroll')!.expended,true);cost(s);replay(s);
});

for(const primary of ['hit','miss'] as const)for(const childHit of [false,true])test(`pass47 secondary: whole-power missedAll fires once only when both stages miss, primary=${primary}, childHit=${childHit}`,()=>{
 const s=scenario(primary,false,2,setup=>{const hero=setup.combatants[0];if(hero.kind==='pc')hero.triggers=[{when:'missedAll',who:'self',actionCost:'none',auto:true,label:'pass47 whole-power miss',then:{effects:[{kind:'heal',tempHp:9,who:'self'}]}}];},childHit?10:1);
 chooseNear(s);assert.equal(s.r.log.filter(e=>e.body.type==='TriggerFired'&&e.body.label==='pass47 whole-power miss').length,primary==='miss'&&!childHit?1:0);replay(s);
});
for(const accept of [false,true])test(`pass47 secondary: sole candidate Shield pauses without target choice, accept=${accept}`,()=>{
 const s=scenario('lethal',true,1);assert.equal(s.r.state.pendingDecisions.some(d=>d.kind==='chooseTarget'),false);
 const d=s.r.state.pendingDecisions.find(d=>d.kind==='attackHit');assert.ok(d);s.r.state=JSON.parse(JSON.stringify(s.r.state));
 s.r.do(accept?{type:'Interrupt',actorId:'far',decisionId:d.id,powerId:shieldCompiled.def.id}:{type:'DeclineReaction',actorId:'far',decisionId:d.id});
 assert.equal(s.r.at('far').hp,accept?100:92);assert.equal(s.r.state.suspended,null);cost(s);replay(s);
});
