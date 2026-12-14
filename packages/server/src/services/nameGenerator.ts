/**
 * Name generator — produces culturally appropriate D&D 4e character names
 * by syllable-based composition using race-specific tables.
 */

type NameTable = {
  masculine: string[][];
  feminine: string[][];
  neutral?: string[][];
  suffix?: string[];
};

// Each sub-array is a "syllable segment". One syllable is chosen from each segment
// that appears in the name pattern. The generator combines 2-3 segments.

const TABLES: Record<string, NameTable> = {
  human: {
    masculine: [
      ['Al', 'Ar', 'Bran', 'Cal', 'Dav', 'Edd', 'Gar', 'Har', 'Jak', 'Kar', 'Lan', 'Mar', 'Nor', 'Orn', 'Ren', 'Ser', 'Tan', 'Val', 'Wil'],
      ['an', 'ard', 'as', 'ath', 'den', 'don', 'en', 'eth', 'ian', 'ic', 'in', 'ius', 'on', 'or', 'us', 'yn'],
    ],
    feminine: [
      ['Ad', 'Al', 'Bri', 'Cas', 'Del', 'El', 'Fae', 'Isa', 'Jor', 'Kar', 'Lia', 'Mar', 'Nat', 'Pris', 'Ros', 'Sara', 'Ter', 'Val'],
      ['a', 'ae', 'ana', 'ane', 'ara', 'el', 'ella', 'ena', 'ia', 'ine', 'ira', 'ora', 'una', 'ya'],
    ],
    neutral: [
      ['Ash', 'Bay', 'Cier', 'Dawn', 'Eli', 'Fenn', 'Grey', 'Hale', 'Indra', 'Jay', 'Kael', 'Lark', 'Mar', 'North', 'Oak', 'Pax', 'Quinn', 'Reed', 'Sol', 'Teal'],
      ['', 'an', 'en', 'on', 'yn'],
    ],
  },

  elf: {
    masculine: [
      ['Aer', 'Aev', 'Alau', 'Cael', 'Ead', 'Eir', 'Fel', 'Gal', 'Hal', 'Ith', 'Kael', 'Lau', 'Mel', 'Naer', 'Oel', 'Pael', 'Quel', 'Raen', 'Syl', 'Tal', 'Vael', 'Zel'],
      ['aer', 'ael', 'an', 'ath', 'en', 'eth', 'ian', 'iel', 'ir', 'ith', 'on', 'rion', 'thor', 'wyn'],
    ],
    feminine: [
      ['Aeri', 'Anae', 'Cael', 'Dari', 'Eir', 'Esyl', 'Fael', 'Gaer', 'Iari', 'Kael', 'Laer', 'Maer', 'Naer', 'Oeri', 'Pael', 'Raer', 'Sael', 'Tael', 'Vael', 'Zaer'],
      ['a', 'ae', 'aen', 'aera', 'an', 'aria', 'el', 'ela', 'era', 'ia', 'iel', 'iera', 'ina', 'ira'],
    ],
  },

  eladrin: {
    masculine: [
      ['Aer', 'Alus', 'Caleth', 'Daen', 'Eaer', 'Fael', 'Galan', 'Hael', 'Ial', 'Jael', 'Kael', 'Lael', 'Maer', 'Nael', 'Oael', 'Pael', 'Rael', 'Sael', 'Tael', 'Uael', 'Vael', 'Waer', 'Xael', 'Yael', 'Zael'],
      ['', 'ael', 'aer', 'an', 'ath', 'dar', 'eth', 'ian', 'iel', 'ier', 'ior', 'ith', 'on', 'or', 'rian', 'rion'],
    ],
    feminine: [
      ['Aela', 'Caeli', 'Dael', 'Eaera', 'Faeli', 'Gael', 'Haeli', 'Iael', 'Kaela', 'Laeli', 'Maela', 'Naeli', 'Oaela', 'Paeli', 'Raela', 'Saeli', 'Taela', 'Vaeli', 'Waela', 'Zaeli'],
      ['a', 'ae', 'aela', 'aeli', 'aera', 'aeria', 'ela', 'elia', 'era', 'eria', 'ia', 'iela', 'iera', 'ila', 'ira'],
    ],
  },

  dwarf: {
    masculine: [
      ['Bar', 'Bok', 'Brun', 'Dal', 'Dur', 'Fal', 'Flint', 'Gon', 'Gor', 'Hal', 'Har', 'Kel', 'Kor', 'Krak', 'Mar', 'Mor', 'Nar', 'Nor', 'Rak', 'Rum', 'Ston', 'Thor', 'Tor', 'Ug', 'Wor'],
      ['ak', 'al', 'ar', 'dim', 'din', 'dor', 'gar', 'grim', 'in', 'ir', 'ok', 'on', 'or', 'rak', 'rim', 'rin', 'thak', 'thor', 'uk', 'ul', 'un'],
    ],
    feminine: [
      ['Ama', 'Bera', 'Dal', 'Dura', 'Fara', 'Gara', 'Gunda', 'Hala', 'Kara', 'Mara', 'Nala', 'Raga', 'Rika', 'Sura', 'Tala', 'Tura', 'Una', 'Vara'],
      ['a', 'al', 'alda', 'ara', 'da', 'dis', 'en', 'ika', 'ilda', 'in', 'ira', 'na', 'ra', 'rika', 'rina', 'unda', 'ura'],
    ],
  },

  halfling: {
    masculine: [
      ['Andry', 'Bar', 'Bram', 'Cal', 'Cor', 'Del', 'Fin', 'Garr', 'Hal', 'Jar', 'Kel', 'Lin', 'Mer', 'Nim', 'Pip', 'Rob', 'Sam', 'Tan', 'Tom', 'Wal'],
      ['ber', 'bo', 'by', 'der', 'dle', 'fen', 'kin', 'ley', 'lin', 'lo', 'luck', 'ly', 'pin', 'rin', 'son', 'ton', 'wick', 'win'],
    ],
    feminine: [
      ['Amble', 'Bell', 'Briar', 'Calli', 'Delia', 'Elda', 'Fenla', 'Gilsa', 'Holly', 'Ivy', 'Josie', 'Larra', 'Maisie', 'Nella', 'Pippa', 'Rosa', 'Sandy', 'Tilly', 'Willa'],
      ['', 'a', 'belle', 'berry', 'blossom', 'brook', 'fen', 'field', 'flower', 'foot', 'hollow', 'lane', 'lee', 'light', 'rose'],
    ],
  },

  dragonborn: {
    masculine: [
      ['Akmenos', 'Balasar', 'Bharash', 'Donaar', 'Ghesh', 'Heskan', 'Kriv', 'Medrash', 'Mehen', 'Nadarr', 'Pandjed', 'Patrin', 'Rhogar', 'Shamash', 'Shedinn', 'Tarhun', 'Torinn'],
      ['', 'ak', 'an', 'arr', 'ash', 'ax', 'in', 'rr', 'us', 'ynn'],
    ],
    feminine: [
      ['Akra', 'Biri', 'Daar', 'Farideh', 'Harann', 'Havilar', 'Jheri', 'Kava', 'Korinn', 'Mishann', 'Nala', 'Perra', 'Raiann', 'Sora', 'Surina', 'Thava', 'Uadjit'],
      ['', 'a', 'an', 'ara', 'ari', 'inn', 'ira', 'ith', 'ora'],
    ],
    suffix: ['Clethtinthiallor', 'Daardendrian', 'Delmirev', 'Drachedandion', 'Fenkenkabradon', 'Kepeshkmolik', 'Kerrhylon', 'Kimbatuul', 'Linxakasendalor', 'Myastan', 'Nemmonis', 'Norixius', 'Ophinshtalajiir', 'Prexijandilin', 'Shestendeliath', 'Turnuroth', 'Verthisathurgiesh', 'Yarjerit'],
  },

  tiefling: {
    masculine: [
      ['Akmenos', 'Amnon', 'Barakas', 'Damakos', 'Ekemon', 'Iados', 'Kairon', 'Leucis', 'Melech', 'Mordai', 'Morthos', 'Pelaios', 'Skamos', 'Therai'],
      ['', 'an', 'as', 'ios', 'is', 'os', 'us'],
    ],
    feminine: [
      ['Akta', 'Anakis', 'Bryseis', 'Criella', 'Damaia', 'Ea', 'Kallista', 'Lerissa', 'Makaria', 'Nemeia', 'Orianna', 'Phelaia', 'Rieta', 'Tabia', 'Vrinn'],
      ['', 'a', 'ae', 'an', 'ara', 'aria', 'ia', 'ira', 'ona'],
    ],
  },

  'half-elf': {
    masculine: [
      ['Aer', 'Bran', 'Cal', 'Del', 'Eir', 'Gar', 'Hal', 'Kar', 'Lan', 'Mel', 'Nor', 'Ren', 'Ser', 'Tal', 'Val'],
      ['ael', 'an', 'ar', 'den', 'eth', 'ian', 'iel', 'in', 'on', 'or', 'us', 'wyn'],
    ],
    feminine: [
      ['Aer', 'Bri', 'Cael', 'Del', 'Eir', 'Fael', 'Iari', 'Kael', 'Laer', 'Mar', 'Naer', 'Ros', 'Sael', 'Tael', 'Val'],
      ['a', 'ae', 'aen', 'ana', 'aria', 'el', 'ela', 'ia', 'iel', 'ina', 'ira'],
    ],
  },

  'half-orc': {
    masculine: [
      ['Arr', 'Bak', 'Dak', 'Dur', 'Gak', 'Gob', 'Har', 'Kagh', 'Mor', 'Nag', 'Rak', 'Sar', 'Targ', 'Ug', 'Var', 'Worg', 'Zag'],
      ['ag', 'ak', 'ar', 'at', 'ga', 'gash', 'gor', 'grak', 'il', 'ish', 'it', 'nag', 'nak', 'rag', 'rak', 'uk'],
    ],
    feminine: [
      ['Asha', 'Brega', 'Dagra', 'Durga', 'Grenda', 'Harsha', 'Kara', 'Mara', 'Nara', 'Orah', 'Raga', 'Sarga', 'Targa', 'Urga', 'Varga', 'Warga'],
      ['', 'a', 'ah', 'ara', 'ga', 'ika', 'ira', 'na', 'ra', 'sha'],
    ],
  },

  gnome: {
    masculine: [
      ['Alston', 'Alvyn', 'Boddynock', 'Brocc', 'Burgell', 'Dimble', 'Eldon', 'Erky', 'Fonkin', 'Frug', 'Gerbo', 'Gimble', 'Glim', 'Jebeddo', 'Kellen', 'Namfoodle', 'Orryn', 'Roondar', 'Seebo', 'Sindri', 'Warryn', 'Wrenn', 'Zook'],
      ['', 'ble', 'dor', 'er', 'kin', 'lin', 'nock', 'tle', 'wick'],
    ],
    feminine: [
      ['Bimpnottin', 'Breena', 'Caramip', 'Carlin', 'Donella', 'Duvamil', 'Ella', 'Ellyjobell', 'Ellywick', 'Lilli', 'Loopmottin', 'Lorilla', 'Mardnab', 'Nissa', 'Nyx', 'Oda', 'Orla', 'Roywyn', 'Shamil', 'Tana', 'Waywocket', 'Zanna'],
      ['', 'a', 'belle', 'kin', 'la', 'lin', 'lyn', 'na'],
    ],
  },

  shifter: {
    masculine: [
      ['Brandt', 'Dorn', 'Erris', 'Garro', 'Hyatt', 'Jakk', 'Korryn', 'Larko', 'Morran', 'Nass', 'Oryen', 'Prynn', 'Rend', 'Sarn', 'Tagg', 'Unnar', 'Vass', 'Wyck'],
      ['', 'an', 'ar', 'en', 'er', 'in', 'on', 'or', 'yn'],
    ],
    feminine: [
      ['Ayla', 'Bria', 'Calla', 'Denna', 'Erra', 'Galla', 'Hessa', 'Inya', 'Kessa', 'Lyra', 'Mara', 'Nyla', 'Orla', 'Pella', 'Rella', 'Sela', 'Tara', 'Ulla', 'Vella', 'Wyla'],
      ['', 'a', 'ar', 'el', 'en', 'era', 'ia', 'na', 'ra'],
    ],
  },
};

