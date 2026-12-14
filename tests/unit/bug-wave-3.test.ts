import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
function extract(file: string, name: string): string {
 const text=readFileSync(new URL(file,import.meta.url),'utf8');
 const source=ts.createSourceFile('source.ts',text,ts.ScriptTarget.Latest,true);
 let found='';
 function visit(node:ts.Node){if(ts.isFunctionDeclaration(node)&&node.name?.text===name) found=node.getText(source);ts.forEachChild(node,visit);}
 visit(source);assert(found,`Missing ${name}`);
 return ts.transpileModule(found,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
}
test('ended delve refuses drag command before sending movement',async()=>{
 const source=readFileSync(new URL('../../packages/client/src/pages/VttPage.vue',import.meta.url),'utf8');
 const script=source.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
 const start=script.indexOf('async function provingCommitMove(');
 const end=script.indexOf('\n}',start)+2;
 const code=ts.transpileModule(script.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 // 0.8.366 (lane U, item 9): the refusal is worded by `isDelve` — a delve says "This delve has ended.", a fight the
 // table runs at a campaign table says "This fight has ended." Both must refuse before anything is sent.
 for(const [delve,expected] of [[true,'This delve has ended.'],[false,'This fight has ended.']] as const){
  let message='';
  const fail=()=>assert.fail('Ended run sent a move');
  const move=new Function('provingMe','engineClient','toast','isDelve','provingSend','delveRun',`${code};return provingCommitMove;`)({value:{id:'hero',pos:{x:1,y:1}}},{view:{value:{phase:'ended',combatants:[]}},send:fail,propose:fail,isMyTurn:{value:true}},{info(s:string){message=s},warn(s:string){message=s}},{value:delve},fail,{blockCommand:fail});
  assert.equal(await move({id:'hero'},{x:1,y:1},[{x:2,y:1}],1),false);assert.equal(message,expected);
 }
 // v9MKQkbepepSFuFnJDVu: the ended-phase half of the gate is its own `delveOver` const now (the drag also
 // says why it was refused), so both lines are evaluated together — the contract is unchanged.
 const over=script.match(/const delveOver = ([\s\S]*?);/)![1];
 const gate=script.match(/const canDrag = ([\s\S]*?);/)![1];
 for(const isDm of [true,false])assert.equal(new Function('isDm','isProving','dmTable','token','currentUserId','engineClient',`const delveOver = ${over};return ${gate}`)({value:isDm},{value:true},{value:false},{ownerId:'me'},{value:'me'},{view:{value:{phase:'ended'}}}),false);
 // 0.8.366 (lane A): the DM arm is `dmTable` (utils/tableAuthority) — false in a delve, where the host plays a seat.
 // …and still true for a live run, so the gate has not simply been nailed shut.
 for(const isDm of [true,false])assert.equal(new Function('isDm','isProving','dmTable','token','currentUserId','engineClient',`const delveOver = ${over};return ${gate}`)({value:isDm},{value:true},{value:false},{ownerId:'me'},{value:'me'},{view:{value:{phase:'exploration'}}}),true);
});
// Live ID_FMP_POWER_10474 (2026-09-08); weapon/ability values below are a
// controlled level-1 longsword fixture, not inferred character statistics.
import { computePowerWorkup } from '../../packages/shared/src/powerMath.js';
import { baseEntryId } from '../../packages/client/src/utils/entryId.js';
import { attackCardBreakdown, damageCardBreakdown } from '../../packages/client/src/utils/statBreakdowns.js';

test('Hack and Hew live fields use real weapon math; unrelated and dual-wield powers keep their paths',()=>{
 const code=extract('../../packages/client/src/composables/useSheetPowerCards.ts','computedLines');
 const formatCode=extract('../../packages/client/src/composables/usePowerMath.ts','formatWorkupLines').replace(/^export /m, '');
 const format=new Function(`${formatCode};return formatWorkupLines;`)();
 const sword={name:'Longsword',groups:['heavy blade'],proficiencyBonus:3,proficient:true,damageDice:'1d8',enhancement:0};
 const dagger={...sword,name:'Dagger',groups:['light blade'],damageDice:'1d4'};
 const calls:any[]=[];
 const math={weapon:{value:sword},mbaVariants:{value:[] as any[]},rbaVariants:{value:[]},workupFor(arg:any,override:any){
   calls.push({arg,override});
   return computePowerWorkup({level:1,abilityMods:{str:4,con:0,dex:0,int:0,wis:0,cha:0},
     stats:new Map(),statBonuses:new Map(),weapon:override??sword,implement:null},
     {keywords:arg.keywords.map((k:string)=>k.toLowerCase()),attackLine:arg.fields.Attack??arg.fields['Primary Attack'],
      hitLine:arg.fields.Hit,attackType:'melee'});
 }};
 // computedLines also publishes the workup's terms structurally now (the
 // stat-breakdown popovers); this harness lifts the function out of its
 // module, so every free identifier it uses has to be handed in.
 const run=new Function('computedPowers','powerMath','opts','v3Store','formatWorkupLines','baseEntryId','attackCardBreakdown','damageCardBreakdown',`${code};return computedLines;`)(
   {value:true},math,{}, {level:1},(wu:any,hit:string,cond:any)=>format(wu,hit,cond),baseEntryId,
   attackCardBreakdown,damageCardBreakdown);
 const fields={'Primary Attack':'Strength vs. AC',Hit:'1[W] + Strength modifier damage.',
   ' Secondary Attack':'Strength vs. AC',' Hit':'1[W] + Strength modifier damage.',Effect:'Make a secondary attack.'};
 const detail={fields,keywords:['Invigorating','Martial','Weapon']};
 for(const id of ['ID_FMP_POWER_10474','bc3c7746-2428-4150-a8ab-3c51b1903c93#2']){
   calls.length=0;
   const lines=run({id,name:'Hack and Hew',className:'Fighter'},detail,detail.keywords);
   assert.equal(lines.computedAttack,'Str (+7) vs. AC');
   assert.equal(lines.computedSecondaryAttack,'Str (+7) vs. AC');
   assert.equal(lines.computedHit,'1d8+4 damage.');
   assert.equal(lines.computedSecondaryHit,'1d8+4 damage.');
   assert.equal(calls.length,2);
   assert.equal(calls[1].arg.fields.Attack,fields[' Secondary Attack']);
   assert.equal(calls[1].arg.fields.Hit,fields[' Hit']);
 }
 // Different secondary fields must be read independently, not copied from primary.
 const changed=run({id:'ID_FMP_POWER_10474',name:'Hack and Hew'},
   {...detail,fields:{...fields,Hit:'2[W] + Strength modifier damage.',' Secondary Attack':'Strength vs. Reflex'}},detail.keywords);
 assert.equal(changed.computedHit,'2d8+4 damage.');
 assert.equal(changed.computedSecondaryHit,'1d8+4 damage.');
 assert.equal(changed.computedSecondaryAttack,'Str (+7) vs. Reflex');
 for(const name of ['Follow-up','Hack and Hew']) {
   const unknown=run({id:'unverified',name},detail,detail.keywords);
   assert.equal(unknown.computedSecondaryAttack,undefined,'Name/secondary [W] alone cannot enable the branch');
 }
 math.mbaVariants.value=[dagger];
 calls.length=0;
 const dual=run({id:'dual',name:'Dual strike'},
   {...detail,fields:{...fields,Requirement:'You must wield two melee weapons.'}},detail.keywords);
 assert.equal(dual.computedSecondaryAttack,'Dagger: Str (+7) vs. AC');
 assert.equal(dual.computedSecondaryHit,'Dagger: 1d4+4 damage.');
 assert.equal(calls.at(-1).override,dagger);
});
