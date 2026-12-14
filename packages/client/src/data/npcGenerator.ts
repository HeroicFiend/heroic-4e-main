/**
 * NPC generator tables (roadmap B6) — table-driven, zero AI, all
 * original text. Names lean on each race's published PHRASING STYLE
 * (dwarven consonance, eladrin liquids) without copying any printed
 * name. The point is a playable NPC in one click: name, hook, voice.
 */

export type NpcCulture = 'human' | 'dwarf' | 'elf' | 'eladrin' | 'halfling' | 'tiefling' | 'dragonborn' | 'goblinoid';

const GIVEN: Record<NpcCulture, string[]> = {
  human: ['Aldric', 'Bess', 'Corvin', 'Dara', 'Edwin', 'Fenna', 'Garrick', 'Hesta', 'Ivo', 'Jehanne', 'Kellan', 'Lysa', 'Marek', 'Nolla', 'Osric', 'Petra', 'Quill', 'Rosalind', 'Stefan', 'Tamsin'],
  dwarf: ['Baern', 'Dagna', 'Falrik', 'Gerda', 'Hobark', 'Ingra', 'Korgan', 'Lodi', 'Morgra', 'Norbek', 'Ovina', 'Rurik', 'Sannl', 'Thraya', 'Ulfgar', 'Vistra'],
  elf: ['Aravel', 'Birel', 'Caelthas', 'Deshanna', 'Faelar', 'Ielenia', 'Koreth', 'Lathai', 'Myriani', 'Naeryn', 'Sariel', 'Thalior', 'Vaelin', 'Ylsara'],
  eladrin: ['Aelar', 'Bryseis', 'Cyshaeryn', 'Elowen', 'Faerdaith', 'Ilbryen', 'Lliara', 'Maerthalis', 'Qildor', 'Sylvaris', 'Thaeriel', 'Vestele'],
  halfling: ['Alton', 'Bree', 'Cade', 'Dell', 'Eppie', 'Finnan', 'Gilly', 'Hobb', 'Jilly', 'Kip', 'Lidda', 'Merla', 'Nedda', 'Pim', 'Rosco', 'Tuck'],
  tiefling: ['Akmenos', 'Bryseis', 'Damaia', 'Ekemon', 'Ferocity', 'Hope', 'Kairon', 'Levity', 'Makaria', 'Nemeia', 'Quiet', 'Sorrow', 'Therai', 'Valor'],
  dragonborn: ['Arjhan', 'Biri', 'Donaar', 'Farideh', 'Ghesh', 'Harann', 'Kavaki', 'Medrash', 'Nala', 'Pandjed', 'Sora', 'Torinn'],
  goblinoid: ['Brak', 'Dredz', 'Grizna', 'Hurkul', 'Krug', 'Maglub', 'Nazka', 'Rilk', 'Skagg', 'Vrek', 'Yeek', 'Zolgra'],
};

const FAMILY: Record<NpcCulture, string[]> = {
  human: ['Ashdown', 'Blackbridge', 'Crowley', 'Dunmore', 'Fairwater', 'Grimsby', 'Hartwell', 'Ironfield', 'Marsh', 'Northgate', 'Pike', 'Reedholm', 'Stonecroft', 'Thatcher', 'Vane', 'Weller'],
  dwarf: ['Anvilborn', 'Bronzebeard', 'Coalbrow', 'Deepdelver', 'Emberkeg', 'Flintguard', 'Goldvein', 'Hammerfall', 'Ironboot', 'Mithralheart', 'Orewarden', 'Stonefist'],
  elf: ['Autumnmist', 'Briarsong', 'Dawnwhisper', 'Gladeguard', 'Moonbrook', 'Nightpetal', 'Silverfrond', 'Swiftarrow', 'Thornweave', 'Wildwalker'],
  eladrin: ['of the Autumn Court', 'of the Glimmering Vale', 'Duskmantle', 'Feystride', 'Gloamsong', 'Starweft', 'Twilightbloom', 'of the Silver Spires'],
  halfling: ['Applebough', 'Bramblefoot', 'Copperkettle', 'Duskmeadow', 'Greenbottle', 'Hilltopple', 'Merryweather', 'Nimblefingers', 'Riverbend', 'Teacake', 'Underbough'],
  tiefling: ['Blackmark', 'Cindershade', 'Duskthorn', 'Embervein', 'Hellsworth', 'Nightbrand', 'Rednail', 'Vexley'],
  dragonborn: ['Clan Daardendrian', 'Clan Kerrhylon', 'Clan Myastan', 'Clan Ophinshtalajiir', 'Clan Verthisathurgiesh', 'Clan Yarjerit'],
  goblinoid: ['of the Broken Fang', 'of the Red Moon tribe', 'Skullsplitter', 'of the Rusted Blade', 'Three-Knives', 'the Unwashed'],
};

