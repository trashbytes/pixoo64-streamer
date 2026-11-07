// "3D Maze" screensaver style page: a randomly generated dungeon labyrinth
// walked in first person, texture-mapped per pixel by render.js.
//
// All animation state lives in module scope (the maze is not a store value);
// only the seed and the biome are persisted, and only on `select` / at setup.

import { createCanvas } from 'canvas';
import { definePage } from '#pages/page-kit.js';
import { resolution, context, drawAsset, drawText } from '#core/canvas.js';
import { generateMaze, mulberry32, planRoute, isWalkable, isOpen } from './maze.js';
import { THEMES, buildZones } from './themes.js';
import {
  engagedMonster,
  DEATH_SECONDS,
  FLASH_SECONDS,
  HIT_DAMAGE,
  HIT_INTERVAL,
} from './sprites.js';
import { placeSprites, stepMonsters, pageTextures, monsterTextures } from './sprites.js';
import { renderFrame } from './render.js';

// Turn duration in seconds. 0.4 s is exactly two frames at 5 fps, so a turn
// lasts the same time every time instead of 1 or 2 frames depending on where the
// frame boundary falls.
const TURN_SECONDS = 0.4;
// A breath after every step and after every turn, again a whole number of frames.
const PAUSE_SECONDS = 0.4;
// A stalled loop must not teleport the camera through a wall.
const MAX_STEP = 0.5;
const FOV = (66 * Math.PI) / 180;
// Projection-plane distance for a 1-unit-tall wall: the geometrically correct
// scale, so the corridor reads as a corridor instead of a narrow shaft.
const PROJ = 32 / Math.tan(FOV / 2);
// A wall face is one cell tall and one cell wide, so a 32x32 tile covers it
// exactly once: no stretching, no cropping, and two neighbouring cells show two
// tiles side by side.
const WALL_HEIGHT = 1;

const NORTH = 0;
const EAST = 1;
const SOUTH = 2;
const WEST = 3;
// `state.heading` is always an angle in radians; `state.dir` is the compass
// index (N, E, S, W) the walk logic works with. Keeping them apart is what makes
// a turn interpolation and a corridor decision the same value in the code.
// World y grows downwards, so north points up the screen: N = -PI/2, E = 0,
// S = +PI/2, W = PI. The renderer's `cos/sin(heading)` and the walker's compass
// index must be the same direction — a 90 degree offset reads as a camera that
// walks sideways into the walls.
const DIR_ANGLE = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];
// Signed travel along the walking axis, per compass index: N shortens y (world
// y grows downwards), E lengthens x, S lengthens y, W shortens x.
const DIR_STEP = [-1, 1, 1, -1];

// Wall and floor shading comes from the theme textures: no flat shade ramps.

const state = {
  maze: null,
  size: 11,
  speed: 1.5,
  horizon: 32,
  x: 1.5,
  y: 1.5,
  dir: EAST,
  heading: DIR_ANGLE[EAST],
  turn: null,
  theme: THEMES[0],
  // Per-cell biome index and the biomes this maze uses (see themes.js).
  zones: null,
  themes: [THEMES[0]],
  maxZones: 3,
  rooms: 3,
  mobHp: 3,
  // Encounter state: the hit timer and the damage numbers still on screen.
  fight: { timer: 0, numbers: [] },
  doors: new Map(),
  // The journey: a biome per chapter, walked along a planned route so the walk
  // never loops, and a lead corridor that keeps the previous biome at the start.
  chapter: 0,
  prevTheme: null,
  route: [],
  needChapter: false,
  // The walk is a sequence of steps and turns with a breath in between, not one
  // continuous glide: `pause` counts down the rest after a step or a turn, and
  // `pending` is the turn that starts when the pause is over.
  pause: 0,
  pending: null,
  monsters: [],
  // Wall decor lives in `faces` (a wall face -> texture), plus the torches that
  // light the maze. Nothing stands on the floor.
  faces: new Map(),
  torches: [],
  // Dust motes drifting around the camera, in world coordinates.
  dust: [],
  // The torch and the sword in the first-person view.
  bob: 0,
  swing: 0,
  flameFrame: 0,
  time: 0,
  lights: [],
  // Seeded from the maze seed, so the same maze always dresses the same way.
  random: mulberry32(1),
};

