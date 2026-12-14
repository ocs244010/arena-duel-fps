// Quake 3 Arena reference constants (bg_public.h / bg_pmove.c / g_local.h).
export const TICK_RATE = 60;
export const TICK_MS = 1000 / TICK_RATE;
export const FRAMETIME = 1 / TICK_RATE;

export const PM = {
  speed: 320,
  accelerate: 10,
  airaccelerate: 1,
  friction: 6,
  stopspeed: 100,
  duckScale: 0.25,
  zoomScale: 0.6, // ADS movement penalty (Valorant/COD-style aim-walk), applies on top of duck if both are held
  jumpVelocity: 270,
  gravity: 800,
  stepSize: 18,
  overclip: 1.001,
  minWalkNormal: 0.7,
  surfaceClipEpsilon: 0.125,
  maxClipPlanes: 5,
  mins: [-15, -15, -24],
  maxs: [15, 15, 32],
  duckMaxs: [15, 15, 16],
  viewHeight: 26,
  duckViewHeight: 12,
  knockback: 1000,
  mass: 200,
  maxKnockback: 200,
};

// Reworked into a 4-weapon tactical loadout (Handgun / AK / SR + Knife), all infinite ammo, all always carried.
// The ids and their old Q3 identities (GAUNTLET/MACHINEGUN/SHOTGUN/RAIL) are kept unchanged under the hood - only
// their names, stats and meshes changed - so protocol encoding, bots and the rest of the engine need no rewiring.
// ROCKET/LIGHTNING/PLASMA/GRENADE ids remain defined (harmless, unused: never in ACTIVE_WEAPONS or any loadout).
export const WEAPONS = {
  NONE: 0, GAUNTLET: 1, MACHINEGUN: 2, SHOTGUN: 3, GRENADE: 4, ROCKET: 5, LIGHTNING: 6, RAIL: 7, PLASMA: 8,
};
export const WEAPON_NAMES = ['none', 'knife', 'ak', 'handgun', 'grenade', 'rocket', 'lightning', 'sr', 'plasma'];
// spawn loadout / key order: 1 Handgun, 2 AK, 3 SR, 4 Knife
// Guns have a magazine (mag rounds, reload ms): the reserve stays infinite, but an empty magazine has to be reloaded
// (R, or automatically when you pull the trigger on an empty one). Switching weapons cancels a reload.
export const ACTIVE_WEAPONS = [WEAPONS.SHOTGUN, WEAPONS.MACHINEGUN, WEAPONS.RAIL, WEAPONS.GAUNTLET];
export const WEAPON_ORDER = ACTIVE_WEAPONS;
// Weapon rule chosen by whoever sets up the match (rules.loadout): which weapons everyone spawns with. Each single-gun
// rule keeps the knife as a backup. 'all' is the original 4-weapon loadout.
export const LOADOUTS = {
  all: ACTIVE_WEAPONS,
  ak: [WEAPONS.MACHINEGUN, WEAPONS.GAUNTLET],
  sr: [WEAPONS.RAIL, WEAPONS.GAUNTLET],
  handgun: [WEAPONS.SHOTGUN, WEAPONS.GAUNTLET],
  knife: [WEAPONS.GAUNTLET],
};