export const QUIRKS = [
  'counts coins twice, always',
  'quotes a dead mentor constantly',
  'terrified of open water',
  'collects teeth from "monsters" (mostly cows)',
  'speaks to their mule like a business partner',
  'laughs at danger — nervously, and too long',
  'never sits with their back to a door',
  'convinced the moon is getting closer',
  'keeps a list of everyone who owes them a favor',
  'smells faintly of a different city',
  'wears mourning clothes for someone they won\'t name',
  'chews juniper sprigs to hide ale on the breath',
  'insists on shaking hands with everyone, twice',
  'hums old war marches while thinking',
  'can\'t resist correcting anyone\'s grammar',
  'carries a locked box and no key',
  'claims to have died once, "briefly"',
  'feeds every stray animal in sight',
  'refuses to say the name of the local lord',
  'writes everything down in a cipher',
  'always eating an apple, never seen buying one',
  'flinches at the sound of bells',
  'brags about a famous cousin nobody\'s heard of',
  'keeps looking at the door like they\'re expecting someone',
];

export const MOTIVES = [
  'needs coin fast for a debt they won\'t explain',
  'wants revenge dressed up as justice',
  'is protecting a sibling who did something terrible',
  'dreams of buying back the family farm',
  'serves a patron they\'ve never met in person',
  'wants to be famous — the method is negotiable',
  'is fleeing an arranged marriage',
  'believes a prophecy is about them (it isn\'t)',
  'is quietly dying and setting affairs in order',
  'wants the adventurers gone before they dig too deep',
  'is an informant for the local watch',
  'lost everything in the last war and wants it back',
  'is looking for an heir to a strange inheritance',
  'smuggles something harmless and guards the secret fiercely',
  'genuinely just wants to help — which is suspicious',
  'is in love with someone across a feud line',
];

export const VOICES = [
  'gravelly, drops the ends of words',
  'overly formal, uses full names',
  'fast and quiet, like sharing secrets',
  'booming, everything is an announcement',
  'slow and deliberate, long pauses',
  'sing-song, ends sentences upward?',
  'clipped military cadence',
  'warm and motherly, calls everyone "dear"',
  'monotone except when money comes up',
  'constantly trailing off mid-…',
  'whistles s\'s through a missing tooth',
  'theatrical, third-person asides',
];

export interface GeneratedNpc {
  name: string;
  culture: NpcCulture;
  quirk: string;
  motive: string;
  voice: string;
}

const pick = <T>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)];

export const NPC_CULTURES = Object.keys(GIVEN) as NpcCulture[];

export function generateNpc(culture?: NpcCulture | 'any'): GeneratedNpc {
  const c: NpcCulture = !culture || culture === 'any' ? pick(NPC_CULTURES) : culture;
  return {
    name: `${pick(GIVEN[c])} ${pick(FAMILY[c])}`,
    culture: c,
    quirk: pick(QUIRKS),
    motive: pick(MOTIVES),
    voice: pick(VOICES),
  };
}
