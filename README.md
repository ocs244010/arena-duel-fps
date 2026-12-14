# Arena Duel

A Quake III Arena-style 1v1 duel that runs in the browser: Three.js renderer, synthesized Web Audio, and a headless
Node authoritative server, all sharing one deterministic simulation (`shared/`) that ports Q3's `bg_pmove.c` movement,
brush tracing, weapons, items and match rules. The feel targets are written down in `docs/BENCHMARK.md` and asserted
by the test suite; the netcode design is in `docs/NETWORKING.md`.

- 60 Hz server tick and 60 Hz snapshots (Q3 default is 20 Hz), client-side prediction with reconciliation,
  2-snapshot interpolation for remote players, lag-compensated hitscan (rewind capped at 250 ms).
- Duel mode (5 min, sudden-death overtime) and Arena mode (rounds with a 3-2-1 countdown, first to 6 of 10), both
  selectable in the menu. Both use the same fixed loadout (Handgun / AK / SR / Knife, infinite ammo, no armor).
- End-of-match screen (frags, deaths, damage, accuracy overall and per weapon) with REMATCH and a live map/mode vote;
  the next match starts when both players are ready (bots always are) or by itself after 30 s.
- Bots in four difficulty tiers (Easy / Normal / Hard / Pro) with skill-scaled reaction, aim, dodging and movement
  (strafe jumping, item timing) for practice.
- Direct browser-to-browser play over WebRTC with a copy/paste invite code: no server at all.
- No build step: plain ES modules served straight from the repo.

## Requirements

- Node.js 24 (uses the built-in `WebSocket` client for tests and `node --test`). Node 22 also works.
- A current Chromium, Firefox or Safari with WebGL2 and pointer lock. Edge/Chrome are used for the evidence captures.
- No accounts, no paid services. The only npm dependencies are `three`, `ws` and (dev) `puppeteer-core`.

## Install

```sh
git clone <this repo>
cd ccode
npm install
```

## Run a server and play

```sh
node server/index.mjs                     # http://localhost:27960, map arena_duel, duel mode
node server/index.mjs --bots 1            # with one bot waiting
node server/index.mjs --port 27960 --map arena_duel --mode duel --timelimit 10
```

Open `http://localhost:27960/` in a browser. Enter a name, leave the server field as is, click **CONNECT**.
The match starts (3 s countdown) as soon as two players are in. Click **PRACTICE VS BOT** to play against a bot
on the same server; the bot leaves automatically when a second human joins.

### Menu options

- **Map**: the arena for sessions you host (practice, P2P host). On a dedicated server the map comes from the server.
- **Mode**: *Duel* (5 minutes, sudden-death overtime) or *Arena* (rounds: everyone spawns with the same 4 weapons and
  100 health, a 3-2-1 countdown before each round, a round ends at the first kill or after
  90 s in favour of the healthier player, first to 6 rounds wins). Applies to practice and to P2P hosting; the guest
  receives the host's mode and map in the handshake. A dedicated server keeps its `--mode`.
