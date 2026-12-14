/**
 * Lane O-CONJ-B (0.8.351): the conjuration cards as PRODUCTION serves them (heroic4e.com/api/entries/<id>, read 2026-11-05),
 * verbatim fields — the inputs the O-CONJ-B tests compile. Generated from the API response; do not hand-edit the text.
 */
export const PROD_CARDS = {
 "Manifest Dream Form": {
  "id": "044f50b3-2d29-4131-98b5-a4cca45025ba",
  "internalId": "ID_FMP_POWER_11346",
  "usage": "At-Will",
  "actionType": "Free Action",
  "attackType": "Close",
  "rangeLine": "Close burst 10",
  "keywords": [
   "Conjuration",
   "Psionic"
  ],
  "className": "Dreamwalker",
  "level": null,
  "fields": {
   "Effect": "You conjure your dream form in an unoccupied square in the burst. It lasts until you fall unconscious, until you dismiss it as a minor action, or until you use this power again. Your dream form occupies its square, and you and your allies can move through it. When you take a move action, you can also move your dream form a number of squares equal to your speed. You can see and hear as if you were in your dream form's square, and you can use powers as if you were there. Your dream form can flank with your allies, and you gain combat advantage against any target your dream form is flanking. Your dream form can be attacked, although it lacks hit points. If it takes any damage, it disappears. It is immune to your attacks.",
   "Trigger": "You spend 1 power point or more to augment a psionic power"
  }
 },
 "Call Spirit Companion": {
  "id": "28219ea5-a4e5-4e4b-8cef-03db06b2bb06",
  "internalId": "ID_FMP_POWER_6515",
  "usage": "At-Will",
  "actionType": "Minor Action",
  "attackType": "Close",
  "rangeLine": "Close burst 20",
  "keywords": [
   "Conjuration",
   "Primal"
  ],
  "className": "Shaman",
  "level": null,
  "fields": {
   "Effect": "You conjure your spirit companion in an unoccupied square in the burst. The spirit lasts until you fall unconscious or until you dismiss it as a minor action. The spirit occupies 1 square. Enemies cannot move through its space, but allies can. When you take a move action, you can also move the spirit a number of squares equal to your speed.\r\tThe spirit can be targeted by melee or ranged attacks, although it lacks hit points. If a single melee or ranged attack deals damage to the spirit equal to 10 + one-half your level or higher, the spirit disappears, and you take damage equal to 5 + one-half your level. Otherwise, the spirit is unaffected by the attack.",
   "Requirement": "Your spirit companion must not be present."
  }
 },
 "Void Shard Attack": {
  "id": "3fc0256b-2e1a-4aec-8b85-9115f7eef83c",
  "internalId": "ID_FMP_POWER_13465",
  "usage": "At-Will",
  "actionType": "No Action",
  "attackType": "Close",
  "rangeLine": "Close burst 3 centered on the square the shard occupied",
  "keywords": [
   "Augmentable",
   "Conjuration",
   "Force",
   "Implement",
   "Psionic"
  ],
  "className": null,
  "level": null,
  "fields": {
   "Hit": "1d8 + Intelligence modifier force damage, and the target falls prone.",
   "Attack": "Intelligence vs. Fortitude",
   "Target": "Each creature in burst",
   "Augment": "4",
   "Requirement": "The power Void Shard must be active in order to use this power.",
   "Hit (Augment 4)": "2d8 + Intelligence modifier force damage, and the target is both dazed and slowed until the end of your next turn"
  }
 },
 "Tentacles of Cryonax": {
  "id": "61e2a3bc-f4cc-48dd-9ad3-994ecbdcf473",
  "internalId": "ID_FMP_POWER_16263",
  "usage": "Daily",
  "actionType": "Standard Action",
  "attackType": "Close",
  "rangeLine": "Close burst 10",
  "keywords": [
   "Arcane",
   "Cold",
   "Conjuration",
   "Elemental"
  ],
  "className": "Warlock",
  "level": 5,
  "fields": {
   "Level": "5",
   "Effect": "You conjure two icy tentacles, each in an unoccupied square in the burst. The tentacles persist until the end of your next turn. Each creature other than you that starts its turn adjacent to a tentacle takes 5 cold damage, and it is slowed until the end of its next turn. While a tentacle persists, you can use the secondary power through it.",
   "Sustain Minor": "Roll a d6. On a 1, remove one tentacle. On a 6, add one tentacle to an unoccupied square within 10 squares of you. If you have one or more tentacles remaining, the effect persists until the end of your next turn. Otherwise, the effect ends.",
   "Tentacles of Cryonax Secondary Power": "Standard Action · Melee 2 — Target: One enemy. Attack: Charisma vs. Reflex. Hit: 3d6 + Charisma modifier cold damage, the tentacle pulls the target 1 square, and the target is grabbed (save ends). Miss: Half damage."
  }
 },
 "Intellect Prism": {
  "id": "6a032ecc-6486-4fb5-af5e-516dcce23e57",
  "internalId": "ID_FMP_POWER_13328",
  "usage": "Daily",
  "actionType": "Minor Action",
  "attackType": "Ranged",
  "rangeLine": "Ranged 5",
  "keywords": [
   "Conjuration",
   "Psionic"
  ],
  "className": "Psion",
  "level": 6,
  "fields": {
   "Level": "6",
   "Effect": "You conjure an intellect prism in an unoccupied square within range. The prism lasts until the end of the encounter or until you dismiss it as a minor action. You can use your attack powers as if you were in the prism's space. As a move action, you can move the prism a number of squares equal to your Intelligence modifier. While the prism is adjacent to you, you gain a +3 bonus to Perception checks.\r\tThe prism can be targeted by melee and ranged attacks. It has a +4 bonus to all defenses and hit points equal to your healing surge value. If the prism drops to 0 hit points, it is destroyed and you are dazed until the end of your next turn."
  }
 },
 "Void Shard": {
  "id": "72100f54-354f-4ebd-8b90-4482ec6d30c4",
  "internalId": "ID_FMP_POWER_13464",
  "usage": "At-Will",
  "actionType": "Standard action",
  "attackType": "Ranged",
  "rangeLine": "Ranged 10",
  "keywords": [
   "Augmentable",
   "Conjuration",
   "Force",
   "Implement",
   "Psionic"
  ],
  "className": "Psion",
  "level": 13,
  "fields": {
   "Level": "13",
   "Effect": "You conjure a void shard in an unoccupied square within range. Any creature that starts its turn adjacent to the shard is slowed until the end of its turn. At the start of your next turn, the shard disappears and you use the Void Shard Attack power.",
   "Augment": "1",
   "Hit (Augment 1)": "The void shard pulls the target 3 squares.",
   "Attack (Augment 1)": "Intelligence vs. Reflex",
   "Effect (Augment 1)": "As above, and when the void shard is conjured, it uses the Void Shard Attack power as a free action, with the range Close burst 3.",
   "Target (Augment 1)": "Each enemy in burst",
   "Void Shard Attack": "No Action · Close burst 3 centered on the square the shard occupied — Target: Each creature in burst. Attack: Intelligence vs. Fortitude. Hit: 1d8 + Intelligence modifier force damage, and the target falls prone."
  }
 },
 "Static Mote Attack": {
  "id": "788a8e9e-3476-460d-8821-6cbdd0bbbcf8",
  "internalId": "ID_FMP_POWER_13463",
  "usage": "At-Will",
  "actionType": "No Action",
  "attackType": "Close",
  "rangeLine": "Close burst 3 centered on the square the mote occupied",
  "keywords": [
   "Augmentable",
   "Conjuration",
   "Implement",
   "Lightning",
   "Psionic"
  ],
  "className": null,
  "level": null,
  "fields": {
   "Hit": "1d6 + Intelligence modifier lightning damage.",
   "Attack": "Intelligence vs. Reflex",
   "Target": "Each creature in burst",
   "Augment": "1, 2",
   "Requirement": "This power follows the use of the power Static Mote.",
   "Hit (Augment 1)": "As above, and one target is pulled 1 square toward the center of the burst.",
   "Hit (Augment 2)": "2d6 + Intelligence modifier lightning damage."
  }
 },
 "Spellplague Guardians": {
  "id": "79e3e93b-a36f-4822-83cc-6d63605e2019",
  "internalId": "ID_FMP_POWER_3507",
  "usage": "Daily",
  "actionType": "Standard action",
  "attackType": "Ranged",
  "rangeLine": "Ranged 10",
  "keywords": [
   "Arcane",
   "Conjuration"
  ],
  "className": "Spellscarred",
  "level": 22,
  "fields": {
   "Level": "22",
   "Effect": "You conjure five human-shaped creatures. Each occupies 1 square. When you take a move action, you can move each conjuration 3 squares. Enemies can't enter a square occupied by a conjured guardian, but allies can move through the guardians' spaces as if the guardians were allies. The conjured guardians grant cover to allies but not enemies."
  }
 },
 "Knights of Unyielding Valor": {
  "id": "821ee63a-2db1-4bfe-972c-066998bc7a5e",
  "internalId": "ID_FMP_POWER_957",
  "usage": "Daily",
  "actionType": "Standard Action",
  "attackType": null,
  "rangeLine": "You move each knights up to 2 squares.",
  "keywords": [
   "Conjuration",
   "Divine"
  ],
  "className": "Cleric",
  "level": 10,
  "fields": {
   "Level": "10",
   "Effect": "You conjure four ghostly knights, each occupying a different square within range. The knights last until the end of the encounter. They grant partial cover to you and your allies. Enemies can't enter the knights' spaces, but you and your allies can move through them.  The knights can't attack or be attacked or damaged.",
   " Attack Type": "You move each knights up to 2 squares."
  }
 },
 "Tentacles of Cryonax Secondary Power": {
  "id": "90bcf35e-8f13-4442-b1f2-b528e307e87a",
  "internalId": "ID_FMP_POWER_16264",
  "usage": "At-Will",
  "actionType": "Standard Action",
  "attackType": "Melee",
  "rangeLine": "Melee 2",
  "keywords": [
   "Arcane",
   "Cold",
   "Elemental",
   "Implement"
  ],
  "className": null,
  "level": null,
  "fields": {
   "Hit": "3d6 + Charisma modifier cold damage, the tentacle pulls the target 1 square, and the target is grabbed (save ends).",
   "Miss": "Half damage.",
   "Attack": "Charisma vs. Reflex",
   "Target": "One enemy",
   "Requirement": "The power Tentacles of Cryonax must be active in order to use this power.",
   " Each Failed Saving Throw": "5 cold damage."
  }
 },
 "Guardian Archons": {
  "id": "9261e96c-3ca7-4fc5-ab26-dced9d1df074",
  "internalId": "ID_FMP_POWER_16099",
  "usage": "Daily",
  "actionType": "Standard Action",
  "attackType": "Close",
  "rangeLine": "Close burst 5",
  "keywords": [
   "Arcane",
   "Conjuration",
   "Elemental"
  ],
  "className": "Primordial Adept",
  "level": 10,
  "fields": {
   "Level": "10",
   "Effect": "You conjure three elemental guardians, each in an unoccupied square in the burst. They remain until the end of your next turn. Enemies cannot enter the guardians' spaces, but you and your allies can move through them. You can make opportunity attacks through each guardian as if you occupied its square.",
   " Move Action": "You move each guardian up to 3 squares.",
   "Sustain Minor": "The guardians persist until the end of your next turn."
  }
 },
 "Shaped Consciousness": {
  "id": "bd26f8a1-74d5-4068-9d9f-523424a538cb",
  "internalId": "ID_FMP_POWER_13300",
  "usage": "Encounter",
  "actionType": "Minor Action",
  "attackType": "Close",
  "rangeLine": "Close burst 10",
  "keywords": [
   "Conjuration",
   "Psionic"
  ],
  "className": "Psion",
  "level": null,
  "fields": {
   "Effect": "You conjure a fragment of your consciousness in an unoccupied square in the burst. The fragment lasts until the end of the encounter or until you dismiss it as a minor action. The fragment occupies its square, and you and your allies can move through it. When you take a move action, you can also move your fragment a number of squares equal to your speed. You can see, hear, and use psion powers as if you were in your fragment's space.\r\tYour fragment can be attacked. If it takes any damage, it disappears. It is immune to your attacks."
  }
 },
 "Call Forth the Seven Keys": {
  "id": "dfde3931-ffe0-4ef7-b5fe-5d227295f454",
  "internalId": "ID_FMP_POWER_13421",
  "usage": "Daily",
  "actionType": "Standard action",
  "attackType": "Close",
  "rangeLine": "Close burst 10",
  "keywords": [
   "Conjuration",
   "Psionic"
  ],
  "className": "Eighth Seal",
  "level": 26,
  "fields": {
   "Level": "26",
   "Effect": "You conjure seven keybearers in unoccupied squares within range. Each keybearer lasts until the end of the encounter or until expended. A keybearer occupies its square, and you and your allies can move through it. A keybearer can be attacked. It has resist 20 to all damage and 1 hit point. When reduced to 0 hit points, it is destroyed. You can expend a keybearer as a free action during your turn to gain one of the following benefits. You can gain each benefit only once for each use of this power.\r* You and each ally within 3 squares of the keybearer can spend a healing surge.\r* You gain resist 15 to all damage until the end of your next turn.\r* You gain a +5 power bonus to all defenses until the end of your next turn.\r* You and each ally within 3 squares of the keybearer gain a +2 power bonus to attack rolls until the end of your next turn.\r* You and each ally within 5 squares of the keybearer gain a +5 power bonus to damage rolls until the end of your next turn.\r* You teleport 5 squares. Each ally within 5 squares of the keybearer can teleport 5 squares as a free action.\r* You and each ally who can see you or the keybearer are no longer dazed, dominated, or stunned."
  }
 },
 "Static Mote": {
  "id": "e7e4e88a-599e-4c48-a6f7-8ce9382e2110",
  "internalId": "ID_FMP_POWER_13462",
  "usage": "At-Will",
  "actionType": "Standard action",
  "attackType": "Ranged",
  "rangeLine": "Ranged 10",
  "keywords": [
   "Augmentable",
   "Conjuration",
   "Implement",
   "Lightning",
   "Psionic"
  ],
  "className": "Psion",
  "level": 1,
  "fields": {
   "Level": "1",
   "Effect": "You conjure a static mote in an unoccupied square within range. Any creature that starts its turn adjacent to the mote is slowed until the end of its turn. At the start of your next turn, the mote disappears and you use the Static Mote Attack power.",
   "Static Mote Attack": "No Action · Close burst 3 centered on the square the mote occupied — Target: Each creature in burst. Attack: Intelligence vs. Reflex. Hit: 1d6 + Intelligence modifier lightning damage."
  }
 }
} as const;