// Asset key -> { width, height, data } pixel buffers, converted once in setup.
const textures = {};
// The torch and sword overlays stay real images: the canvas helpers draw them.
const handAssets = {};
// The frame buffer and its ImageData, allocated once and reused every frame.
let imageData = null;
// The sprite list handed to the renderer each frame, rebuilt in place.
let spriteList = [];
// One warning per missing texture, not one per frame.
const missingReported = new Set();

function resetCamera() {
  state.turn = null;
  state.x = 1.5;
  state.y = 1.5;
  state.dir = isOpen(state.maze, 1, 1, EAST) ? EAST : SOUTH;
  state.heading = DIR_ANGLE[state.dir];
}

// How many cells of the route keep the previous biome: the corridor the walker
// has to take before a new biome starts.
const LEAD_CELLS = 6;

function regenerate(seed, themeName, log) {
  state.maze = generateMaze({ size: state.size, seed, rooms: state.rooms });
  state.random = mulberry32((state.maze.seed ^ 0x5bd1e995) >>> 0);
  // The route is planned once per chapter: a breadth-first path to the farthest
  // cell, so the walk follows it and can never loop.
  const planned = planRoute({ maze: state.maze, from: { x: 1, y: 1 } });
  state.route = planned.route;
  // The lead corridor is the start cell plus the first cells of the route: they
  // keep the previous biome, so a new biome always begins after a long corridor.
  const lead = [1 * state.maze.size + 1, ...state.route.slice(0, LEAD_CELLS)];
  const { zones, themes } = buildZones({
    maze: state.maze,
    chapter: state.chapter,
    leadCells: lead,
    previous: state.prevTheme,
    themeName,
  });
  state.zones = zones;
  state.themes = themes;
  state.theme = themes[themes.length - 1];
  state.needChapter = false;
  resetCamera();
  const zoneTheme = (x, y) => state.themes[state.zones[y * state.maze.size + x]] ?? state.themes[0];
  const placed = placeSprites({
    maze: state.maze,
    theme: state.theme,
    themeAt: zoneTheme,
    random: state.random,
  });
  state.monsters = placed.monsters;
  // Doors, banners and torches are wall faces: key them by cell and compass
  // index for the renderer. A face belongs to both of its cells (the DDA
  // reports the one the ray is standing in), so it is registered from both
  // sides.
  state.faces = new Map();
  const DIR_X = [0, 1, 0, -1];
  const DIR_Y = [-1, 0, 1, 0];
  for (const door of placed.faces ?? []) {
    const index = (door.y * state.maze.size + door.x) * 4 + door.dir;
    state.faces.set(index, door.texture);
    const nx = door.x + DIR_X[door.dir];
    const ny = door.y + DIR_Y[door.dir];
    if (nx >= 0 && ny >= 0 && nx < state.maze.size && ny < state.maze.size) {
      state.faces.set((ny * state.maze.size + nx) * 4 + ((door.dir + 2) % 4), door.texture);
    }
  }
  for (const monster of state.monsters) monster.hp = state.mobHp;
  // A torch lights the corridor from just in front of its wall face, at eye height.
  state.torches = (placed.torches ?? []).map((torch, index) => ({
    x: torch.x + 0.5 + DIR_X[torch.dir] * 0.45,
    y: torch.y + 0.5 + DIR_Y[torch.dir] * 0.45,
    phase: index * 1.7,
  }));
  state.dust = [];
  state.fight = { timer: 0, numbers: [] };
  if (log) {
    const names = state.themes.map((theme) => theme.name).join(' > ');
    const monsters = state.monsters.map((monster) => assetName(monster.texture)).join(', ');
    log.info(
      `maze ${state.maze.seed} chapter ${state.chapter} biomes [${names}] route ${state.route.length} cells`,
    );
    log.info(
      `decor: ${state.faces.size / 2} wall faces, ${state.torches.length} torches; monsters [${monsters}]`,
    );
  }
}

function assetName(key) {
  return String(key ?? '').split('/').pop().replace('.png', '');
}

function cellOf(value) {
  return Math.min(Math.max(0, Math.floor(value)), state.maze.size - 1);
}

function openDirs(x, y) {
  const dirs = [];
  for (let dir = 0; dir < 4; dir++) {
    if (isOpen(state.maze, x, y, dir)) dirs.push(dir);
  }
  return dirs;
}

// Shortest signed difference, so a turn never spins the long way round.
function angleDelta(from, to) {
  let delta = to - from;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  while (delta < -Math.PI) delta += 2 * Math.PI;
  return delta;
}