- **Physics**: *Apex* (the default, shown as キビキビ - `APEX` in `shared/constants.js`: Valorant-crisp ground movement,
  accelerate 50 and friction 30, so full speed in about 2 ticks and a stop in about 4; walking (70 % speed) unless
  Shift / SPRINT is held; a jump tapped up to 150 ms before landing fires on touchdown; Source air
  strafing with the air wish speed capped at 30 and airaccelerate 12, so with D held and the view turned 90 degrees
  in half a second the flight turns 95 degrees instead of vq3's 25), *VQ3* (vanilla Quake 3 movement) or *CPM*
  (Challenge ProMode air control). Guns have magazines (AK 30 / 2.2 s reload, Handgun 12 / 1.5 s, SR 1 / 3 s; R reloads, an empty magazine reloads by itself (the
  SR after every shot), a weapon switch cancels it) with an infinite reserve. Headshots (the top 9 units of the player box): AK 10 body / 18 head, Handgun 8 / 20, SR 80 body / a head hit
  kills; the SR is dead straight through the scope and strays a little from the hip (hipSpread 150). the knife slashes for 50 on left click, and a right-click heavy stab kills
  from behind (50 from the front). Bullets and the knife cause no knockback (only rocket blasts push), and the
  character voices (jump / pain / death grunts) are off. The local view is blended between simulation ticks (`ClientGame.localView`), so
  movement looks smooth on 120 / 144 Hz displays instead of stepping at 60 Hz. A match
  rule like the mode: the host picks it, the guest receives it in the WELCOME / MAPCHANGE `rules.physics` and both
  the server and the client prediction run the same code (`shared/pmove.js`, `ctx.physics`). CPM keeps vq3 ground
  acceleration and friction and `pm_airaccelerate 1` for diagonal strafes, and adds the CPMA air rules: a pure
  forward/back input steers the horizontal velocity toward the view (`PM_Aircontrol`, `cpm_aircontrol 150`), a
  sideways-only strafe is capped at `cpm_airwishspeed 30` with `pm_strafeaccelerate 70` (the A/D air strafe), and
  reversing direction uses `cpm_airstopaccelerate 2.5`. Measured in `tests/physics_cpm.test.mjs`: holding forward
  in the air with the view 60 degrees off the velocity turns the heading to 60.0 degrees in 40 ticks under CPM
  (19.1 under vq3); a perpendicular side strafe reaches 395.5 ups after 60 ticks (322.7 under vq3). Bots run the same
  pmove, so they adapt by themselves. A dedicated server keeps its own rules (`createServer({ rules: { physics } })`).
- **Weapons** (武器): the weapon rule for the match, picked by whoever sets it up (the room's host, or you when
  practising) and sent to everyone in `rules.loadout`: *all* (Handgun / AK / SR / Knife, the default), *AK*, *SR* or
  *Handgun* (that gun plus the knife), or *Knife* only (`LOADOUTS` in `shared/constants.js`). Weapon pickups outside
  the rule are ignored, and bots fight with what they are given (a knife-only bot closes in to cutting range).
- **Bot**: practice difficulty. Easy / Normal / Hard / Pro map to bot skill 0.12 / 0.4 / 0.62 / 0.82, on a curve made
  weaker than the original one (reaction 700 - 480 x skill ms, aim noise 14 - 12 x skill degrees, a longer tracking
  lag). Against a target strafing left and right, the damage per second dealt by Easy / Normal / Hard / Pro went from
  6.0 / 10.0 / 14.4 / 18.7 to 3.1 / 4.6 / 6.1 / 13.0. After a respawn, the countdown or a new round a bot needs its
  full reaction time again before it shoots.
- **Maps**: Crossfire (`arena_duel`), and three grid-drawn 1v1 maps with cover everywhere (`maps/gridmap.js`: the left
  half is drawn as text, the right half is its 180-degree rotation, so both spawns see the same map): Container Yard
  (`yard`, open air, container stacks splitting three lanes, crates), Office (`corridor`, rooms, doors, desks) and
  Ruins (`prism`, sandstone pillars, low walls, two terraces with stairs). From ground level, the share of node pairs
  more than 300 units apart that can see each other dropped from 80 % / 26 % / 70 % (the old open boxes) to 18 % /
  15 % / 30 %, and no spawn sees the other side's spawns.
  Warehouse (`quarry`, 倉庫) is the two-storey duel map: each side's store room (1F, spawn) under its upper deck (2F,
  z 192), a balcony and a bridge across the middle on 2F with the atrium between them open to 1F, a long stair along
  the outer wall and a stair in the atrium; a column on the bridge stops the decks from seeing each other. Each side
  has a 1F spawn and a deck spawn, none of which sees an enemy spawn.
- **Skin**: one plain white body (まっしろ: a smooth mannequin, no gear, no face) - a blank canvas for 「キャラに絵を描く」. The
  earlier armoured skins (sarge / visor / anarki) were removed.

### End of a match

When a match ends (duel time limit / overtime frag, arena majority) the end screen comes up over the HUD: winner,
a table per player (frags, deaths, damage, accuracy overall and per weapon) and the match duration. Underneath, the
next match: pick a **map** and a **mode** (every player's pick is shown live; both the same means that map, otherwise
the host's / first player's pick wins) and click **REMATCH**. The next match starts with the usual countdown as soon
as both players are ready (a bot is always ready); without any click it restarts by itself after 30 s. A map change
reloads the arena on every client first: the countdown waits until everyone has loaded.