export const WEAPON_DEFS = {
  // Knife: left click slashes for 50 (0.4 s); right click is a heavy stab (1 s) that kills from behind and does 50 from the front.
  [WEAPONS.GAUNTLET]: { name: 'Knife', key: 'knife', damage: 50, refire: 400, heavyRefire: 1000, range: 34, hitscan: true, melee: true, ammoStart: -1 },
  [WEAPONS.MACHINEGUN]: { name: 'AK', key: 'ak', damage: 10, headDamage: 18, refire: 95, hitscan: true, spread: 160, range: 8192, ammoStart: -1, ammoMax: -1, mag: 30, reload: 2200 },
  [WEAPONS.SHOTGUN]: { name: 'Handgun', key: 'handgun', damage: 8, headDamage: 20, refire: 190, hitscan: true, spread: 90, range: 8192, ammoStart: -1, ammoMax: -1, mag: 12, reload: 1500 },
  [WEAPONS.ROCKET]: { name: 'Rocket Launcher', key: 'rocket', damage: 100, refire: 800, speed: 900, splashDamage: 100, splashRadius: 120, ammoStart: 10, ammoPickup: 5, ammoMax: 200, projectile: true },
  [WEAPONS.LIGHTNING]: { name: 'Lightning Gun', key: 'lightning', damage: 8, refire: 50, hitscan: true, range: 768, ammoStart: 60, ammoPickup: 60, ammoMax: 200 },
  [WEAPONS.RAIL]: { name: 'SR', key: 'sr', damage: 80, headKill: true, hipSpread: 150, refire: 250, hitscan: true, range: 8192, ammoStart: -1, ammoMax: -1, mag: 1, reload: 3000 }, // SR: a head hit kills, the body takes 80; one round, reloaded right after each shot
  [WEAPONS.PLASMA]: { name: 'Plasma Gun', key: 'plasma', damage: 20, refire: 100, speed: 2000, splashDamage: 15, splashRadius: 20, ammoStart: 50, ammoPickup: 30, ammoMax: 200, projectile: true },
};

export const WEAPON_DROP_TIME = 200;
export const WEAPON_RAISE_TIME = 250;
export const SELF_DAMAGE_SCALE = 0.5;
export const ARMOR_PROTECTION = 0.66;

// spawn === max: no overheal, so the once-per-second decay in Game (health/armor decay over max) never triggers.
export const HEALTH = { spawn: 100, max: 100, megaMax: 200, decayInterval: 1000 };
export const ARMOR = { max: 200, yellow: 50, red: 100 };

export const ITEMS = {
  mega: { kind: 'health', amount: 100, max: 200, respawn: 35000, label: 'Mega Health', major: true },
  health25: { kind: 'health', amount: 25, max: 100, respawn: 35000, label: 'Health +25' },
  health50: { kind: 'health', amount: 50, max: 100, respawn: 35000, label: 'Health +50' },
  health5: { kind: 'health', amount: 5, max: 200, respawn: 35000, label: 'Health +5' },
  armorRed: { kind: 'armor', amount: 100, max: 200, respawn: 25000, label: 'Red Armor', major: true },
  armorYellow: { kind: 'armor', amount: 50, max: 200, respawn: 25000, label: 'Yellow Armor' },
  armorShard: { kind: 'armor', amount: 5, max: 200, respawn: 25000, label: 'Armor Shard' },
  weaponRocket: { kind: 'weapon', weapon: WEAPONS.ROCKET, respawn: 5000, label: 'Rocket Launcher', major: true },
  weaponRail: { kind: 'weapon', weapon: WEAPONS.RAIL, respawn: 5000, label: 'Railgun', major: true },
  weaponLightning: { kind: 'weapon', weapon: WEAPONS.LIGHTNING, respawn: 5000, label: 'Lightning Gun', major: true },
  weaponShotgun: { kind: 'weapon', weapon: WEAPONS.SHOTGUN, respawn: 5000, label: 'Shotgun' },
  weaponPlasma: { kind: 'weapon', weapon: WEAPONS.PLASMA, respawn: 5000, label: 'Plasma Gun' },
  ammoRockets: { kind: 'ammo', weapon: WEAPONS.ROCKET, amount: 5, respawn: 40000, label: 'Rockets' },
  ammoSlugs: { kind: 'ammo', weapon: WEAPONS.RAIL, amount: 10, respawn: 40000, label: 'Slugs' },
  ammoCells: { kind: 'ammo', weapon: WEAPONS.LIGHTNING, amount: 60, respawn: 40000, label: 'Lightning Ammo' },
  ammoShells: { kind: 'ammo', weapon: WEAPONS.SHOTGUN, amount: 10, respawn: 40000, label: 'Shells' },
  ammoBullets: { kind: 'ammo', weapon: WEAPONS.MACHINEGUN, amount: 50, respawn: 40000, label: 'Bullets' },
  ammoPlasma: { kind: 'ammo', weapon: WEAPONS.PLASMA, amount: 30, respawn: 40000, label: 'Plasma Cells' },
};

