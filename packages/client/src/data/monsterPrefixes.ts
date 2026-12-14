/**
 * Monster name prefixes (QoL): "Angry Kobold" and "Drunk Bandit"
 * read better at the table than "Kobold 3". A curated list that fits
 * 4e's tone, spanning temperament, appearance, condition, and history —
 * broad enough to suit anything from a rat to a lich's bodyguard.
 * DMs can extend/replace it with their own list (stored per-browser).
 */

export const MONSTER_PREFIXES: string[] = [
  // Temperament
  'Angry', 'Furious', 'Sullen', 'Wary', 'Reckless', 'Cowardly', 'Bold',
  'Nervous', 'Snarling', 'Growling', 'Screeching', 'Silent', 'Cackling',
  'Grim', 'Wild-Eyed', 'Frenzied', 'Cruel', 'Spiteful', 'Hungry', 'Rabid',
  // Appearance
  'Scarred', 'One-Eyed', 'One-Armed', 'Limping', 'Hulking', 'Scrawny',
  'Lanky', 'Squat', 'Burly', 'Gaunt', 'Bloated', 'Grizzled', 'Youthful',
  'Ancient', 'Pale', 'Swarthy', 'Tattooed', 'Painted', 'Branded', 'Masked',
  'Hooded', 'Bald', 'Braided', 'Filthy', 'Immaculate', 'Gilded', 'Rusted',
  // Condition
  'Wounded', 'Bandaged', 'Drunk', 'Sleepy', 'Alert', 'Distracted',
  'Trembling', 'Feverish', 'Starving', 'Well-Fed', 'Battle-Worn', 'Fresh',
  // History / standing
  'Veteran', 'Green', 'Disgraced', 'Decorated', 'Exiled', 'Escaped',
  'Deserter', 'Zealous', 'Faithless', 'Sworn', 'Oathbroken', 'Hired',
  'Conscripted', 'Volunteer', 'Elder', 'Runt', 'Alpha', 'Straggler',
  // Gear tells
  'Notch-Bladed', 'Dull-Bladed', 'Barbed', 'Shieldless', 'Heavy-Laden',
  'Trophy-Draped', 'Bone-Adorned', 'Feathered', 'Cloaked', 'Barefoot',
  // Flavor
  'Whistling', 'Humming', 'Muttering', 'Swearing', 'Praying', 'Laughing',
  'Weeping', 'Grinning', 'Scowling', 'Yawning', 'Spitting', 'Twitching',
  // Community additions (2026-08-13) - adjectives, roles, and
  // epithets; role nouns read fine as prefixes.
  'Accomplished', 'Abomination', 'Accursed', 'Acolyte', 'Acquisitive', 'Adept', 'Admirer', 'Adventurer',
  'Adversary', 'Aether', 'Aficionado', 'Agent', 'Agile', 'Alarming', 'Alchemist', 'Ally',
  'Amaranthine', 'Amber', 'Anguished', 'Anointed', 'Antagonist', 'Antihero', 'Anxious', 'Apex',
  'Apothecary', 'Apprentice', 'Apt', 'Arbiter', 'Archer', 'Archivist', 'Ardent', 'Aristocrat',
  'Armorer', 'Aromatic', 'Artificer', 'Artisan', 'Ascendant', 'Ashen', 'Aspirant', 'Assailant',
  'Assassin', 'Avid', 'Awakened', 'Awoken', 'Band', 'Bandit', 'Bane', 'Banisher',
  'Barbarian', 'Baron', 'Barreling', 'Bastion', 'Beacon', 'Bear', 'Beast', 'Bejeweled',
  'Beldam', 'Believer', 'Belligerent', 'Bellowing', 'Berserker', 'Berserking', 'Bestial', 'Bewitching',
  'Bitter', 'Blackguard', 'Blade', 'Blessed', 'Blessing', 'Blood', 'Blood-bound', 'Bloodhunter',
  'Bloodseeker', 'Bloodsoaked', 'Bloody', 'Blue', 'Boon', 'Boots', 'Borne', 'Bossy',
  'Bounty', 'Braggart', 'Brash', 'Brave', 'Breaker', 'Brewer', 'Brewmaster', 'Brigadier',
  'Brigand', 'Brimstone', 'Brittle', 'Bronze', 'Brutal', 'Brute', 'Bubbly', 'Burned',
  'Butcher', 'Callous', 'Canny', 'Capable', 'Captured', 'Carrion', 'Cartographer', 'Casualty',
  'Cat', 'Catapult', 'Catastrophe', 'Cathartic', 'Celebrant', 'Celebrated', 'Censer', 'Centipede',
  'Challenger', 'Champion', 'Changeling', 'Chaos', 'Charged', 'Charismatic', 'Charmer', 'Charnel',
  'Chaser', 'Chasm', 'Chef', 'Chieftain', 'Chilling', 'Chorus', 'Chosen', 'Claw',
  'Clawed', 'Cleaver', 'Clever', 'Cohort', 'Cold-Blooded', 'Collector', 'Combatant', 'Combiner',
  'Commander', 'Committed', 'Commoner', 'Competent', 'Complete', 'Comrade', 'Conductor', 'Conduit',
  'Confident', 'Conjurer', 'Connoisseur', 'Conquering', 'Conqueror', 'Consumed', 'Consummate', 'Contender',
  'Coordinated', 'Coordinator', 'Core', 'Courier', 'Covetous', 'Craftsman', 'Crafty', 'Crawler',
  'Creature', 'Crew', 'Crimson', 'Crone', 'Crusader', 'Crushing', 'Crystalline', 'Culprit',
  'Cunning', 'Curious', 'Curse', 'Cursed', 'Customer', 'Cutthroat', 'Cutting', 'Dancer',
  'Daring', 'Dark', 'Daunting', 'Dauntless', 'Dazzling', 'Deadeye', 'Deadly', 'Dealer',
  'Deathly', 'Deathspeaker', 'Deceiver', 'Dedicant', 'Dedicated', 'Defeater', 'Defender', 'Deft',
  'Delver', 'Demonbane', 'Demonic', 'Departing', 'Desecrator', 'Desert', 'Desolation', 'Despoiler',
  'Destroyer', 'Devastated', 'Devil', 'Devilish', 'Devoted', 'Devotee', 'Devourer', 'Devout',
  'Diabolic', 'Diligent', 'Dire', 'Dirty', 'Dispeller', 'Distant', 'Distilled', 'Divine',
  'Dodgy', 'Dogged', 'Dominance', 'Doom', 'Double', 'Dread', 'Dredger', 'Dreg',
  'Drifter', 'Drowned', 'Druid', 'Drunken', 'Dry', 'Dual', 'Dungeoneer', 'Eagle',
  'Early', 'Eater', 'Echo', 'Echoed', 'Effective', 'Efficient', 'Eldritch', 'Elemental',
  'Elite', 'Embattled', 'Empty', 'Enchanter', 'Enemy', 'Enlightened', 'Enthusiastic', 'Equestrian',
  'Equipped', 'Essential', 'Eternal', 'Evader', 'Eventful', 'Evil', 'Exalted', 'Executioner',
  'Exemplar', 'Exorcist', 'Experienced', 'Explorer', 'Explosive', 'Faithful', 'Fallen', 'Fanged',
  'Fate', 'Fear', 'Fearless', 'Fell', 'Feral', 'Ferocious', 'Fiend', 'Fierce',
  'Fighter', 'Finesse', 'Firestarter', 'Fledgling', 'Fleet', 'Florist', 'Focused', 'Foe',
  'Follower', 'Fool', 'Foolish', 'Formless', 'Fortified', 'Fortune-Hunter', 'Foul', 'Fractured',
  'Fragrant', 'Friend', 'Frightening', 'Frightful', 'Frigid', 'Frost', 'Fugitive', 'Gallant',
  'Gambler', 'Gemmarer', 'Generous', 'Genius', 'Gentle', 'Ghost', 'Giant', 'Glen',
  'Gloomy', 'Glutton', 'Goat', 'Goblin', 'Gorger', 'Gorilla', 'Grandmaster', 'Grave',
  'Guard', 'Guardian', 'Hag', 'Hallowed', 'Hammer', 'Harbinger', 'Harvester', 'Hasty',
  'Haven', 'Headhunter', 'Heart', 'Hell', 'Hellbound', 'Hellish', 'Hellrazer', 'Herald',
  'Herbalist', 'Heretic', 'Hermetic', 'Hero', 'Heroic', 'Hex', 'Hoarder', 'Hollow',
  'Holy', 'Honorable', 'Honored', 'Hope', 'Hopeful', 'Horde', 'Horned', 'Horrifying',
  'Horror', 'Hound', 'Howling', 'Hunter', 'Ichor', 'Iconoclast', 'Imbued', 'Immortal',
  'Imp', 'Impious', 'Incarnation', 'Indomitable', 'Infernal', 'Inferno', 'Ingenious', 'Initiate',
  'Inked', 'Insatiable', 'Insignia', 'Inspirational', 'Intense', 'Iron', 'Jaguar', 'Jockey',
  'Journeyed', 'Jungle', 'Keen', 'Keeper', 'Killer', 'Kindred', 'Knight', 'Knocker',
  'Knocking', 'Lad', 'Lapidary', 'Learned', 'Legend', 'Legendary', 'Legion', 'Legionary',
  'Lethal', 'Liminal', 'Little', 'Loathsome', 'Local', 'Lonely', 'Looter', 'Lord',
  'Lost', 'Lout', 'Lucky', 'Luminary', 'Lunatic', 'Lurking', 'Mad', 'Madcap',
  'Maestro', 'Magic', 'Maiden', 'Maker', 'Malevolence', 'Malevolent', 'Malicious', 'Malignant',
  'Maniac', 'Marauder', 'Mariner', 'Marksman', 'Marsh', 'Master', 'Masterful', 'Matriarch',
  'Maven', 'Menace', 'Menacing', 'Merciful', 'Merciless', 'Mercy', 'Meticulous', 'Mighty',
  'Mindcaged', 'Mindful', 'Miner', 'Mischievous', 'Monster', 'Mountain', 'Murderer', 'Murderous',
  'Murmuring', 'Myrmidon', 'Mysterious', 'Mystery', 'Mystic', 'Mythic', 'Natural', 'Necromancer',
  'Necrotic', 'Nefarious', 'Nemesis', 'Neophyte', 'Nightmare', 'Nightspawn', 'Nocturnal', 'Notable',
  'Novice', 'Novitiate', 'Onslaught', 'Ooze', 'Opponent', 'Opportunist', 'Opulent', 'Organized',
  'Otherworldly', 'Outfitted', 'Overwhelming', 'Pained', 'Pallid', 'Panther', 'Paragon', 'Pathfinder',
  'Patron', 'Peerless', 'Perfumer', 'Pesky', 'Phantom', 'Pilgrim', 'Pillager', 'Pioneer',
  'Pirate', 'Plunderer', 'Polluted', 'Potential', 'Power', 'Practiced', 'Prepared', 'Presaging',
  'Presence', 'Prevailing', 'Prickly', 'Privateer', 'Prize', 'Profane', 'Protector', 'Psychic',
  'Purifier', 'Pursuer', 'Pyro', 'Quester', 'Quick', 'Rage', 'Raging', 'Raider',
  'Rampage', 'Rampaging', 'Ransacker', 'Rapture', 'Rare', 'Rat', 'Ravager', 'Raven',
  'Ravenous', 'Realm', 'Reaper', 'Reaver', 'Reborn', 'Recluse', 'Redeemer', 'Refined',
  'Reflector', 'Regarded', 'Reincarnated', 'Reinforced', 'Relentless', 'Remnant', 'Renaissance', 'Rending',
  'Reputable', 'Researcher', 'Resolve', 'Resourceful', 'Reveler', 'Revered', 'Righteous', 'Risen',
  'Roamer', 'Roaming', 'Robust', 'Rock', 'Rogue', 'Rotten', 'Rubbish', 'Ruin',
  'Ruinous', 'Rummaging', 'Rune-slinger', 'Runic', 'Sabre', 'Sacred', 'Sacrifice', 'Sage',
  'Salty', 'Salvager', 'Salvation', 'Sanctified', 'Sanguine', 'Savant', 'Savior', 'Savvy',
  'Scavenger', 'Scholar', 'Scorched', 'Scorned', 'Scoundrel', 'Scourge', 'Scout', 'Searching',
  'Seasoned', 'Secret', 'Seeker', 'Seething', 'Sentinel', 'Serial', 'Shadow', 'Shaman',
  'Shambling', 'Shaper', 'Sharp', 'Shattered', 'Shell', 'Shepherd', 'Shield', 'Shieldbearer',
  'Shifty', 'Shooter', 'Shrouded', 'Shunned', 'Sightless', 'Silken', 'Silver', 'Sin',
  'Singed', 'Sinner', 'Skilled', 'Skinner', 'Skull', 'Sky', 'Slayer', 'Slinking',
  'Smiling', 'Smith', 'Soarer', 'Sorcerer', 'Soul', 'Soulless', 'Sovereign', 'Spear',
  'Specter', 'Spellbinder', 'Spider', 'Spirit', 'Spiritborn', 'Spirited', 'Spitter', 'Squad',
  'Squire', 'Stalker', 'Stamping', 'Star', 'Steadfast', 'Steely', 'Stoic', 'Stone',
  'Storied', 'Stout', 'Stranger', 'Strength', 'Striker', 'Strong-Arm', 'Studied', 'Sublime',
  'Succubus', 'Summoned', 'Sunderer', 'Sun-seeker', 'Supplanter', 'Surveyor', 'Survivor', 'Swamp',
  'Sweaty', 'Sweeping', 'Swift', 'Symbolic', 'Temperamental', 'Tempered', 'Tempest', 'Templar',
  'Tenacious', 'Tenderfoot', 'Terminator', 'Terrible', 'Terrifying', 'Terror', 'Thief', 'Thirsting',
  'Thorough', 'Thunder', 'Tidal', 'Timeless', 'Timer', 'Tinker', 'Titan', 'Toppler',
  'Torch', 'Tormented', 'Tormentor', 'Tortured', 'Tourist', 'Towering', 'Toxic', 'Tracker',
  'Trailblazer', 'Transcended', 'Trash', 'Traveled', 'Traveler', 'Treasure', 'Trekker', 'Tribal',
  'Trickster', 'Triumphant', 'Triune', 'Trouble', 'Troubled', 'Twisted', 'Tycoon', 'Tyrant',
  'Unbreakable', 'Unbroken', 'Underdog', 'Undertaker', 'Undulating', 'Unfettered', 'Unflagging', 'Unfortunate',
  'Unholy', 'Unifier', 'Unity', 'Unkillable', 'Unlimited', 'Unseen', 'Untouchable', 'Unyielding',
  'Upstart', 'Usurper', 'Vain', 'Valiant', 'Vampire', 'Vampiric', 'Vandal', 'Vanquisher',
  'Vapor', 'Vault', 'Vengeance', 'Vengeful', 'Venomous', 'Venturer', 'Versatile', 'Vicious',
  'Victor', 'Victorious', 'Vigor', 'Vigorous', 'Vile', 'Villager', 'Villain', 'Vindictive',
  'Virtuoso', 'Virtuous', 'Vitality', 'Vitreous', 'Voice', 'Voltaic', 'Voracious', 'Voyager',
  'Walker', 'Wanderer', 'Wandering', 'Warrior', 'Watcher', 'Wayfarer', 'Weaponsmith', 'Well-Wisher',
  'Whisper', 'Whispering', 'Wicked', 'Wild', 'Will', 'Wily', 'Winding', 'Winner',
  'Winter', 'Witch', 'Withering', 'Witness', 'Wizard', 'Wolf', 'Wonder', 'Worldly',
  'Worm', 'Worthy', 'Wraith', 'Wrathful', 'Wretch', 'Wright', 'Wyrmfriend', 'Youngster',
  'Youth', 'Zealot', 'Zenith',
];

