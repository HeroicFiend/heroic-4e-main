/**
 * Update 2 (D6): the site's glyphs — one table from a NAME to its Lucide icon, and from the pictographs the older
 * screens used as icons to the same names.
 *
 * The site drew its small icons with emoji for two years: 687 of them in 144 files, each drawn by the reader's own
 * system font — colour pictures on one machine, outlines on another, boxes on a third — beside the Lucide line icons
 * the newer screens use. `UiGlyph` (ui/UiGlyph.vue) draws either kind of key as the one line icon, in the text's own
 * colour and size. A menu or a list that keeps its icons as data ({ icon: '…' }) changes nothing but the element
 * that draws them; a template names the icon (`<UiGlyph name="swords" />`).
 *
 * Icons: the open-source Lucide set (ISC), through the `lucide-vue-next` package — nothing here is drawn by hand.
 * A key with no entry is drawn as its own text, so nothing disappears.
 */
import type { Component } from 'vue';
import {
  Anchor as GAnchor, Armchair as GArmchair, ArrowDown as GArrowDown, ArrowDownLeft as GArrowDownLeft, ArrowRight as GArrowRight, ArrowUp as GArrowUp,
  ArrowUpRight as GArrowUpRight, AudioLines as GAudioLines, Axe as GAxe, Backpack as GBackpack, Ban as GBan, Bandage as GBandage,
  Bed as GBed, Beer as GBeer, Bell as GBell, BellOff as GBellOff, BicepsFlexed as GBicepsFlexed, Bird as GBird,
  BookOpen as GBookOpen, Brain as GBrain, BrickWall as GBrickWall, BrushCleaning as GBrushCleaning, Bug as GBug, Calendar as GCalendar,
  Camera as GCamera, Castle as GCastle, ChartColumn as GChartColumn, Check as GCheck, ChevronDown as GChevronDown, ChevronLeft as GChevronLeft,
  ChevronRight as GChevronRight, ChevronUp as GChevronUp, ChevronsRight as GChevronsRight, ChevronsUp as GChevronsUp, Church as GChurch, Circle as GCircle,
  CircleAlert as GCircleAlert, CircleCheck as GCircleCheck, CircleDashed as GCircleDashed, CircleDot as GCircleDot, CircleOff as GCircleOff, CircleQuestionMark as GCircleQuestionMark,
  ClipboardList as GClipboardList, Cloud as GCloud, CloudFog as GCloudFog, CloudLightning as GCloudLightning, CloudRain as GCloudRain, CloudSunRain as GCloudSunRain,
  Coffee as GCoffee, Coins as GCoins, Compass as GCompass, Copy as GCopy, Cross as GCross, Crosshair as GCrosshair,
  Crown as GCrown, Diamond as GDiamond, Dices as GDices, Diff as GDiff, Dna as GDna, DoorOpen as GDoorOpen,
  Drama as GDrama, Droplet as GDroplet, Droplets as GDroplets, Drum as GDrum, Ellipsis as GEllipsis, ExternalLink as GExternalLink,
  Eye as GEye, EyeClosed as GEyeClosed, EyeOff as GEyeOff, Feather as GFeather, FileText as GFileText, Flag as GFlag,
  Flame as GFlame, FlameKindling as GFlameKindling, FlaskConical as GFlaskConical, FlaskRound as GFlaskRound, Folder as GFolder, FolderOpen as GFolderOpen,
  Folders as GFolders, Footprints as GFootprints, Gamepad2 as GGamepad2, Gem as GGem, Ghost as GGhost, Gift as GGift,
  Grid2x2 as GGrid2x2, Hammer as GHammer, Hand as GHand, Handshake as GHandshake, Heart as GHeart, HeartPulse as GHeartPulse,
  Hourglass as GHourglass, House as GHouse, Image as GImage, Info as GInfo, KeyRound as GKeyRound, Keyboard as GKeyboard,
  Layers as GLayers, Library as GLibrary, Lightbulb as GLightbulb, Link as GLink, Link2 as GLink2, Lock as GLock,
  LockOpen as GLockOpen, Magnet as GMagnet, Mail as GMail, Map as GMap, MapPin as GMapPin, Medal as GMedal,
  Megaphone as GMegaphone, MessageCircle as GMessageCircle, Minus as GMinus, Moon as GMoon, Mountain as GMountain, MousePointer2 as GMousePointer2,
  MoveHorizontal as GMoveHorizontal, MoveRight as GMoveRight, Music as GMusic, NotebookPen as GNotebookPen, Orbit as GOrbit, Package as GPackage,
  Palette as GPalette, Paperclip as GPaperclip, PartyPopper as GPartyPopper, Pause as GPause, Pencil as GPencil, Pickaxe as GPickaxe,
  Pin as GPin, Play as GPlay, Plus as GPlus, Printer as GPrinter, Puzzle as GPuzzle, RefreshCw as GRefreshCw,
  Repeat as GRepeat, RotateCcw as GRotateCcw, Route as GRoute, Ruler as GRuler, Save as GSave, Scale as GScale,
  ScrollText as GScrollText, Search as GSearch, Settings as GSettings, Share2 as GShare2, Shield as GShield, ShieldMinus as GShieldMinus,
  ShieldPlus as GShieldPlus, Skull as GSkull, Smartphone as GSmartphone, Snail as GSnail, Snowflake as GSnowflake, Sparkle as GSparkle,
  Sparkles as GSparkles, Square as GSquare, SquareCheck as GSquareCheck, Star as GStar, Store as GStore, Sun as GSun,
  Sunrise as GSunrise, Swords as GSwords, Target as GTarget, Tent as GTent, Timer as GTimer, Tornado as GTornado,
  Trash2 as GTrash2, TreePine as GTreePine, TrendingDown as GTrendingDown, Triangle as GTriangle, TriangleAlert as GTriangleAlert, TriangleRight as GTriangleRight, Trophy as GTrophy,
  Undo2 as GUndo2, UserRound as GUserRound, Users as GUsers, Volume2 as GVolume2, VolumeX as GVolumeX, Vote as GVote,
  WalletCards as GWalletCards, WandSparkles as GWandSparkles, Waves as GWaves, Wind as GWind, Wrench as GWrench, X as GX,
  Zap as GZap,
} from 'lucide-vue-next';