URL parameters for automation: `?auto=1&bot=1&nolock=1&name=Me` joins a practice match without pointer lock;
`?auto=1&local=1` runs a browser-hosted practice match instead; `mode=arena`, `skill=pro`, `map=lava_spire`,
`physics=cpm`, `skin=visor`, `color=2` pre-select the menu; `rules={"rounds":3,"roundTimelimit":6000}` overrides the
match rules of a browser-hosted session and `map=testbox` may name any map module (both only honoured when the page
is served from localhost).

### Server flags

```
--port N          TCP port for HTTP + WebSocket (default 27960)
--host ADDR       bind address (default 0.0.0.0; use 127.0.0.1 to keep it local)
--map NAME        map module in maps/ (default arena_duel; testbox is the small test map)
--mode duel|arena
--bots N          add N bots (0-2)      --bot-skill 0..1 (default 0.7)
--snap-rate N     snapshots per second 20..60 (default 60)
--timelimit MIN   duel time limit in minutes (default 10)
--no-lagcomp      disable hitscan lag compensation
--latency MS --jitter MS --loss PCT   simulate network conditions for every client (testing only)
--netsim-query    let each client pick its own simulated conditions via ws://host:port/?latency=&jitter=&loss= (testing only)
--seed N          simulation seed (bots, spread)
--quiet           no periodic tick statistics
```

`GET /info` returns JSON (map, mode, players, protocol version, tick and snapshot rate, match state) and is what the
client uses to learn which map the server runs.

## LAN play

Start the server on one machine and give the others its LAN address: `http://192.168.1.20:27960/`. The client
connects its WebSocket to the same host and port it was served from, so nothing else needs to be configured.
Windows may ask to allow Node through the firewall on the first start; TCP 27960 must be allowed.

## Internet play

The server needs one reachable TCP port (default 27960). Options, all free:

- **Port forwarding**: forward TCP 27960 on your router to the machine running the server, then share your public IP
  (`http://<public-ip>:27960/`). The connection is plain HTTP/WS; do not expose anything else on that machine.
- **Tailscale** (free personal plan, requires creating a Tailscale account): both players install Tailscale, then the
  guest opens `http://<tailnet-ip>:27960/`. No port forwarding, traffic is encrypted, works behind CGNAT.
