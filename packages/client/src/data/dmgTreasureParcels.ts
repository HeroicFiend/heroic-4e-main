/**
 * 0.8.366 (ujjgJfqs — "More Randomized Treasure"): the monetary treasure parcels printed in the
 * Dungeon Master's Guide, pp. 126-129 ("Treasure Parcels", Heroic / Paragon / Epic Tier Treasure Parcels), as data.
 * The compendium does not hold these lists, so they live here, transcribed from the book.
 *
 * Per party level: the printed total, and parcels 5-10 in order. Each parcel is printed "three different ways"
 * (DMG p.126, "Mix") — the coin amount first, then the same value as gems, art objects and potions. The strings are
 * the printed ones with three print slips normalised: "twp" read as "two" (level 18), a stray full stop for ", or"
 * (level 29), and spacing around "+".
 *
 * The printed parcels balance their potions at healing 50 gp, vitality 1,000 gp, recovery 25,000 gp and life
 * 100,000 gp (the compendium's potion of life is 125,000 gp; the DMG's parcels count it at 100,000).
 *
 * A handful of printed alternatives do not add up to their parcel's coin value (levels 23, 26, 27, 29 — print
 * errors in the book). utils/parcelCoin.ts never offers an alternative whose value differs from the parcel's coin
 * amount, and tests/unit/r366-t-treasure.test.ts pins exactly which ones those are.
 */
export interface DmgParcelLevel {
  /** As printed: "720 gp" … "250,000 gp", then "4,500 pp" … "62,500 pp" in the epic tier. */
  total: string;
  /** Parcels 5-10; each a list of printed alternatives, the coin amount first. */
  parcels: string[][];
}