function startTurn(target) {
  state.turn = { from: state.heading, to: DIR_ANGLE[target], target, t: 0 };
}

function finishTurn() {
  state.dir = state.turn.target;
  state.heading = DIR_ANGLE[state.dir];
  state.turn = null;
}

// The compass direction the corridor logic uses: the target while a turn is in
// flight, otherwise the settled heading.
function currentDir() {
  return state.turn ? state.turn.target : state.dir;
}

function isHorizontal() {
  const dir = currentDir();
  return dir === EAST || dir === WEST;
}

// The next cell centre strictly ahead in the travel direction. Cell centres sit
// at `k + 0.5`, so every arrival lands exactly on a centre and the exit can be
// decided there; travelling to a centre is only ever started along an open
// wall, which is what keeps the camera out of the stone.
function centreAhead(pos, step) {
  return step > 0 ? Math.floor(pos - 0.5) + 1.5 : Math.ceil(pos - 0.5) - 0.5;
}

// Prefer straight on (a screensaver wants long corridors); a junction with a
// side exit turns only every fourth time. Never reverse unless the cell is a
// dead end.
function chooseExit(x, y, forward) {
  const dirs = openDirs(x, y);
  const back = (forward + 2) % 4;
  const straight = dirs.includes(forward);
  const side = dirs.filter((dir) => dir !== forward && dir !== back);
  if (side.length > 0 && (!straight || Math.random() < 0.25)) {
    return side[Math.floor(Math.random() * side.length)];
  }
  if (straight) return forward;
  if (side.length > 0) return side[0];
  return back;
}

// Advances a turn in flight. Returns true when it finished, which means the
// caller may use the rest of the frame's time.
function advanceTurn(dt) {
  state.turn.t += dt;
  const progress = Math.min(1, state.turn.t / TURN_SECONDS);
  if (progress >= 1) {
    finishTurn();
    return true;
  }
  const delta = angleDelta(state.turn.from, state.turn.to);
  state.heading = state.turn.from + delta * progress;
  return false;
}

// One motion tick: turn in place first, then walk to the next cell centre and
// choose the exit there.
function move(dt) {
  if (state.pause > 0) {
    state.pause = Math.max(0, state.pause - dt);
    return;
  }
  if (state.turn) {
    if (advanceTurn(dt)) state.pause = PAUSE_SECONDS;
    return;
  }
  if (state.pending !== null) {
    const target = state.pending;
    state.pending = null;
    startTurn(target);
    advanceTurn(dt);
    return;
  }

  const horizontal = isHorizontal();
  const forward = currentDir();
  const step = DIR_STEP[forward];
  const pos = horizontal ? state.x : state.y;
  const target = centreAhead(pos, step);
  const remaining = Math.min(MAX_STEP, state.speed * dt);
  const distance = Math.abs(target - pos);

  if (distance > remaining) {
    if (horizontal) state.x = pos + step * remaining;
    else state.y = pos + step * remaining;
    return;
  }

  // Snap onto the centre: float drift must never leave the centreline, and the
  // exit is only ever chosen from a centre, never mid-corridor.
  if (horizontal) state.x = target;
  else state.y = target;

  const x = cellOf(state.x);
  const y = cellOf(state.y);
  // The walk follows the planned route, never a random exit, so it cannot loop.
  while (state.route.length > 0 && state.route[0] === y * state.maze.size + x) {
    state.route.shift();
  }
  const next = routeDir(x, y);
  if (next === null) {
    // The chapter's route ends here; render() builds the next chapter, whose
    // first cells keep the current biome so the switch happens after a long
    // corridor.
    state.needChapter = true;
    return;
  }
  // Every arrival at a cell centre pauses first; a turn only starts once that
  // pause is over, so a step never runs straight into a rotation.
  state.pause = PAUSE_SECONDS;
  state.pending = next !== forward ? next : null;
}

// Compass direction from the camera's cell to the next route cell, or null when
// the route is finished.
// A new maze for the next chapter: the seed is derived from the current one, so
// the same journey repeats after a restart with the same stored seed.
function nextChapterSeed() {
  return (Math.imul(state.maze.seed ^ 0x9e3779b9, 1664525) + 1013904223) >>> 0 || 1;
}

// The next biome in the fixed order, entered through a lead corridor of the
// previous one.
function nextChapter(themeName, log) {
  state.prevTheme = state.theme;
  state.chapter += 1;
  regenerate(nextChapterSeed(), themeName, log);
}