- **cloudflared quick tunnel** (free, no account for the quick-tunnel mode): `cloudflared tunnel --url http://localhost:27960`
  prints a `https://<random>.trycloudflare.com` URL; share it. WebSockets are supported; the client automatically uses
  `wss://` when the page is served over HTTPS. Adds some latency (traffic goes through Cloudflare's edge).
- **ngrok** (free tier requires an ngrok account): `ngrok http 27960`, share the `https://…ngrok-free.app` URL.
  The free tier shows an interstitial page on first visit and has bandwidth limits.

For a competitive game, port forwarding or Tailscale keep the round-trip time lowest. Ping 100-150 ms is still
playable thanks to lag compensation; see `docs/NETWORKING.md` for measurements.

## Direct P2P play (no server): room codes

The browser can host the match itself over a WebRTC DataChannel. Finding each other uses a short room code:

1. Host: click 部屋を作る. A 5-letter room code appears (e.g. `XDQVH`) and the host goes straight into the room's
   **lobby** (ロビー), which shows the code with an invite-link button.
2. Guest: type the code and press 参加 (or open the link). The guest arrives in the same lobby.
3. The lobby shows every member as a card with their own drawn character (3D, with their paint) and a ready flag. The
   host is the leader and picks the stage / mode / weapon rule / movement right there; the others press 準備OK. When
   every member but the leader is ready the match starts (a rule change clears the ready flags). After a match the
   leader can take everyone back to the lobby (ロビーに戻る) instead of voting a rematch.
   Up to 4 people fit in a room. The leader sets each member's part on their card: a player (a team, チームA / チームB,
   in チーム戦) or 観戦 (神視点). Modes: デュエル / アリーナ (2 players), 個人戦 (ffa, 2-4 players, everyone for
   themselves, most frags in 5 minutes) and チーム戦 (team, two teams, no friendly fire, team frag total in 6
   minutes, team 1 spawns on the west half, team 2 on the east). The lobby says why it cannot start yet (too many /
   too few players, an empty team). Watchers are out of the match: they see the whole map from straight above (the
   camera's near plane cuts the ceiling away) with every player's name on it, and clicking a name shows that
   player's own first-person view (「神視点に戻る」 goes back up). Someone who joins while a match runs watches until
   the next lobby.
4. If a guest's connection drops, it rejoins the same room code by itself (up to 8 tries, 2 s apart); the host's
   room re-registers with the signalling server when that link drops, so the code keeps working.
The host runs the authoritative simulation (zero ping for the host, the direct peer-to-peer round trip for the guest).

The room lookup goes through the public PeerJS signaling server (free, no account, only used to exchange the
connection descriptions); the game traffic itself flows directly between the two browsers. If that service is
unreachable, the **Manual exchange** fallback under the same panel works with no third party at all: HOST (MANUAL)
produces an invite code/link, the guest's page answers with a code, the host pastes it (5-minute window).

Both sides use Google's public STUN servers to find their public addresses; with two symmetric NATs the direct
connection can fail, in which case use one of the server options above.

## Static hosting (GitHub Pages): play from a link, no server

The client can be hosted as plain static files, so your opponent only needs a link:

```bash
npm run build:static      # writes dist/ (client + shared sim + maps + the three.js files it uses, ~2 MB)
npm run serve:static      # optional local preview of dist/ on http://localhost:8080 (no game server behind it)
```

GitHub Pages: push this repository to GitHub, then in the repository open Settings > Pages and set Source to
"GitHub Actions". The workflow in `.github/workflows/pages.yml` builds `dist/` and deploys it on every push to
`main`; the page is served at `https://<user>.github.io/<repo>/`.

On a static page there is no game server, so the page opens the **Direct P2P** panel by itself: HOST GAME, send
the room code or link, done (see "Direct P2P play" above). Any static host works the same way (Netlify, Cloudflare
Pages, a plain web server) as long as it serves `dist/` over HTTPS.

## Controls

Default bindings (every one of them can be changed, see **Keys** below):

| Action | Keys |
|---|---|
| Move | W A S D (arrow keys also work) |
| Jump | Space |
| Crouch | Ctrl, C or Shift |
| Fire | Left mouse button |
| Zoom | Right mouse button |
| Weapons | 1 gauntlet, 2 machinegun, 3 shotgun, 4 rocket launcher, 5 lightning gun, 6 railgun, 7 plasma gun; mouse wheel / Q / E cycle |
| Scoreboard | Tab (hold) |
| Menu / release mouse | Esc |

Mouse look uses Q3's `m_yaw 0.022` degrees per count times the sensitivity setting.

## Settings

In the menu under **Settings** (stored in `localStorage`): sensitivity (1-20), field of view (80-130), master volume,
large crosshair, and interpolation buffer in snapshots (1-4; 2 = 33 ms is the default and what the lag compensation
is tuned for; raise it on very jittery connections).

**Skin and colour**: pick one of the three player models (Sarge, Visor, Anarki) and a colour from a Q3-like palette
(red, orange, yellow, green, cyan, blue, purple, magenta, white); the preview shows the figure with the colour on the
visor and the chest stripe. The choice is sent in JOIN (`skin`, `color`) and echoed in every snapshot player entry
(`sk`, `col`), so the opponent sees your model in your colour (the emissive stripe and visor), your rail trail and rail
impact are drawn in your colour on both screens (Q3 `color1`), the first-person arms wear your skin, and the HUD
score boxes, obituaries and the scoreboard show names in their colours. The session validates both (an unknown skin
or colour index means the defaults); bots keep their name-derived skins and the default colours. The protocol
version stays 4: the new fields are optional on both sides.

**Drawing on your character** (キャラに絵を描く, in the settings): a 3D editor (`client/skinpaint.js`) where you paint
straight onto your chosen skin - pen, eraser, part fill, eyedropper, mirror painting, undo. Every paintable part of the
model has a second UV set into one 512 x 512 atlas (`layoutPaint` in `client/render/playermodel.js`: per-part charts
projected along each triangle's dominant axis, shelf-packed at the largest uniform density), identical on every client
for a given skin; the drawing is an RGBA overlay mixed over the skin's albedo in the player shader (glowing parts and
the colour stripe stay as they are). It is saved per skin in localStorage and sent once after WELCOME as `MSG.PAINT`
(`{ s: skin, d: PNG/WebP data URL }`, at most 60 000 characters, validated and rate-limited by the session), relayed to
the other player and to spectators, and handed to anyone who joins later. A drawing only shows while you play the skin
it was made for.

**Models, weapons and effects** (all procedural, no external assets): the three skins hang different parts on one
skeleton (Sarge: helmet with a visor slit, chest armour, round shoulder pads, belt pouches, backpack; Visor: full
helmet with a wrap-around glowing visor band, angular cyborg plates and glowing seams down the limbs and spine;
Anarki: bare head with goggles and a hair crest, open jacket over a bare chest, knee pads), each bone merged into one
mesh per material (~35 draw calls a player). They run with a leg cycle and torso lean, roll into strafes, tuck the
legs in the air, crouch, pitch the torso with the aim, hold big weapons two-handed and swing the free arm with the
machinegun / gauntlet, fall three ways when killed and vanish into gibs on a gib death. The seven weapons are the same
meshes in first and third person: bevelled plates, recessed panel lines, bolts, vents and cooling holes, a loaded
rocket in the launcher's bell, ringed energy coils on the railgun, rods with a crawling arc on the lightning gun, a
pulsing plasma core, a grooved pump the left hand rides on the shotgun, a brass belt on the machinegun and a hooked
saw blade with a motion-blur ring that fades in as the gauntlet spins up. Each weapon has its own 3-frame muzzle flash
(one sprite-sheet row, ~80 ms) at the barrel tip of both views; the rocket explosion plays a 32-frame fireball with a
white-hot core, a shock ring and a pooled point light; lightning hits sizzle with an animated electric sprite; blood
sprays away from the shooter with a hanging mist; items respawn in a shimmer of rising stars.

**Keys**: the panel lists every action (move, jump, crouch, fire, zoom, weapons 1-7, next / previous weapon,
scoreboard) with its current binding. Click a binding, then press a key, a mouse button or turn the wheel to rebind
it (Esc cancels); a key can only drive one action, so binding it elsewhere unbinds it there. Mouse buttons appear as
LMB / MMB / RMB, the wheel as WHEEL UP / WHEEL DOWN. **Reset defaults** restores the table above. Bindings live in
`localStorage` with the other settings; `client/input.js` resolves everything through the bindings map, and the help
line under the menu shows the current summary.

## Sounds and voices (OpenArena pack)

Weapons, impacts, footsteps, landings, pain / death / jump voices, item pickups and respawns, jump pads, teleporters, the
hit sound are the recordings of **OpenArena 0.8.8** (https://openarena.ws), the free Quake 3 clone,
under the **GNU GPL v2**: 88 cue files in `client/audio/sfx/` (22 kHz mono), with the license text (`COPYING`) and the authors' credits (`CREDITS.txt`) next to them. Those files are
GPL; the game code keeps its own terms. `tools/sfx_build.mjs --src DIR` rebuilds the pack from the extracted pk3 sound
trees, converting the format only: the set is mastered as a whole, so the balance between a rocket and a footstep is
the recordings' own, and the engine applies one gain per bus (`SFX_GAIN`) plus the usual spatialization, attenuation
and doppler (the rocket flight loop is a sample too). The three skins speak with three OpenArena models (Sarge,
the space marine, Tony); the machinegun, footsteps, bullet ricochets, lightning hits and death cries pick a random
take like Q3 does. The synthesized cue set (`docs/AUDIO.md`) stays in the engine as the fallback when the pack is not
loaded, and it is still what `tools/audio_measure.mjs` measures.

There is no announcer voice: the countdown and FIGHT use the synthesized beeps and chord. The server (or the P2P host)
still decides the medals, lead changes, frag and time warnings in `shared/game.js`; they appear as text (a medal badge
above the crosshair, a short line for the other calls) and the end-of-match table gets a MEDALS column.

## Tests and evidence

```sh
node --test "tests/*.test.mjs"                 # benchmark, gameplay rules, arena/rematch match flow, netcode end-to-end (about 90 s)
node tools/bot_duel.mjs --map arena_duel --seconds 180 --quiet    # headless bot-vs-bot duel report (frags, accuracy, liveliness)
node tools/netbench.mjs                        # latency/jitter/loss table (prediction error, rates, bandwidth, tick cost)
node tools/evidence.mjs --name run1 --port 27970 --seconds 20 [--latency 150 --jitter 30 --loss 2] [--headed]
node tools/screenshots.mjs --map arena_duel --port 27973   # vantage/effect screenshots + tone and performance metrics into .evidence/screens/
node tools/audio_measure.mjs --port 27974                  # offline render of every cue, loudness/attenuation rules, .evidence/audio/measure.json
```

`tools/evidence.mjs` starts a server with a bot, drives a real headless Edge/Chrome through puppeteer-core with
scripted input and writes screenshots plus fps/frame-time/netcode statistics to `.evidence/<name>/stats.json`.

The test files: `tests/benchmark.test.mjs` asserts every `[test]` row of `docs/BENCHMARK.md` against the constants and
against live simulation measurements; `tests/physics_cpm.test.mjs` measures the CPM air control against vq3 (heading
change, side-strafe speed, braking, unchanged ground movement, the rule's path through Game / session / WELCOME) and
the JOIN skin / colour validation; `tests/game.test.mjs` covers damage/armor/knockback, splash, rocket jumps,
items, spawns, telefrag, duel and arena match flow, out-of-ammo switching, lag-compensation rewind and the bots;
`tests/netcode.test.mjs` runs the real server with two headless clients at 0 ms, 100 ± 20 ms / 2 % and
150 ± 30 ms / 2 % loss and checks prediction error, acks, snapshot rate, consistency, lag compensation hit rates
(with and without `--no-lagcomp`) and server robustness (protocol check, malformed/flooded commands, disconnects);
`tests/render_world.test.mjs` checks the world builder's exact hidden-face cull
and `tests/bake_grid.test.mjs` the lighting bake's grid tracer against the brute-force one on every shipped map.

## World rendering

The world is one merged mesh per material (`client/render/world.js`), lit by a per-vertex bake (`bake.worker.js`:
ambient occlusion, shadowed point lights, one bounce, sky light and the emissive strips as area lights, the id Tech 3
lightmap role) with real-time lights only adding specular. Everything visual is procedural, no image assets:

- **Materials** (`client/render/materials.js`): every material is a pattern (stone blocks, riveted plates, grating,
  tech panels, trims, cornice mouldings, pipes, rock, cloth...) painted at 4 texels per world unit into albedo / normal
  / roughness / emissive canvases (256-512 px, tileable noise fields cached per size). Lava, jump pads, teleporters,
  item pads and lamps carry a time-driven emissive (`uTime`, `updateMaterials()`). `materialStats()` reports the
  generated textures: a duel map uses 29-38 materials, 47-58 MB of texture memory including mips, painted in ~1.7-2 s
  on the main thread while the bake runs in its worker. Open rooms see a `sky` shader dome (gradient, stars, drifting
  nebula) coloured by the map's `ambient.skyDome`.
- **Detail geometry** (`client/render/detail.js`): non-colliding architecture generated from the map's rooms, lights,
  items and triggers - cornices, skirting, pilasters and ribs, lintels and arch brackets over every doorway, ceiling
  beams, hanging lamps at the point lights, octagonal spawn pads under the pickups, jump pad rims, teleporter frames,
  ember rocks in the lava, pipes / cables / vents (tech style) or banners (gothic style), plus multiply-blended grime
  decals. Detail brushes carry `BRUSH_FLAGS.NOCOLLIDE`, exist only in the renderer and are drawn from the fragments
  left after the map's solids are subtracted, so movement, weapons, bots and the map tests see the playable geometry
  unchanged. Per-map style comes from `STYLES` (by map name); rooms are exposed by the map's `m.rooms`.
- **Bake cost**: the worker reads its candidate brushes off a 128-unit grid (`tests/bake_grid.test.mjs` asserts the
  result is identical to the brute-force tracer), which pays for the detail pass (+20-80% vertices).

## Layout

```
shared/     constants.js (Q3 values), vec3, brush, trace (box sweeps), pmove (bg_pmove port), map (builder DSL),
            game.js (players, weapons, projectiles, damage, items, match), bot.js, session.js (transport-agnostic
            authoritative session), protocol.js
server/     index.mjs (HTTP static + WebSocket server, flags), netsim.mjs (latency/jitter/loss simulator)
client/     main.js, input.js, hud.js, net/ (clientgame.js
            prediction+interpolation, transport.js WebSocket/WebRTC, host.js browser P2P host, headless.js Node
            driver for tests), render/, audio/
maps/       map modules (build(m) with the MapBuilder DSL); arena_duel.js is the competitive map
tools/      bot_duel.mjs, netbench.mjs, evidence.mjs, screenshots.mjs, audio_measure.mjs, build_static.mjs
tests/      node:test suites
docs/       BENCHMARK.md (reference targets), NETWORKING.md, LEDGER.md (progress), AUDIO.md
```