// Q3 item bbox is 30x30x30 around origin (ITEM_RADIUS 15), and picks up when the player box touches it.
export const ITEM_HALF = 15;

// intermission: how long the end screen stays up before the next match starts by itself (same map) when nobody votes.
// Arena rounds: roundRest shows the round result (players frozen), then roundCountdown (fresh spawns, 3-2-1) before live.
// physics: 'vq3' (vanilla bg_pmove) or 'cpm' (Challenge ProMode air control, see PHYSICS / CPM below); a match rule
// chosen by the host, sent in WELCOME/MAPCHANGE rules and honoured identically by the server and by client prediction.
// royale: free-for-all elimination (no respawns once the match is live, see Game.checkRespawn) - last player
// alive wins, or most frags if the timelimit runs out first. ZONE below shrinks a circular safe area over the
// match so players can't simply hide out the clock; standing outside it costs health periodically.
export const MATCH = {
  duel: { timelimit: 5 * 60 * 1000, fraglimit: 0, respawnMin: 1700, respawnForce: 5000, warmup: 3000, intermission: 30000, physics: 'apex' },
  arena: { rounds: 10, roundTimelimit: 90 * 1000, respawnMin: 0, respawnForce: 0, roundRest: 2000, roundCountdown: 3000, warmup: 3000, intermission: 30000, physics: 'apex' },
  // 個人戦 (free for all, 2-4 players) and チーム戦 (two teams, friendly fire off): the duel rules with more players
  ffa: { timelimit: 5 * 60 * 1000, fraglimit: 0, respawnMin: 1700, respawnForce: 5000, warmup: 3000, intermission: 30000, physics: 'apex' },
  team: { timelimit: 6 * 60 * 1000, fraglimit: 0, respawnMin: 1700, respawnForce: 5000, warmup: 3000, intermission: 30000, physics: 'apex' },
  royale: { timelimit: 6 * 60 * 1000, fraglimit: 0, respawnMin: 0, respawnForce: 0, warmup: 3000, intermission: 30000, physics: 'vq3' },
};
export const PHYSICS = ['apex', 'vq3', 'cpm'];
// 'apex' (the default): Valorant-crisp ground movement - full speed in about 2 ticks and a stop in about 4 (accelerate 50,
// friction 30 instead of Q3's 10 / 6) - walking by default and running only while SPRINT (Shift) is held (walkScale of
// the run speed), plus Source air strafing:
// the air wish speed is capped at 30 with a strong air acceleration, so holding A or D while turning the mouse bends
// the flight (Q3 vq3's airaccelerate 1 barely does), while holding W in the air adds nothing (no air speed gain).
export const APEX = { accelerate: 50, friction: 30, airaccelerate: 12, airwishspeed: 30, walkScale: 0.7 };
// Battle royale lobby size and shrinking-zone tuning. maxPlayers is this mode's player cap (session.js/server use it
// as the default maxClients when no explicit cap is given); the rest governs the zone: it starts at startRadius
// (centred on the map origin, which every map is built around) and shrinks linearly to endRadius over the window
// [shrinkStart, shrinkEnd] (ms since the match started). Standing with your origin farther than the current radius
// from the centre takes `damage` every `tickMs` (a Game.damage call with mod 'zone', like fall/lava damage).
export const ROYALE = { maxPlayers: 6, startRadius: 1400, endRadius: 260, shrinkStart: 20000, shrinkEnd: 5 * 60 * 1000, damage: 4, tickMs: 500 };
export function defaultMaxClients(mode) { return mode === 'royale' ? ROYALE.maxPlayers : mode === 'ffa' || mode === 'team' ? 4 : 2; }
// deathmatch-style modes (respawns, frags, a time limit): the duel rules, also for 個人戦 / チーム戦
export const DM_MODES = ['duel', 'ffa', 'team'];
export const ROOM_MAX = 4; // people in one room (players + those watching)
// CPM (Challenge ProMode Arena) air movement: pm_airaccelerate stays 1 for diagonal strafes, reversing direction uses
// cpm_airstopaccelerate, a sideways-only strafe caps the wish speed at cpm_airwishspeed with pm_strafeaccelerate, and a
// pure forward/back input steers the horizontal velocity toward the view (PM_Aircontrol, cpm_aircontrol). Ground
// acceleration and friction stay vq3.
export const CPM = { airstopaccelerate: 2.5, aircontrol: 150, airwishspeed: 30, strafeaccelerate: 70 };