// Fallback for unknown races
const FALLBACK_TABLE = TABLES.human;

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function generateName(table: NameTable, gender: 'masculine' | 'feminine' | 'neutral'): string {
  let segments: string[][];
  if (gender === 'neutral' && table.neutral) {
    segments = table.neutral;
  } else if (gender === 'feminine') {
    segments = table.feminine;
  } else {
    segments = table.masculine;
  }

  // Pick 2 segments for simple names, occasionally 3 for longer races
  const parts: string[] = segments.map(seg => pick(seg));
  return capitalize(parts.join(''));
}

export function generateNames(
  raceName: string,
  count = 10,
): string[] {
  const key = raceName.toLowerCase().trim();
  const table = TABLES[key] ?? FALLBACK_TABLE;

  const names: string[] = [];
  const genders: Array<'masculine' | 'feminine' | 'neutral'> = ['masculine', 'feminine', 'neutral'];
  const usedSet = new Set<string>();

  let attempts = 0;
  while (names.length < count && attempts < count * 5) {
    attempts++;
    const gender = genders[attempts % 3];
    const name = generateName(table, gender);
    if (!usedSet.has(name) && name.length >= 3) {
      usedSet.add(name);

      // For Dragonborn, occasionally add clan surname
      if (key === 'dragonborn' && table.suffix && Math.random() < 0.4) {
        names.push(`${name} ${pick(table.suffix)}`);
      } else {
        names.push(name);
      }
    }
  }

  return names;
}