function routeDir(cellX, cellY) {
  const target = state.route[0];
  if (target === undefined) return null;
  const size = state.maze.size;
  const tx = target % size;
  const ty = (target - tx) / size;
  if (tx > cellX) return EAST;
  if (tx < cellX) return WEST;
  if (ty > cellY) return SOUTH;
  return NORTH;
}

// The page writes the 64x64 frame itself instead of using the drawing helpers:
// a raycaster samples a texture per pixel (floor, ceiling and wall texels),
// which drawBox/drawAsset cannot express. The frame is still handed to the
// shared canvas exactly once, as one putImageData call.
function drawScene() {
  const width = resolution.x;
  const height = resolution.y;
  const dirX = Math.cos(state.heading);
  const dirY = Math.sin(state.heading);
  const plane = Math.tan(FOV / 2);

  // Monsters are the only sprites left; everything else is painted on a wall.
  spriteList.length = state.monsters.length;
  for (let i = 0; i < state.monsters.length; i++) spriteList[i] = state.monsters[i];

  renderFrame({
    pixels: imageData.data,
    width,
    height,
    maze: state.maze,
    camera: {
      x: state.x,
      y: state.y,
      heading: state.heading,
      horizon: state.horizon,
      dirX,
      dirY,
      planeX: -dirY * plane,
      planeY: dirX * plane,
      focal: width / 2,
      proj: PROJ,
      wallHeight: WALL_HEIGHT,
    },
    themes: state.themes,
    zones: state.zones,
    doors: state.faces,
    textures,
    sprites: spriteList,
    lights: state.lights,
    dust: state.dust,
  });
  context.putImageData(imageData, 0, 0);
  drawHands();
  drawNumbers();
}

// How long a damage number stays on screen, in seconds.
const NUMBER_SECONDS = 0.7;

// One step of the encounter: age the flashes and the damage numbers, land a hit
// every HIT_INTERVAL, and take a monster off the list once its death flash is
// over. The walk itself is blocked by the caller while something is engaged.
function runFight(engaged, dt, log) {
  const fight = state.fight;

  for (const monster of state.monsters) {
    if (monster.flash > 0) monster.flash = Math.max(0, monster.flash - dt);
    if (monster.hp <= 0 && monster.dying === 0) monster.dying = DEATH_SECONDS;
    if (monster.dying > 0) monster.dying -= dt;
  }
  state.monsters = state.monsters.filter(
    (monster) => !(monster.hp <= 0 && monster.dying <= 0),
  );

  for (const number of fight.numbers) number.age += dt;
  fight.numbers = fight.numbers.filter((number) => number.age < NUMBER_SECONDS);

  if (!engaged || engaged.hp <= 0) {
    fight.timer = 0;
    return;
  }

  fight.timer += dt;
  while (fight.timer >= HIT_INTERVAL && engaged.hp > 0) {
    fight.timer -= HIT_INTERVAL;
    engaged.hp -= HIT_DAMAGE;
    engaged.flash = FLASH_SECONDS;
    state.swing = 0.25;
    fight.numbers.push({ x: engaged.x, y: engaged.y, value: HIT_DAMAGE, age: 0 });
    if (engaged.hp <= 0 && log) log.info(`mob ${assetName(engaged.texture)} down`);
  }
}

// Everything that only moves the light and the view: the torch flicker, the
// hand bob while walking, the sword swing after a hit and the dust around the
// camera.
function updateAtmosphere(dt, engaged) {
  state.time += dt;
  state.flameFrame = Math.floor(state.time * 8) % HAND_FRAMES;
  if (state.swing > 0) state.swing = Math.max(0, state.swing - dt);
  const moving = !engaged && !state.turn && state.pause <= 0;
  state.bob = moving ? state.bob + dt * 9 : state.bob;
  // Each torch flickers on its own phase, so a corridor never pulses in sync.
  state.lights = state.torches.map((torch) => ({
    x: torch.x,
    y: torch.y,
    strength: 0.9 + Math.sin(state.time * 7 + torch.phase) * 0.18,
  }));
  updateDust(dt);
}