// Player identity (menu Settings): a skin (the models live in client/render/playermodel.js; this list is what the
// session accepts in JOIN) and a colour from a Q3-like palette (color1): the model's stripe / visor emissive, the
// rail trail and the HUD name use it, so the opponent recognises you. Bots keep their name-derived skin and no colour.
export const PLAYER_SKINS = ['plain']; // one skin: the plain white body (drawn on with キャラに絵を描く)
export const PLAYER_COLORS = [
  { name: 'red', hex: 0xff3b3b }, { name: 'orange', hex: 0xff8a2a }, { name: 'yellow', hex: 0xffd23a }, { name: 'green', hex: 0x5cff6a },
  { name: 'cyan', hex: 0x3cf2ff }, { name: 'blue', hex: 0x4ab3ff }, { name: 'purple', hex: 0x9d5cff }, { name: 'magenta', hex: 0xff4ae0 }, { name: 'white', hex: 0xf4f6ff },
];
export const playerColorHex = (i, fallback) => (Number.isInteger(i) && PLAYER_COLORS[i] ? PLAYER_COLORS[i].hex : fallback);
// Practice bot difficulty tiers (menu labels -> Bot skill)
export const BOT_TIERS = { easy: 0.12, normal: 0.4, hard: 0.62, pro: 0.82 }; // lowered (v2): every tier hits about half as often as before

// Headshots: a bullet that hits the top HEAD_HEIGHT units of a player's box (the round head of the model) does the gun's
// headDamage instead of its damage (the SR's headKill kills outright).
export const HEAD_HEIGHT = 9;
export const BUTTONS = { ATTACK: 1, JUMP: 2, CROUCH: 4, ZOOM: 8, SPRINT: 16, RELOAD: 32 };

export const LAG_COMP_MAX_MS = 250;
export const HISTORY_TICKS = 64;

export const EV = {
  FIRE: 1, HIT: 2, EXPLODE: 3, PICKUP: 4, PAIN: 5, DEATH: 6, RESPAWN: 7, JUMP: 8, LAND: 9, FOOTSTEP: 10,
  ITEM_RESPAWN: 11, RAIL_TRAIL: 12, BULLET_IMPACT: 13, JUMPPAD: 14, TELEPORT: 15, WEAPON_CHANGE: 16, NOAMMO: 17, RELOAD: 32,
  MATCH_START: 18, MATCH_END: 19, ROUND_START: 20, ROUND_END: 21, GIB: 22, LG_HIT: 23, COUNTDOWN: 24, MAJOR_WARN: 25, FALL_DAMAGE: 26, STEP: 27,
  AWARD: 28, LEAD: 29, FRAGS_LEFT: 30, TIME_WARN: 31,   // announcer: medals (award: AWARDS), lead changes (status: taken/lost/tied), N frags left, N-minute warning
};

// Announcer medals (Q3 rewards): EXCELLENT two frags within CARNAGE_REWARD_TIME, IMPRESSIVE two consecutive rail hits,
// HUMILIATION a gauntlet frag, PERFECT an arena round won without taking damage.
export const AWARDS = { EXCELLENT: 'excellent', IMPRESSIVE: 'impressive', HUMILIATION: 'humiliation', PERFECT: 'perfect' };
export const CARNAGE_REWARD_TIME = 3000;   // ms, Q3 g_combat.c
export const TIME_WARNINGS = [5, 1];       // minutes left at which the announcer warns (timelimit modes)