/** Every glyph the site draws, by name (Lucide's own names). */
export const GLYPHS: Readonly<Record<string, Component>> = {
  'anchor': GAnchor,
  'armchair': GArmchair,
  'arrow-down': GArrowDown,
  'arrow-down-left': GArrowDownLeft,
  'arrow-right': GArrowRight,
  'arrow-up': GArrowUp,
  'arrow-up-right': GArrowUpRight,
  'audio-lines': GAudioLines,
  'axe': GAxe,
  'backpack': GBackpack,
  'ban': GBan,
  'bandage': GBandage,
  'bed': GBed,
  'beer': GBeer,
  'bell': GBell,
  'bell-off': GBellOff,
  'biceps-flexed': GBicepsFlexed,
  'bird': GBird,
  'book-open': GBookOpen,
  'brain': GBrain,
  'brick-wall': GBrickWall,
  'brush-cleaning': GBrushCleaning,
  'bug': GBug,
  'calendar': GCalendar,
  'camera': GCamera,
  'castle': GCastle,
  'chart-column': GChartColumn,
  'check': GCheck,
  'chevron-down': GChevronDown,
  'chevron-left': GChevronLeft,
  'chevron-right': GChevronRight,
  'chevron-up': GChevronUp,
  'chevrons-right': GChevronsRight,
  'chevrons-up': GChevronsUp,
  'church': GChurch,
  'circle': GCircle,
  'circle-alert': GCircleAlert,
  'circle-check': GCircleCheck,
  'circle-dashed': GCircleDashed,
  'circle-dot': GCircleDot,
  'circle-off': GCircleOff,
  'circle-question-mark': GCircleQuestionMark,
  'clipboard-list': GClipboardList,
  'cloud': GCloud,
  'cloud-fog': GCloudFog,
  'cloud-lightning': GCloudLightning,
  'cloud-rain': GCloudRain,
  'cloud-sun-rain': GCloudSunRain,
  'coffee': GCoffee,
  'coins': GCoins,
  'compass': GCompass,
  'copy': GCopy,
  'cross': GCross,
  'crosshair': GCrosshair,
  'crown': GCrown,
  'diamond': GDiamond,
  'dices': GDices,
  'diff': GDiff,
  'dna': GDna,
  'door-open': GDoorOpen,
  'drama': GDrama,
  'droplet': GDroplet,
  'droplets': GDroplets,
  'drum': GDrum,
  'ellipsis': GEllipsis,
  'external-link': GExternalLink,
  'eye': GEye,
  'eye-closed': GEyeClosed,
  'eye-off': GEyeOff,
  'feather': GFeather,
  'file-text': GFileText,
  'flag': GFlag,
  'flame': GFlame,
  'flame-kindling': GFlameKindling,
  'flask-conical': GFlaskConical,
  'flask-round': GFlaskRound,
  'folder': GFolder,
  'folder-open': GFolderOpen,
  'folders': GFolders,
  'footprints': GFootprints,
  'gamepad-2': GGamepad2,
  'gem': GGem,
  'ghost': GGhost,
  'gift': GGift,
  'grid-2x2': GGrid2x2,
  'hammer': GHammer,
  'hand': GHand,
  'handshake': GHandshake,
  'heart': GHeart,
  'heart-pulse': GHeartPulse,
  'hourglass': GHourglass,
  'house': GHouse,
  'image': GImage,
  'info': GInfo,
  'key-round': GKeyRound,
  'keyboard': GKeyboard,
  'layers': GLayers,
  'library': GLibrary,
  'lightbulb': GLightbulb,
  'link': GLink,
  'link-2': GLink2,
  'lock': GLock,
  'lock-open': GLockOpen,
  'magnet': GMagnet,
  'mail': GMail,
  'map': GMap,
  'map-pin': GMapPin,
  'medal': GMedal,
  'megaphone': GMegaphone,
  'message-circle': GMessageCircle,
  'minus': GMinus,
  'moon': GMoon,
  'mountain': GMountain,
  'mouse-pointer-2': GMousePointer2,
  'move-horizontal': GMoveHorizontal,
  'move-right': GMoveRight,
  'music': GMusic,
  'notebook-pen': GNotebookPen,
  'orbit': GOrbit,
  'package': GPackage,
  'palette': GPalette,
  'paperclip': GPaperclip,
  'party-popper': GPartyPopper,
  'pause': GPause,
  'pencil': GPencil,
  'pickaxe': GPickaxe,
  'pin': GPin,
  'play': GPlay,
  'plus': GPlus,
  'printer': GPrinter,
  'puzzle': GPuzzle,
  'refresh-cw': GRefreshCw,
  'repeat': GRepeat,
  'rotate-ccw': GRotateCcw,
  'route': GRoute,
  'ruler': GRuler,
  'save': GSave,
  'scale': GScale,
  'scroll-text': GScrollText,
  'search': GSearch,
  'settings': GSettings,
  'share-2': GShare2,
  'shield': GShield,
  'shield-minus': GShieldMinus,
  'shield-plus': GShieldPlus,
  'skull': GSkull,
  'smartphone': GSmartphone,
  'snail': GSnail,
  'snowflake': GSnowflake,
  'sparkle': GSparkle,
  'sparkles': GSparkles,
  'square': GSquare,
  'square-check': GSquareCheck,
  'star': GStar,
  'store': GStore,
  'sun': GSun,
  'sunrise': GSunrise,
  'swords': GSwords,
  'target': GTarget,
  'tent': GTent,
  'timer': GTimer,
  'tornado': GTornado,
  'trash-2': GTrash2,
  'tree-pine': GTreePine,
  'trending-down': GTrendingDown,
  // 0.8.367 (ohCi0atm): difficult terrain, the printed 4e convention (a triangle on the square).
  'triangle': GTriangle,
  'triangle-alert': GTriangleAlert,
  'triangle-right': GTriangleRight,
  'trophy': GTrophy,
  'undo-2': GUndo2,
  'user-round': GUserRound,
  'users': GUsers,
  'volume-2': GVolume2,
  'volume-x': GVolumeX,
  'vote': GVote,
  'wallet-cards': GWalletCards,
  'wand-sparkles': GWandSparkles,
  'waves': GWaves,
  'wind': GWind,
  'wrench': GWrench,
  'x': GX,
  'zap': GZap,
};