// The first-person view: a burning torch in one hand and a sword in the other.
// They are drawn over the finished frame with the shared canvas helpers, with a
// small bob while walking and a swing on every hit. The torch is 24x24 in the
// bottom-left corner, the sword 30x30 in the bottom-right one, one pixel off the
// edge: the corridor's centre and its vanishing point stay clear, and the
// assets carry their own transparency, so nothing is clipped.
const HAND_FRAMES = 3;
function drawHands() {
  const bob = Math.round(Math.sin(state.bob) * 2);
  const torch = handAssets['hands/torch' + state.flameFrame + '.png'];
  const sword = handAssets[state.swing > 0 ? 'hands/sword1.png' : 'hands/sword0.png'];
  const swingDrop = state.swing > 0 ? -4 : 0;
  if (torch) drawAsset(torch, 0, 40 + bob);
  if (sword) drawAsset(sword, 33, 33 + bob + swingDrop);
}

// Dust motes drift around the camera: a mote that leaves the window in front of
// the camera is wrapped around to the other side, so a handful of them keeps
// the air alive for a whole chapter. The window is short (the renderer only
// draws dust within 2.5 cells) and never reaches the ceiling.
const DUST_COUNT = 9;
const DUST_WINDOW = 2.4;
function seedDust() {
  state.dust.length = 0;
  for (let i = 0; i < DUST_COUNT; i++) {
    state.dust.push({
      x: state.x + (state.random() - 0.5) * 2 * DUST_WINDOW,
      y: state.y + (state.random() - 0.5) * 2 * DUST_WINDOW,
      // Below eye level only: the ceiling band of the view stays clear.
      z: 0.1 + state.random() * 0.35,
      drift: 0.03 + state.random() * 0.04,
      phase: state.random() * Math.PI * 2,
    });
  }
}

function updateDust(dt) {
  if (state.dust.length === 0) seedDust();
  for (const mote of state.dust) {
    mote.z -= mote.drift * dt;
    if (mote.z < 0.08) mote.z += 0.4;
    // An axis-aligned window around the camera: wrap the mote to the far side
    // instead of letting it trail behind the walker forever.
    const dx = mote.x - state.x;
    const dy = mote.y - state.y;
    if (Math.abs(dx) > DUST_WINDOW) mote.x -= Math.sign(dx) * 2 * DUST_WINDOW;
    if (Math.abs(dy) > DUST_WINDOW) mote.y -= Math.sign(dy) * 2 * DUST_WINDOW;
  }
}

// The damage numbers are the only canvas-helper drawing: they sit above the
// monster in screen space, drift up with age and are gone in under a second.
function drawNumbers() {
  const numbers = state.fight.numbers;
  if (numbers.length === 0) return;
  const dirX = Math.cos(state.heading);
  const dirY = Math.sin(state.heading);
  for (const number of numbers) {
    const dx = number.x - state.x;
    const dy = number.y - state.y;
    const forward = dx * dirX + dy * dirY;
    if (forward <= 0.05) continue;
    const lateral = dy * dirX - dx * dirY;
    const screenX = Math.round(resolution.x / 2 + (lateral / forward) * PROJ);
    const screenY = Math.round(state.horizon - 12 - number.age * 16);
    if (screenX < -8 || screenX > resolution.x + 8) continue;
    drawText({
      text: String(number.value),
      x: screenX,
      y: screenY,
      align: 'center',
      size: 8,
      color: '#ffd54a',
      mode: 'draw',
    });
  }
}

function cameraIsSane() {
  if (!state.maze) return false;
  if (!Number.isFinite(state.x) || !Number.isFinite(state.y)) return false;
  if (!Number.isFinite(state.heading)) return false;
  const x = cellOf(state.x);
  const y = cellOf(state.y);
  if (!isWalkable(state.maze, x, y)) return false;
  // Centreline: the cross axis sits exactly on a cell centre at all times.
  const horizontal = isHorizontal();
  const across = horizontal ? state.y : state.x;
  return Math.abs(across - (Math.floor(across) + 0.5)) < 1e-6;
}

function number(value, fallback) {
  return Number.isFinite(Number(value)) ? Number(value) : fallback;
}