const CUSTOM_KEY = 'heroic4e_monster_prefixes_custom';
const ENABLED_KEY = 'heroic4e_monster_prefixes_on';

export function prefixesEnabled(): boolean {
  return localStorage.getItem(ENABLED_KEY) === '1';
}

export function setPrefixesEnabled(on: boolean): void {
  localStorage.setItem(ENABLED_KEY, on ? '1' : '0');
}

export function customPrefixes(): string[] {
  try {
    const raw = localStorage.getItem(CUSTOM_KEY);
    return raw ? (JSON.parse(raw) as string[]).filter(s => typeof s === 'string' && s.trim()) : [];
  } catch { return []; }
}

export function setCustomPrefixes(list: string[]): void {
  localStorage.setItem(CUSTOM_KEY, JSON.stringify(list.map(s => s.trim()).filter(Boolean)));
}

/** The active pool: the DM's custom list when present, else the built-ins. */
export function activePrefixPool(): string[] {
  const custom = customPrefixes();
  return custom.length > 0 ? custom : MONSTER_PREFIXES;
}

/**
 * Unique flavored names for a batch: "Angry Kobold", "Drunk Kobold"…
 * Prefixes never repeat within the batch or against `taken`; when the
 * pool runs dry the remainder falls back to numbering.
 */
export function flavoredNames(base: string, count: number, taken: Set<string>): string[] {
  const pool = [...activePrefixPool()];
  // Fisher–Yates
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    let name: string | null = null;
    while (pool.length > 0) {
      const candidate = `${pool.pop()} ${base}`;
      if (!taken.has(candidate)) { name = candidate; break; }
    }
    if (!name) {
      let n = 1;
      while (taken.has(`${base} ${n}`)) n++;
      name = `${base} ${n}`;
    }
    taken.add(name);
    names.push(name);
  }
  return names;
}