/** The pictographs the older screens used, and the glyph each one is drawn as. */
export const PICTOGRAPH_GLYPH: Readonly<Record<string, string>> = {
  '⚔': 'swords', // U+2694
  '⚠': 'triangle-alert', // U+26A0
  '🎲': 'dices', // U+1F3B2
  '⚡': 'zap', // U+26A1
  '📌': 'pin', // U+1F4CC
  '🔒': 'lock', // U+1F512
  '🛡': 'shield', // U+1F6E1
  '👁': 'eye', // U+1F441
  '🎯': 'target', // U+1F3AF
  '📖': 'book-open', // U+1F4D6
  '▶': 'play', // U+25B6
  '📜': 'scroll-text', // U+1F4DC
  '🗺': 'map', // U+1F5FA
  '💥': 'flame', // U+1F4A5
  '🚪': 'door-open', // U+1F6AA
  '🧪': 'flask-conical', // U+1F9EA
  '⬆': 'arrow-up', // U+2B06
  '🎭': 'drama', // U+1F3AD
  '💬': 'message-circle', // U+1F4AC
  '🗑': 'trash-2', // U+1F5D1
  '☠': 'skull', // U+2620
  '↗': 'arrow-up-right', // U+2197
  '📁': 'folder', // U+1F4C1
  '✏': 'pencil', // U+270F
  '💡': 'lightbulb', // U+1F4A1
  '✋': 'hand', // U+270B
  '💀': 'skull', // U+1F480
  '📄': 'file-text', // U+1F4C4
  '✨': 'sparkles', // U+2728
  '📝': 'notebook-pen', // U+1F4DD
  '🎒': 'backpack', // U+1F392
  '⭐': 'star', // U+2B50
  '🌟': 'sparkles', // U+1F31F
  '🏆': 'trophy', // U+1F3C6
  '💚': 'heart-pulse', // U+1F49A
  '⬇': 'arrow-down', // U+2B07
  '🩸': 'droplet', // U+1FA78
  '🎉': 'party-popper', // U+1F389
  '🏰': 'castle', // U+1F3F0
  '↩': 'undo-2', // U+21A9
  '🌀': 'tornado', // U+1F300
  '👋': 'hand', // U+1F44B
  '✅': 'circle-check', // U+2705
  '⚖': 'scale', // U+2696
  '⚒': 'hammer', // U+2692
  '◻': 'square', // U+25FB
  '✉': 'mail', // U+2709
  '🎁': 'gift', // U+1F381
  '📏': 'ruler', // U+1F4CF
  '📍': 'map-pin', // U+1F4CD
  '👹': 'ghost', // U+1F479
  '🖼': 'image', // U+1F5BC
  '🙈': 'eye-off', // U+1F648
  '🏁': 'flag', // U+1F3C1
  '🔄': 'refresh-cw', // U+1F504
  '💤': 'moon', // U+1F4A4
  '🟢': 'circle-dot', // U+1F7E2
  '🔴': 'circle-dot', // U+1F534
  '⬜': 'square', // U+2B1C
  '⌨': 'keyboard', // U+2328
  '📋': 'clipboard-list', // U+1F4CB
  '🔓': 'lock-open', // U+1F513
  '🔆': 'sun', // U+1F506
  '📦': 'package', // U+1F4E6
  '🔥': 'flame', // U+1F525
  '🔔': 'bell', // U+1F514
  '🏹': 'crosshair', // U+1F3F9
  '🩹': 'bandage', // U+1FA79
  '👻': 'ghost', // U+1F47B
  '🃏': 'wallet-cards', // U+1F0CF
  '👑': 'crown', // U+1F451
  '🌫': 'cloud-fog', // U+1F32B
  '🖨': 'printer', // U+1F5A8
  '🔗': 'link', // U+1F517
  '🧙': 'wand-sparkles', // U+1F9D9
  '👤': 'user-round', // U+1F464
  '⚗': 'flask-round', // U+2697
  '📅': 'calendar', // U+1F4C5
  '🔍': 'search', // U+1F50D
  '🌧': 'cloud-rain', // U+1F327
  '❄': 'snowflake', // U+2744
  '🌊': 'waves', // U+1F30A
  '💫': 'orbit', // U+1F4AB
  '🐌': 'snail', // U+1F40C
  '🔕': 'bell-off', // U+1F515
  '♦': 'diamond', // U+2666
  '💰': 'coins', // U+1F4B0
  '🪙': 'coins', // U+1FA99
  '👣': 'footprints', // U+1F463
  '↖': 'mouse-pointer-2', // U+2196
  '🏃': 'footprints', // U+1F3C3
  '🏕': 'tent', // U+1F3D5
  '🚫': 'ban', // U+1F6AB
  '⚙': 'settings', // U+2699
  '⭕': 'circle', // U+2B55
  '🌙': 'moon', // U+1F319
  '❗': 'circle-alert', // U+2757
  '🪨': 'mountain', // U+1FAA8
  '🧱': 'brick-wall', // U+1F9F1
  '🫥': 'eye-off', // U+1FAE5
  '💪': 'biceps-flexed', // U+1F4AA
  '🎮': 'gamepad-2', // U+1F3AE
  '🌦': 'cloud-sun-rain', // U+1F326
  'ℹ': 'info', // U+2139
  '🕶': 'eye-off', // U+1F576
  '🗂': 'folders', // U+1F5C2
  '🎖': 'medal', // U+1F396
  '🧬': 'dna', // U+1F9EC
  '💎': 'gem', // U+1F48E
  '🕯': 'flame-kindling', // U+1F56F
  '♥': 'heart', // U+2665
  '◀': 'chevron-left', // U+25C0
  '✖': 'x', // U+2716
  '👥': 'users', // U+1F465
  '📃': 'file-text', // U+1F4C3
  '⏸': 'pause', // U+23F8
  '🗳': 'vote', // U+1F5F3
  '↙': 'arrow-down-left', // U+2199
  '↔': 'move-horizontal', // U+2194
  '🌋': 'mountain', // U+1F30B
  '🔮': 'orbit', // U+1F52E
  '⚓': 'anchor', // U+2693
  '🔑': 'key-round', // U+1F511
  '📎': 'paperclip', // U+1F4CE
  '❤': 'heart', // U+2764
  '👉': 'move-right', // U+1F449
  '⏹': 'square', // U+23F9
  '⏳': 'hourglass', // U+23F3
  '🏔': 'mountain', // U+1F3D4
  '💨': 'wind', // U+1F4A8
  '🧑': 'user-round', // U+1F9D1
  '📱': 'smartphone', // U+1F4F1
  '🪽': 'feather', // U+1FABD
  '📂': 'folder-open', // U+1F4C2
  '🛠': 'wrench', // U+1F6E0
  '📷': 'camera', // U+1F4F7
  '🧹': 'brush-cleaning', // U+1F9F9
  '➡': 'arrow-right', // U+27A1
  '☀': 'sun', // U+2600
  '🌑': 'moon', // U+1F311
  '🧠': 'brain', // U+1F9E0
  '🪤': 'target', // U+1FAA4
  '🔇': 'volume-x', // U+1F507
  '🔊': 'volume-2', // U+1F50A
  '🎵': 'music', // U+1F3B5
  '⏱': 'timer', // U+23F1
  '🧭': 'compass', // U+1F9ED
  '🪄': 'wand-sparkles', // U+1FA84
  '➕': 'plus', // U+2795
  '❌': 'x', // U+274C
  '🔧': 'wrench', // U+1F527
  '🏠': 'house', // U+1F3E0
  '📊': 'chart-column', // U+1F4CA
  '🎨': 'palette', // U+1F3A8
  '💾': 'save', // U+1F4BE
  '🔁': 'repeat', // U+1F501
  '🧲': 'magnet', // U+1F9F2
  '🛤': 'route', // U+1F6E4
  '🪑': 'armchair', // U+1FA91
  '⛓': 'link-2', // U+26D3
  '🔽': 'chevron-down', // U+1F53D
  '😵': 'circle-off', // U+1F635
  '🤝': 'handshake', // U+1F91D
  '🪓': 'axe', // U+1FA93
  '🧟': 'skull', // U+1F9DF
  '🐉': 'flame', // U+1F409
  '🏪': 'store', // U+1F3EA
  '⛪': 'church', // U+26EA
  '🍺': 'beer', // U+1F37A
  '🌲': 'tree-pine', // U+1F332
  '⛈': 'cloud-lightning', // U+26C8
  '🕳': 'circle-dashed', // U+1F573
  '🐸': 'bug', // U+1F438
  '🏜': 'sun', // U+1F3DC
  '😴': 'bed', // U+1F634
  '📉': 'trending-down', // U+1F4C9
  '🌁': 'cloud', // U+1F301
  '🥷': 'eye-closed', // U+1F977
  '🕊': 'bird', // U+1F54A
  '⛏': 'pickaxe', // U+26CF
  '🐎': 'chevrons-up', // U+1F40E
  '🐂': 'chevrons-right', // U+1F402
  '⚰': 'skull', // U+26B0
  '🔻': 'shield-minus', // U+1F53B
  '💠': 'shield-plus', // U+1F4A0
  '⤴': 'share-2', // U+2934
  '◼': 'square', // U+25FC
  '⚕': 'heart-pulse', // U+2695
  '🖐': 'hand', // U+1F590
  '☑': 'square-check', // U+2611
  '🥁': 'drum', // U+1F941
  '😰': 'audio-lines', // U+1F630
  '💧': 'droplets', // U+1F4A7
  '🌅': 'sunrise', // U+1F305
  '📐': 'triangle-right', // U+1F4D0
  '♟': 'puzzle', // U+265F
  '📚': 'library', // U+1F4DA
  '🎺': 'megaphone', // U+1F3BA
  '⛰': 'mountain', // U+26F0
  '☕': 'coffee', // U+2615
  '±': 'diff', // U+B1
  '◈': 'circle-dot', // U+25C8
  '◆': 'diamond', // U+25C6
  '⊞': 'grid-2x2', // U+229E
  '✚': 'plus', // U+271A
  '◉': 'circle-dot', // U+25C9
  '✦': 'sparkle', // U+2726
  '✎': 'pencil', // U+270E
  '↺': 'rotate-ccw', // U+21BA
  '✝': 'cross', // U+271D
};

/** The variation selector some systems append to a pictograph (U+FE0F); the table's keys are without it. */
const VARIATION = /\uFE0F/g;

/** The name of the glyph for a key — a glyph's own name, or a pictograph — or null when the table has neither. */
export function glyphName(key: string | null | undefined): string | null {
  if (!key) return null;
  const k = key.replace(VARIATION, '').trim();
  if (k in GLYPHS) return k;
  return PICTOGRAPH_GLYPH[k] ?? null;
}

/** The icon component for a key, or null (the caller draws the key's own text). */
export function glyphFor(key: string | null | undefined): Component | null {
  const name = glyphName(key);
  return name ? GLYPHS[name] ?? null : null;
}

/**
 * A label that begins with a pictograph ("⚔ Attack"), split into its glyph and its words — for the labels the older
 * screens keep as one string. Null when it does not begin with one the table knows.
 */
export function splitGlyphLabel(label: string | null | undefined): { glyph: string; text: string } | null {
  if (!label) return null;
  const m = /^\s*(\p{Extended_Pictographic})\uFE0F?\s*(.*)$/su.exec(label);
  if (!m) return null;
  const name = glyphName(m[1]);
  return name ? { glyph: name, text: m[2] } : null;
}