// Contrast stretch around the texture's mean: out = mean + (in - mean) * k.
// A per-channel stretch would shift the hue, so the factor comes from the mean
// luminance and scales all three channels by the same amount.
function boostContrast(data, strength = 1.25) {
  let sum = 0;
  const count = data.length / 4;
  for (let i = 0; i < data.length; i += 4) {
    sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  const mean = sum / count;
  for (let i = 0; i < data.length; i += 4) {
    for (let channel = 0; channel < 3; channel++) {
      const value = data[i + channel];
      const stretched = value + (value - mean) * (strength - 1);
      data[i + channel] = stretched < 0 ? 0 : stretched > 255 ? 255 : stretched;
    }
  }
}

// The wall art is pre-squashed to the wall's aspect (32x13 texels, i.e. one
// cell wide and 0.42 high). Wrapped once over the face it reads as wide flat
// bars at 64x64, and the repeat shows. The renderer repeats a texture once per
// cell across and down the face instead, so the squashed art is first turned
// back into the square stones it was drawn from (the inverse of the pre-squash
// in native pixels, which keeps the art untouched and unsmoothed) and then
// retiled with the rows offset like a stone wall. The detail is sampled from
// the art itself; only the stone edges and the joints are decided here.
const STONE_ROWS = 7;
const STONE_COLUMNS = 4;
const JOINT = [16, 13, 11];

function squareStone(source) {
  // The art's real size: the tile is drawn once and then stretched, so its
  // pixels are `width / aspect` tall.
  const square = source.width;
  const artHeight = Math.max(1, Math.round((source.height * source.height) / source.width));
  const sample = (x, y) => {
    const tx = clampInt(Math.floor(x), 0, source.width - 1);
    const ty = clampInt(Math.floor(y), 0, artHeight - 1);
    return (ty * source.width + tx) * 4;
  };
  const out = new Uint8ClampedArray(source.width * source.width * 4);
  const stoneWidth = square / STONE_COLUMNS;
  const stoneHeight = square / STONE_ROWS;
  // Native pixels per squashed row: 13 rows of art stretched over `square`.
  const stretch = artHeight / source.height;
  for (let row = 0; row < STONE_ROWS; row++) {
    const y0 = Math.floor(row * stoneHeight);
    const y1 = Math.floor((row + 1) * stoneHeight);
    // Every other course is shifted by half a stone, as in a real wall.
    const offset = row % 2 === 0 ? 0 : stoneWidth / 2;
    for (let y = y0; y < y1; y++) {
      const localY = y - y0;
      const stoneLast = y1 - y0 - 1;
      for (let x = 0; x < square; x++) {
        const shifted = (x + offset) % square;
        const stone = Math.floor(shifted / stoneWidth);
        const localX = shifted - stone * stoneWidth;
        const edgeX = localX === 0 || localX === stoneWidth - 1;
        const edgeY = localY === 0 || localY === stoneLast;
        const source_index = sample(x, y * stretch);
        const at = (y * square + x) * 4;
        if (edgeX || edgeY) {
          for (let channel = 0; channel < 3; channel++) out[at + channel] = JOINT[channel];
          out[at + 3] = 255;
          continue;
        }
        // A trowel of shade under every stone and light on its top edge: the
        // block form the panel needs to read stone instead of noise.
        const shade = localY === 2 ? 0.6 : localY === 1 ? 1.25 : 1;
        for (let channel = 0; channel < 3; channel++) {
          out[at + channel] = source.data[source_index + channel] * shade;
        }
        out[at + 3] = 255;
      }
    }
  }
  return { width: square, height: square, data: out };
}

function clampInt(value, low, high) {
  return value < low ? low : value > high ? high : value;
}

// Every texture and sprite a theme can reference, converted once into an RGBA
// pixel buffer: a 32x32 Image drawn 1:1 into an offscreen canvas and read back.
// A missing asset is logged once and simply left out of the map, so the
// renderer falls back to its flat colour (or skips the sprite) instead of
// throwing.
function convertTextures(assets, log) {
  const keys = new Set();
  for (const theme of THEMES) {
    for (const key of [theme.wall, theme.floor, theme.ceiling]) {
      if (key) keys.add(key);
    }
    for (const key of pageTextures(theme)) keys.add(key);
    for (const key of monsterTextures(theme)) keys.add(key);
  }

  for (const key of keys) {
    const image = assets?.[key];
    if (!image || Array.isArray(image) || !image.width || !image.height) {
      if (!missingReported.has(key)) {
        missingReported.add(key);
        log?.warn(`texture "${key}" is missing, falling back to a flat colour`);
      }
      delete textures[key];
      continue;
    }
    const canvas = createCanvas(image.width, image.height);
    const offscreen = canvas.getContext('2d', { willReadFrequently: true });
    offscreen.imageSmoothingEnabled = false;
    offscreen.drawImage(image, 0, 0);
    const { data } = offscreen.getImageData(0, 0, image.width, image.height);
    // The tiles are drawn for a 320x200 screen; at 64x64 a flat stone tile turns
    // into a grey field. Stretch the contrast around each texture's own mean so
    // the mortar lines and speckles survive the downscale. A sprite's mean is
    // taken over its holes, so stretching it would crush the outline: only the
    // opaque tiles are stretched.
    if (isOpaque(data)) boostContrast(data);
    textures[key] = { width: image.width, height: image.height, data };
  }
  // The biome walls are the squashed tiles: every one of them becomes the
  // square stone tile the renderer repeats over a face.
  for (const theme of THEMES) {
    const wall = textures[theme.wall];
    if (!wall || wall.height === wall.width) continue;
    textures[theme.wall] = squareStone(wall);
  }
}

function isOpaque(data) {
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 255) return false;
  }
  return true;
}