export const DMG_TREASURE_PARCELS: Record<number, DmgParcelLevel> = {
  1: { total: '720 gp', parcels: [
    ["200 gp", "two 100 gp gems", "two potions of healing + 100 gp"],
    ["180 gp", "one 100 gp gem + 80 gp", "one potion of healing + 130 gp"],
    ["120 gp", "one 100 gp gem + 20 gp", "one potion of healing + 70 gp"],
    ["120 gp", "100 gp + 200 sp", "one 100 gp gem + 200 sp"],
    ["60 gp", "one potion of healing + 10 gp", "50 gp + 100 sp"],
    ["40 gp", "400 sp", "30 gp + 100 sp"],
  ] },
  2: { total: '1,040 gp', parcels: [
    ["290 gp", "two 100 gp gems + 90 gp", "two potions of healing + 190 gp"],
    ["260 gp", "one 250 gp art object + 10 gp", "two potions of healing + one 100 gp gem + 60 gp"],
    ["170 gp", "one 100 gp gem + 70 gp", "one 100 gp gem + one potion of healing + 20 gp"],
    ["170 gp", "150 gp + 200 sp", "one 100 gp gem + 70 gp"],
    ["90 gp", "one potion of healing + 40 gp", "60 gp + 300 sp"],
    ["60 gp", "30 gp + 300 sp", "one potion of healing + 10 gp"],
  ] },
  3: { total: '1,355 gp', parcels: [
    ["380 gp", "one 250 gp art object + 130 gp", "two potions of healing + two 100 gp gems + 80 gp"],
    ["340 gp", "three 100 gp gems + 40 gp", "one potion of healing + one 250 gp art object + 40 gp"],
    ["225 gp", "two 100 gp gems + 25 gp", "one 100 gp gem + one potion of healing + 75 gp"],
    ["225 gp", "two 100 gp gems + 250 sp", "180 gp + 450 sp"],
    ["110 gp", "one potion of healing + 60 gp", "80 gp + 300 sp"],
    ["75 gp", "50 gp + 250 sp", "one potion of healing + 25 gp"],
  ] },
  4: { total: '1,680 gp', parcels: [
    ["470 gp", "one 250 gp art object + two potions of healing + 120 gp", "four 100 gp gems + 70 gp"],
    ["420 gp", "one 250 gp art object + 170 gp", "three 100 gp gems + one potion of healing + 70 gp"],
    ["280 gp", "two 100 gp gems + 80 gp", "one 100 gp gem + two potions of healing + 80 gp"],
    ["280 gp", "one 250 gp art object + 30 gp", "250 gp + 300 sp"],
    ["140 gp", "one 100 gp gem + 40 gp", "one potion of healing + 90 gp"],
    ["90 gp", "50 gp + 400 sp", "one potion of healing + 40 gp"],
  ] },
  5: { total: '2,000 gp', parcels: [
    ["550 gp", "two 250 gp art objects + 50 gp", "one 500 gp gem + 50 gp"],
    ["500 gp", "one 250 gp art object + 250 gp", "five 100 gp gems"],
    ["340 gp", "three 100 gp gems + 40 gp", "one 250 gp art object + one potion of healing + 40 gp"],
    ["340 gp", "one 250 gp art object + 90 gp", "300 gp + 400 sp"],
    ["160 gp", "one 100 gp gem + 60 gp", "one potion of healing + 110 gp"],
    ["110 gp", "one 100 gp gem + 10 gp", "one potion of healing + 60 gp"],
  ] },
  6: { total: '3,600 gp', parcels: [
    ["1,000 gp", "one 500 gp gem + one 250 gp art object + 250 gp", "two 250 gp art objects + 500 gp"],
    ["900 gp", "one 500 gp gem + 400 gp", "one 250 gp art object + 650 gp"],
    ["600 gp", "four 100 gp gems + 200 gp", "one 250 gp art object + two potions of healing + 250 gp"],
    ["600 gp", "two 250 gp art objects + 100 gp", "two 100 gp gems + 400 gp"],
    ["300 gp", "one 250 gp art object + 50 gp", "one potion of healing + two 100 gp gems + 50 gp"],
    ["200 gp", "two 100 gp gems", "two potions of healing + 100 gp"],
  ] },
  7: { total: '5,200 gp', parcels: [
    ["1,500 gp", "two 500 gp gems + 500 gp", "one 1,000 gp gem + 500 gp"],
    ["1,300 gp", "one 500 gp gem + 800 gp", "five 250 gp art objects + one potion of healing"],
    ["850 gp", "three 250 gp art objects + two potions of healing", "six 100 gp gems + 250 gp"],
    ["850 gp", "two 250 gp art objects + 350 gp", "four 100 gp gems + 450 gp"],
    ["400 gp", "one 250 gp art object + 150 gp", "three potions of healing + 250 gp"],
    ["300 gp", "one 250 gp art object + 50 gp", "three 100 gp gems"],
  ] },
  8: { total: '6,800 gp', parcels: [
    ["1,900 gp", "one 1,000 gp gem + 900 gp", "one 1,500 gp art object + 400 gp"],
    ["1,700 gp", "one 1,500 gp art object + 200 gp", "three 500 gp gems + 200 gp"],
    ["1,100 gp", "two 500 gp gems + 100 gp", "one 1,000 gp gem + 100 gp"],
    ["1,100 gp", "two 250 gp art objects + 600 gp", "eleven 100 gp gems"],
    ["600 gp", "one 500 gp gem + 100 gp", "two 250 gp art objects + one 100 gp gem"],
    ["400 gp", "one 250 gp art object + 150 gp", "four 100 gp gems"],
  ] },
  9: { total: '8,400 gp', parcels: [
    ["2,400 gp", "two 1,000 gp gems + 400 gp", "one 1,500 gp art object + 900 gp"],
    ["2,100 gp", "four 500 gp gems + 100 gp", "one 1,500 gp art object + 600 gp"],
    ["1,400 gp", "one 1,000 gp gem + 400 gp", "four 250 gp art objects + 400 gp"],
    ["1,400 gp", "two 500 gp gems + 400 gp", "three 250 gp art objects + 650 gp"],
    ["700 gp", "seven 100 gp gems", "five potions of healing + 450 gp"],
    ["400 gp", "four 100 gp gems", "one 250 gp art object + 150 gp"],
  ] },
  10: { total: '10,000 gp', parcels: [
    ["2,800 gp", "one 2,500 gp art object + 300 gp", "two 1,000 gp gems + 800 gp"],
    ["2,500 gp", "one 1,500 gp art object + one 1,000 gp gem", "two 1,000 gp gems + one 500 gp gem"],
    ["1,700 gp", "one 1,000 gp gem + 700 gp", "one 1,500 gp art object + 200 gp"],
    ["1,700 gp", "one 1,500 gp art object + two 100 gp gems", "six 250 gp art objects + 200 gp"],
    ["800 gp", "three 250 gp art objects + 50 gp", "eight 100 gp gems"],
    ["500 gp", "two 250 gp art objects", "one 500 gp gem"],
  ] },
  11: { total: '18,000 gp', parcels: [
    ["5,000 gp", "two 2,500 gp art objects", "one 5,000 gp gem"],
    ["4,000 gp", "four 1,000 gp gems", "two 1,500 gp art objects + one 1,000 gp gem"],
    ["3,000 gp", "two 1,500 gp art objects", "three 1,000 gp gems"],
    ["3,000 gp", "one 2,500 gp art object + 500 gp", "one potion of vitality + two 1,000 gp gems"],
    ["2,000 gp", "two 1,000 gp gems", "one 1,500 gp art object + 500 gp"],
    ["1,000 gp", "two 500 gp gems", "one potion of vitality"],
  ] },
  12: { total: '26,000 gp', parcels: [
    ["7,200 gp", "one 5,000 gp gem + two 1,000 gp gems + 200 gp", "seven 1,000 gp gems + 200 gp"],
    ["7,000 gp", "seven 1,000 gp gems", "two 2,500 gp art objects + 2,000 gp"],
    ["4,400 gp", "two 1,500 gp art objects + 1,400 gp", "four 1,000 gp gems + 400 gp"],
    ["4,400 gp", "one 2,500 gp art object + one 1,500 gp art object + 400 gp", "one potion of vitality + three 1,000 gp gems + 400 gp"],
    ["2,000 gp", "two 1,000 gp gems", "one 1,500 gp art object + 500 gp"],
    ["1,000 gp", "one 1,000 gp gem", "one potion of vitality"],
  ] },
  13: { total: '34,000 gp', parcels: [
    ["9,500 gp", "one 7,500 gp art object + 2,000 gp", "three 2,500 gp art objects + two potions of vitality"],
    ["8,500 gp", "three 2,500 gp art objects + 1,000 gp", "eight 1,000 gp gems + one 500 gp gem"],
    ["5,700 gp", "two 2,500 gp art objects + 700 gp", "one 5,000 gp gem + 700 gp"],
    ["5,700 gp", "three 1,500 gp art objects + 1,200 gp", "five 1,000 gp gems + one 500 gp gem + 200 gp"],
    ["2,800 gp", "one 2,500 gp art object + 300 gp", "two potions of vitality + 800 gp"],
    ["1,800 gp", "one 1,000 gp gem + 800 gp", "one 1,500 gp art object + 300 gp"],
  ] },
  14: { total: '42,000 gp', parcels: [
    ["12,000 gp", "120 pp", "four 2,500 gp art objects + 2,000 gp"],
    ["10,000 gp", "two 5,000 gp gems", "one 7,500 gp art object + one 2,500 gp art object"],
    ["7,000 gp", "one 5,000 gp gem + two 1,000 gp gems", "four 1,500 gp art objects + 1,000 gp"],
    ["7,000 gp", "one 5,000 gp gem + two potions of vitality", "seven 1,000 gp gems"],
    ["4,000 gp", "one 2,500 gp art object + one 1,500 gp art object", "two 1,500 gp art objects + 1,000 gp"],
    ["2,000 gp", "two 1,000 gp gems", "one 1,000 gp gem + one potion of vitality"],
  ] },
  15: { total: '50,000 gp', parcels: [
    ["14,000 gp", "140 pp", "one 7,500 gp art object + one 5,000 gp gem + one 1,500 gp art object"],
    ["12,000 gp", "120 pp", "one 7,500 gp art object + 4,500 gp"],
    ["8,500 gp", "one 7,500 gp art object + 1,000 gp", "one 7,500 gp art object + one 1,000 gp gem"],
    ["8,500 gp", "one 5,000 gp gem + one 2,500 gp art object + 1,000 gp", "eight 1,000 gp gems + 500 gp"],
    ["5,000 gp", "one 5,000 gp gem", "one 2,500 gp art object + one 1,500 gp art object + one potion of vitality"],
    ["2,000 gp", "two potions of vitality", "two 1,000 gp gems"],
  ] },
  16: { total: '90,000 gp', parcels: [
    ["25,000 gp", "250 pp", "five 5,000 gp gems"],
    ["22,000 gp", "220 pp", "two 7,500 gp art objects + one 5,000 gp gem + 2,000 gp"],
    ["15,000 gp", "two 7,500 gp art objects", "three 5,000 gp gems"],
    ["15,000 gp", "one 7,500 gp art object + one 5,000 gp gem + two potions of vitality + 500 gp", "four 2,500 gp art objects + one 5,000 gp gem"],
    ["8,000 gp", "one 5,000 gp gem + one 2,500 gp art object + 500 gp", "one 7,500 gp art object + 500 gp"],
    ["5,000 gp", "one 5,000 gp gem", "two 1,500 gp art objects + two potions of vitality"],
  ] },
  17: { total: '130,000 gp', parcels: [
    ["36,000 gp", "360 pp", "two 15,000 gp art objects + one 5,000 gp gem + one potion of vitality"],
    ["33,000 gp", "330 pp", "four 7,500 gp art objects + three 1,000 gp gems"],
    ["22,000 gp", "220 pp", "four 5,000 gp gems + two 1,000 gp gems"],
    ["22,000 gp", "two 7,500 gp art objects + one 5,000 gp gem + 2,000 gp", "four 5,000 gp gems + two potions of vitality"],
    ["11,000 gp", "two 5,000 gp gems + 1,000 gp", "one 7,500 gp art object + two potions of vitality + 1,500 gp"],
    ["6,000 gp", "one 5,000 gp gem + 1,000 gp", "four 1,500 gp art objects"],
  ] },
  18: { total: '170,000 gp', parcels: [
    ["48,000 gp", "480 pp", "three 15,000 gp art objects + one 2,500 gp art object + 500 gp"],
    ["42,000 gp", "420 pp", "two 15,000 gp art objects + two 5,000 gp gems + 2,000 gp"],
    ["29,000 gp", "290 pp", "three 7,500 gp art objects + one 5,000 gp gem + one 1,500 gp art object"],
    ["29,000 gp", "five 5,000 gp gems + 4,000 gp", "one 15,000 gp art object + one 7,500 gp art object + three potions of vitality + 3,500 gp"],
    ["15,000 gp", "three 5,000 gp gems", "two 7,500 gp art objects"],
    ["7,000 gp", "one 5,000 gp gem + two potions of vitality", "seven 1,000 gp gems"],
  ] },
  19: { total: '210,000 gp', parcels: [
    ["60,000 gp", "600 pp", "four 15,000 gp art objects"],
    ["52,000 gp", "520 pp", "three 15,000 gp art objects + seven 1,000 gp gems"],
    ["35,000 gp", "350 pp", "seven 5,000 gp gems"],
    ["35,000 gp", "four 7,500 gp art objects + one 5,000 gp gem", "two 15,000 gp art objects + three 1,000 gp gems + two potions of vitality"],
    ["18,000 gp", "one 15,000 gp art object + three potions of vitality", "three 5,000 gp gems + three 1,000 gp gems"],
    ["10,000 gp", "two 5,000 gp gems", "one 7,500 gp art object + one 2,500 gp art object"],
  ] },
  20: { total: '250,000 gp', parcels: [
    ["70,000 gp", "700 pp", "600 pp + two 5,000 gp gems"],
    ["61,000 gp", "610 pp", "four 15,000 gp art objects + 1,000 gp"],
    ["42,000 gp", "420 pp", "two 15,000 gp art objects + two 5,000 gp gems + 2,000 gp"],
    ["42,000 gp", "400 pp + two potions of vitality", "eight 5,000 gp gems + two 1,000 gp gems"],
    ["21,000 gp", "210 pp", "four 5,000 gp gems + one potion of vitality"],
    ["14,000 gp", "two 5,000 gp gems + one 2,500 gp art object + 1,500 gp", "one 7,500 gp art object + one 5,000 gp gem + one potion of vitality + 500 gp"],
  ] },
  21: { total: '4,500 pp', parcels: [
    ["1,250 pp", "two potions of recovery + one 50,000 gp art object + five 5,000 gp gems", "two 50,000 gp art objects + five 5,000 gp gems"],
    ["1,120 pp", "1,000 pp + two 5,000 gp gems + two potions of vitality", "one 50,000 gp art object + four 15,000 gp art objects + 2,000 gp"],
    ["750 pp", "five 15,000 gp art objects", "700 pp + one 5,000 gp gem"],
    ["750 pp", "600 pp + three 5,000 gp gems", "500 pp + one potion of recovery"],
    ["380 pp", "two 15,000 gp art objects + one 5,000 gp gem + three potions of vitality", "five 7,500 gp art objects + 500 gp"],
    ["250 pp", "five 5,000 gp gems", "three 7,500 gp art objects + 2,500 gp"],
  ] },
  22: { total: '6,500 pp', parcels: [
    ["1,800 pp", "1,500 pp + six 5,000 gp gems", "three 50,000 gp art objects + two 15,000 gp art objects"],
    ["1,600 pp", "1,000 pp + four 15,000 gp art objects", "three 50,000 gp art objects + two 5,000 gp gems"],
    ["1,100 pp", "600 pp + two potions of recovery", "two 50,000 gp art objects + two 5,000 gp gems"],
    ["1,100 pp", "500 pp + four 15,000 gp art objects", "600 pp + ten 5,000 gp gems"],
    ["550 pp", "one potion of recovery + six 5,000 gp gems", "seven 7,500 gp art objects + 25 pp"],
    ["350 pp", "two 15,000 gp art objects + one 5,000 gp gem", "seven 5,000 gp gems"],
  ] },
  23: { total: '8,500 pp', parcels: [
    ["2,400 pp", "2,000 pp + two 15,000 gp art objects + two 5,000 gp gems", "four 50,000 gp art objects + two 15,000 gp art objects + two 5,000 gp gems"],
    ["2,100 pp", "1,600 pp + one 50,000 gp art object", "two potions of recovery + four 15,000 gp art objects"],
    ["1,400 pp", "1,000 pp + one potion of recovery + one 15,000 gp art object", "two 50,000 gp art objects + two 15,000 gp art objects + two 5,000 gp gems"],
    ["1,400 pp", "450 pp + one 50,000 gp art object + three 15,000 gp art objects", "one potion of recovery + two 50,000 gp art objects + three 5,000 gp gems"],
    ["700 pp", "four 15,000 gp art objects + two 5,000 gp gems", "two potions of recovery + four 5,000 gp gems"],
    ["500 pp", "one potion of recovery + five 5,000 gp gems", "one 50,000 gp art object"],
  ] },
  24: { total: '10,500 pp', parcels: [
    ["3,000 pp", "one potion of life + 20 ad", "six 50,000 gp art objects"],
    ["2,500 pp", "20 ad + one potion of recovery + five 5,000 gp gems", "1,000 pp + three 50,000 gp art objects"],
    ["1,750 pp", "1,000 pp + one potion of recovery + one 50,000 gp art object", "15 ad + five 5,000 gp gems"],
    ["1,750 pp", "1,500 pp + one 15,000 gp art object + two 5,000 gp gems", "1,500 pp + one potion of recovery"],
    ["900 pp", "six 15,000 gp art objects", "one 50,000 gp art object + 400 pp"],
    ["600 pp", "two 15,000 gp art objects + one potion of recovery + 5,000 gp", "300 pp + six 5,000 gp gems"],
  ] },
  25: { total: '12,500 pp', parcels: [
    ["3,500 pp", "20 ad + one potion of life + one 50,000 gp art object", "30 ad + two potions of recovery"],
    ["3,200 pp", "20 ad + two potions of recovery + one 50,000 gp art object + 200 pp", "30 ad + four 5,000 gp gems"],
    ["2,000 pp", "20 ad", "10 ad + four 15,000 gp art objects + eight 5,000 gp gems"],
    ["2,000 pp", "1,000 pp + two 50,000 gp art objects", "four 50,000 gp art objects"],
    ["1,000 pp", "one potion of life", "twenty 5,000 gp gems"],
    ["800 pp", "five 15,000 gp art objects + one 5,000 gp gem", "one 50,000 gp art object + six 5,000 gp gems"],
  ] },
  26: { total: '22,500 pp', parcels: [
    ["6,250 pp", "50 ad + 750 pp + one 50,000 gp art object", "twelve 50,000 gp art objects + one potion of recovery"],
    ["5,600 pp", "40 ad + one potion of life + two potions of recovery + two 5,000 gp gems", "50 ad + one 50,000 gp art object + 1,000 pp"],
    ["3,750 pp", "20 ad + three potions of recovery + two 50,000 gp art objects", "30 ad + one 50,000 gp art object + five 5,000 gp gems"],
    ["3,750 pp", "20 ad + 1,750 pp", "one potion of life + 2,750 pp"],
    ["1,900 pp", "three 50,000 gp art objects + 400 pp", "15 ad + 400 pp"],
    ["1,250 pp", "10 ad + one potion of recovery", "one 50,000 gp art object + five 15,000 gp art objects"],
  ] },
  27: { total: '32,500 pp', parcels: [
    ["9,000 pp", "90 ad", "50 ad + one potion of life + six 50,000 gp art objects"],
    ["8,000 pp", "80 ad", "75 ad + two potions of recovery"],
    ["5,500 pp", "55 ad", "50 ad + 500 pp"],
    ["5,500 pp", "one potion of life + thirty 15,000 gp art objects", "50 ad + three 15,000 gp art objects + 500 pp"],
    ["2,800 pp", "25 ad + 300 pp", "25 ad + one potion of recovery + one 5,000 gp gem"],
    ["1,700 pp", "15 ad + 200 pp", "10 ad + four 15,000 gp art objects + two 5,000 gp gems"],
  ] },
  28: { total: '42,500 pp', parcels: [
    ["12,000 pp", "120 ad", "60 ad + two potions of life + eight 50,000 gp art objects"],
    ["10,000 pp", "100 ad", "50 ad + five 50,000 gp art objects + 2,500 pp"],
    ["7,200 pp", "70 ad + 200 pp", "35 ad + six 50,000 gp art objects + 700 pp"],
    ["7,200 pp", "50 ad + four 50,000 gp art objects + 200 pp", "60 ad + one potion of life + 200 pp"],
    ["3,600 pp", "35 ad + 100 pp", "six 50,000 gp art objects + two potions of recovery + 100 pp"],
    ["2,500 pp", "25 ad", "five 50,000 gp art objects"],
  ] },
  29: { total: '52,500 pp', parcels: [
    ["15,000 pp", "150 ad", "100 ad + one potion of life + six 50,000 gp art objects"],
    ["13,000 pp", "130 ad", "100 ad + 3,000 pp"],
    ["8,750 pp", "85 ad + 250 pp", "40 ad + two potions of life + three potions of recovery + four 50,000 gp art objects"],
    ["8,750 pp", "55 ad + two potions of life + 1,250 pp", "60 ad + two potions of life + 750 pp"],
    ["4,500 pp", "45 ad", "30 ad + two 50,000 gp art objects + two potions of recovery"],
    ["2,500 pp", "25 ad", "15 ad + 1,000 pp"],
  ] },
  30: { total: '62,500 pp', parcels: [
    ["17,500 pp", "175 ad", "three potions of life + ten 50,000 gp art objects + 95 ad"],
    ["15,000 pp", "150 ad", "80 ad + two potions of life + ten 50,000 gp art objects"],
    ["10,000 pp", "100 ad", "50 ad + four potions of recovery + six 50,000 gp art objects + 1,000 pp"],
    ["10,000 pp", "80 ad + 2,000 pp", "25 ad + ten 50,000 gp art objects + 2,500 pp"],
    ["6,000 pp", "60 ad", "25 ad + five 50,000 gp art objects + 1,000 pp"],
    ["4,000 pp", "40 ad", "two potions of life + four 50,000 gp art objects"],
  ] },
};
