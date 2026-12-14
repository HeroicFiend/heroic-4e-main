import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeRecoveredEquipment } from '../../packages/client/src/composables/equipmentBase.js';
import { inferEquipmentSlot, IMPLEMENT_TYPES } from '../../packages/client/src/composables/equipmentSlot.js';
import { computeSpentGold } from '../../packages/client/src/composables/equipmentGold.js';

test('tattoos use their own slot, including Wondrous Item API rows', () => {
  assert.equal(inferEquipmentSlot({ magicItemType: 'Wondrous Item', itemSlot: 'Tattoo' }), 'tattoo');
  assert.equal(inferEquipmentSlot({ magicItemType: 'Tattoo' }), 'tattoo');
  assert.equal(IMPLEMENT_TYPES.has('tattoo'), false);
  assert.equal(inferEquipmentSlot({ magicItemType: 'Staff' }), 'implement');
});

test('recovering a blade retains its paid/free status and enchantment effects', () => {
  for (const acquiredFree of [true, false]) {
    const original = { id: 'magic#2', internalId: 'ID_FMP_MAGIC_ITEM_5619', name: 'Aegis Blade +3',
      equippedSlot: 'mainHand', enhancement: 3, goldCost: 17000, acquiredFree,
      rawRules: [{tag:'grant'}], propertyEffects: [{enabled:false}], augment: {id:'shard'} };
    const base = { id:'base', internalId:'ID_FMP_WEAPON_19', name:'Longsword' };
    const recovered = composeRecoveredEquipment(original, base, { weaponGroup:'Heavy Blade', rawRules:[], handsRequired:'One-Handed' });
    assert.equal(recovered.id.split('#')[0], 'base');
    assert.equal(recovered.equippedSlot, 'mainHand');
    assert.equal(recovered.weaponGroup, 'Heavy Blade');
    assert.equal(recovered.enchantment.enhancement, 3);
    assert.deepEqual(recovered.enchantment.propertyEffects, original.propertyEffects);
    assert.deepEqual(recovered.augment, original.augment);
    assert.equal(computeSpentGold([recovered]), computeSpentGold([original]));
    assert.equal(original.name, 'Aegis Blade +3');
  }
});

import { createContext, resolveWeapliments } from '../../packages/shared/src/interpreter/index.js';
import { computePowerWorkup } from '../../packages/shared/src/powerMath.js';

test('restored heavy blade supplies enhancement and expertise, without weapon proficiency, to Sword Burst', () => {
  const ctx = createContext(16);
  ctx.className = 'Swordmage';
  const original = { id:'magic', internalId:'ID_FMP_MAGIC_ITEM_5619', name:'Aegis Blade +3', enhancement:3 };
  const repaired = composeRecoveredEquipment(original, {id:'base',internalId:'ID_FMP_WEAPON_19',name:'Longsword'}, {weaponGroup:'Heavy Blade'});
  ctx.equipment.mainHand = { internalId:'blade', name:repaired.name, weaponGroups:[repaired.weaponGroup.toLowerCase()], enhancementBonus:repaired.enchantment.enhancement };
  resolveWeapliments(ctx);
  const blade = ctx.equipment.implement!;
  const workup = computePowerWorkup({
    level:16, abilityMods:{str:1,con:2,dex:0,int:6,wis:1,cha:0}, stats:new Map(),
    statBonuses:new Map([['Heavy Blade group:attack', [
      {value:1,type:'feat',source:'Versatile Expertise (Heavy Blade)'},
      {value:2,type:'feat',source:'Versatile Expertise (Heavy Blade)'},
    ]]]),
    weapon:null, implement:{ name:blade.name, groups:blade.weaponGroups!, enhancement:blade.enhancementBonus!,
      proficiencyBonus:0, proficient:true, damageDice:'', isImplement:true, implementTypes:blade.implementTypes },
  }, {keywords:['implement','arcane','force'],attackLine:'Intelligence vs. Reflex',hitLine:'1d6 + Intelligence modifier force damage.',attackType:'close'});
  assert.equal(workup.attack?.total,19);
  assert.equal(workup.damage?.expression,'1d6+9');
});

test('recovery rejects incompatible bases and omits absent payload fields', () => {
  const item = {id:'magic',internalId:'ID_FMP_MAGIC_ITEM_5619',name:'Aegis Blade +3',enhancement:3,goldCost:17000};
  assert.throws(() => composeRecoveredEquipment(item, {id:'axe',internalId:'ID_FMP_WEAPON_1',name:'Greataxe'}, {}), /Unsupported/);
  assert.throws(() => composeRecoveredEquipment({...item,internalId:'ID_FMP_MAGIC_ITEM_5592'}, {internalId:'ID_FMP_ARMOR_7',name:'Plate Armor'}, {}), /Unsupported/);
  const recovered=composeRecoveredEquipment(item,{id:'sword',internalId:'ID_FMP_WEAPON_19',name:'Longsword'},{rawRules:undefined});
  assert.ok(!Object.hasOwn(recovered,'magicItemType'));
  assert.ok(!Object.hasOwn(recovered,'enhancement'));
  assert.ok(!Object.hasOwn(recovered.enchantment,'acquiredFree'));
  assert.deepEqual(recovered,JSON.parse(JSON.stringify(recovered)));
  assert.equal(computeSpentGold([recovered]),17000);
});