export default definePage(import.meta.url, {
  defaults: {
    // 13x13 leaves room for three 3x3 rooms with a one-cell gap each.
    size: 13,
    speed: 0.625,
    maxZones: 3,
    rooms: 3,
    mobHp: 3,
    seed: 0,
    horizon: 32,
    theme: 'auto',
  },

  setup({ settings, assets, store, log }) {
    state.chapter = 0;
    state.prevTheme = null;
    state.size = number(settings.size, 13);
    state.speed = number(settings.speed, 0.625);
    state.rooms = number(settings.rooms, 3);
    state.horizon = number(settings.horizon, 32);
    // The context allocates the ImageData; its `.data` is what the renderer fills.
    imageData = context.createImageData(resolution.x, resolution.y);
    convertTextures(assets, log);
    for (const key of Object.keys(assets)) {
      if (key.startsWith('hands/')) handAssets[key] = assets[key];
    }
    // The store keeps the last seed and its biome: a 0 in the config means
    // "random once, then stay deterministic across restarts". A stored seed
    // reproduces its biome, so the stored `theme` only records the last one.
    const stored = number(store.get('seed', 0), 0);
    const themeName = String(settings.theme ?? 'auto');
    regenerate(stored >>> 0 || number(settings.seed, 0) >>> 0, themeName, log);
    Promise.resolve(store.set('theme', state.theme.name)).catch(() => {});
  },

  async render({ settings, store, action, framerate, log }) {
    // Settings are re-read every frame: a capture run edits config.yaml.
    state.speed = number(settings.speed, 0.625);
    state.horizon = number(settings.horizon, 32);
    state.maxZones = number(settings.maxZones, 3);
    state.rooms = number(settings.rooms, 3);
    state.mobHp = Math.max(1, number(settings.mobHp, 3));
    const themeName = String(settings.theme ?? 'auto');

    if (action === 'select') {
      const seed = (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
      state.prevTheme = null;
      regenerate(seed, themeName, log);
      drawScene();
      await store.set('seed', seed);
      await store.set('theme', state.theme.name);
      return;
    }

    // dt in seconds: speed is cells per second, so the step is framerate-aware.
    const fps = number(framerate, 10) || 10;
    const dt = 1 / fps;

    // A monster within reach and in the same corridor blocks the walk: no step,
    // no turn, only the fight. Everything below still ages the effects.
    // A fight only starts with the view settled: never in the middle of a turn.
    const engaged = state.turn
      ? null
      : engagedMonster({
          maze: state.maze,
          monsters: state.monsters,
          camera: { x: state.x, y: state.y, heading: state.heading },
        });

    if (!engaged) {
      // Manual turn: only where the current cell actually has that exit open.
      if ((action === 'left' || action === 'right') && !state.turn) {
        const x = cellOf(state.x);
        const y = cellOf(state.y);
        const delta = action === 'right' ? 1 : -1;
        const target = (state.dir + delta + 4) % 4;
        if (isOpen(state.maze, x, y, target)) startTurn(target);
      }
      move(dt);
    }

    if (!cameraIsSane()) regenerate(state.maze?.seed || 1, themeName, log);
    // Monsters walk after the camera moved, so they react to where it is now.
    if (!engaged) {
      stepMonsters({
        maze: state.maze,
        monsters: state.monsters,
        camera: { x: state.x, y: state.y },
        dt,
        random: state.random,
      });
    }

    runFight(engaged, dt, log);
    if (state.needChapter) nextChapter(themeName, log);
    updateAtmosphere(dt, engaged);
    drawScene();
  },
});
