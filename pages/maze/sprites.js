// Sprite placement and monster behaviour for the maze page: wall decorations
// (doors, banners, torches) and the monsters that walk the dungeon. Pure functions over the maze, the
// theme and a seeded random — no page state, no rendering, so the same code
// can be probed outside the app.
//
// A sprite is `{ x, y, texture, size, height, lift }` in cell units: a cell
// centre is `n + 0.5`, `size` is the width, `height` the height and `lift` the
// bottom above the floor (`0` = standing on it, negative = sunk into it).
//
// A monster additionally carries `dir` (compass index N, E, S, W), `phase`
// (its own seed for the wander random) and `target` (the cell centre it walks
// to, or null while it decides at a centre). Monsters move on the cell
// centrelines like the camera does, so they never clip a wall corner.

import { isOpen, isWalkable } from './maze.js';

export const NORTH = 0;
export const EAST = 1;
export const SOUTH = 2;
export const WEST = 3;

const DIR_X = [0, 1, 0, -1];
const DIR_Y = [-1, 0, 1, 0];
const OPPOSITE = [SOUTH, WEST, NORTH, EAST];

// Speeds in cells per second, the chase trigger and its stop distance.
// Slower than the camera walks (0.8 cells/s): a monster that overtakes the
// walker looks like a bug, and at 5 fps every extra cell per second is a jump.
const WALK_SPEED = 0.3;
const CHASE_SPEED = 0.6;
const SIGHT = 6;
// Never closer than this: the walker has to see the whole monster before the
// fight starts, and the camera stops at the same distance.
const MIN_GAP = 2.4;
// Inside this distance (and only with a clear corridor between) the walk stops
// and the fight runs.
export const ENGAGE = 2.6;
// One hit every HIT_INTERVAL seconds, HIT_DAMAGE per hit, MOB_HP per monster.
export const HIT_INTERVAL = 0.6;
export const HIT_DAMAGE = 1;
export const MOB_HP = 3;
// How long a hit flashes the monster, and how long it stays on screen dying.
export const FLASH_SECONDS = 0.12;
export const DEATH_SECONDS = 0.3;
// Share of the wander decisions that keep going straight instead of turning.
const STRAIGHT_CHANCE = 0.6;
// A monster spawns at least this many cells (Manhattan) from the start.
const MIN_SPAWN = 3;
// The maze's start cell: page.js resets the camera onto its centre.
const START = { x: 1, y: 1 };

// A stalled frame must not teleport a monster through a wall: a longer dt is
// walked in steps of at most this many seconds.
const STEP_SECONDS = 0.1;

// A monster floats at eye level (its centre on the horizon) instead of standing
// on the floor, so the fight happens face to face and the sprite is fully in
// frame before the walker reaches it.
export const MONSTER_SIZE = { width: 0.7, height: 0.8, lift: 0, eyeLevel: true };

export function makeMonster(texture, cellX, cellY, dir) {
  return {
    x: cellX + 0.5,
    y: cellY + 0.5,
    dir,
    texture,
    size: MONSTER_SIZE.width,
    height: MONSTER_SIZE.height,
    lift: MONSTER_SIZE.lift,
    eyeLevel: MONSTER_SIZE.eyeLevel,
    phase: 0,
    target: null,
    hp: MOB_HP,
    flash: 0,
    dying: 0,
    damage: 0,
  };
}

// Whether a cell belongs to one of the carved rooms.
function inRoom(maze, x, y) {
  for (const room of maze.rooms ?? []) {
    if (x >= room.x && x < room.x + room.width && y >= room.y && y < room.y + room.height) {
      return true;
    }
  }
  return false;
}

function openDirs(maze, x, y) {
  const dirs = [];
  for (let dir = 0; dir < 4; dir++) {
    if (isOpen(maze, x, y, dir)) dirs.push(dir);
  }
  return dirs;
}

// The wall decorations, shared by every biome: a door, a banner, a wall torch.
export const DECOR_TEXTURES = ['props/door.png', 'decor/banner.png', 'decor/torch.png'];

// Decor assets plus the two hands of the first-person view.
export function pageTextures(theme) {
  const keys = [...DECOR_TEXTURES, ...(theme.props ?? [])];
  return [...new Set(keys.filter(Boolean))];
}

export function monsterTextures(theme) {
  return [...new Set((theme.monsters ?? []).filter(Boolean))];
}

// Whether two cells see each other down a corridor: same row or column with
// no closed boundary in between.
function inLineOfSight(maze, fromX, fromY, toX, toY) {
  if (fromX === toX) {
    const a = Math.min(fromY, toY);
    const b = Math.max(fromY, toY);
    for (let y = a; y < b; y++) {
      if (!isOpen(maze, fromX, y, SOUTH)) return false;
    }
    return true;
  }
  if (fromY === toY) {
    const a = Math.min(fromX, toX);
    const b = Math.max(fromX, toX);
    for (let x = a; x < b; x++) {
      if (!isOpen(maze, x, fromY, EAST)) return false;
    }
    return true;
  }
  return false;
}

// Props at every dead end, the theme's start prop on the start cell and one
// `stairs` on a random far cell. Never a prop in a straight corridor, and never
// in the start cell except the start prop.
export function placeSprites({ maze, theme, themeAt, random }) {
  const pick = typeof random === 'function' ? random : () => 0.5;
  // A maze can hold several biomes, so the theme of the cell decides what is
  // placed there; without `themeAt` the whole maze uses `theme`.
  const themeOf = typeof themeAt === 'function' ? themeAt : () => theme;
  const deadEnds = [];

  for (let y = 1; y <= maze.size - 2; y++) {
    for (let x = 1; x <= maze.size - 2; x++) {
      const open = openDirs(maze, x, y);
      if (open.length === 1) deadEnds.push({ x, y });
    }
  }

  const taken = new Set([START.y * maze.size + START.x]);
  // Nothing lies on the floor any more: everything decorates a wall face, like
  // the doors do. `faces` maps a wall face to the texture drawn on it, `torches`
  // additionally carries a light.
  const faces = [];
  const torches = [];

  const closedDirs = (cellX, cellY) => {
    const dirs = [];
    for (let dir = 0; dir < 4; dir++) {
      if (!isOpen(maze, cellX, cellY, dir)) dirs.push(dir);
    }
    return dirs;
  };

  const faceAt = (x, y, dir) => ({ x, y, dir });

  // Rooms: a door in a wall, a banner on another wall and a torch to light it.
  for (const room of maze.rooms ?? []) {
    const wallsOfRoom = [];
    for (let y = room.y; y < room.y + room.height; y++) {
      for (let x = room.x; x < room.x + room.width; x++) {
        for (let dir = 0; dir < 4; dir++) {
          const nx = x + DIR_X[dir];
          const ny = y + DIR_Y[dir];
          const outside =
            nx < room.x || ny < room.y || nx >= room.x + room.width || ny >= room.y + room.height;
          if (!outside || isOpen(maze, x, y, dir)) continue;
          if (!isWalkable(maze, nx, ny)) continue;
          wallsOfRoom.push(faceAt(x, y, dir));
        }
      }
    }
    if (wallsOfRoom.length === 0) continue;

    const door = wallsOfRoom.splice(Math.floor(pick() * wallsOfRoom.length), 1)[0];
    faces.push({ ...door, texture: 'props/door.png' });
    if (wallsOfRoom.length > 0) {
      const banner = wallsOfRoom.splice(Math.floor(pick() * wallsOfRoom.length), 1)[0];
      faces.push({ ...banner, texture: 'decor/banner.png' });
    }
    if (wallsOfRoom.length > 0) {
      const spot = wallsOfRoom.splice(Math.floor(pick() * wallsOfRoom.length), 1)[0];
      faces.push({ ...spot, texture: 'decor/torch.png' });
      torches.push({ ...spot, light: 1 });
    }
  }

  // Corridors: a torch every few cells keeps them from going pitch black, and a
  // banner now and then. Only closed, walkable-facing walls are used.
  let corridorStep = 0;
  for (let y = 1; y <= maze.size - 2; y++) {
    for (let x = 1; x <= maze.size - 2; x++) {
      const cell = y * maze.size + x;
      if (taken.has(cell) || inRoom(maze, x, y)) continue;
      const dirs = closedDirs(x, y).filter((dir) =>
        isWalkable(maze, x + DIR_X[dir], y + DIR_Y[dir]),
      );
      if (dirs.length === 0) continue;
      corridorStep++;
      if (corridorStep % 5 !== 1) continue;
      const dir = dirs[Math.floor(pick() * dirs.length)];
      const torch = corridorStep % 10 === 1;
      faces.push({ x, y, dir, texture: torch ? 'decor/torch.png' : 'decor/banner.png' });
      if (torch) torches.push({ x, y, dir, light: 1 });
      taken.add(cell);
    }
  }

  // The start cell gets one torch so the first frame is not a dark box.
  const startDirs = closedDirs(START.x, START.y).filter((dir) =>
    isWalkable(maze, START.x + DIR_X[dir], START.y + DIR_Y[dir]),
  );
  if (startDirs.length > 0) {
    const dir = startDirs[0];
    faces.push({ x: START.x, y: START.y, dir, texture: 'decor/torch.png' });
    torches.push({ x: START.x, y: START.y, dir, light: 1 });
  }

  // One monster per theme key, each on its own cell at least MIN_SPAWN away
  // from the start. A second pass drops the "not on a prop" filter rather than
  // leaving a cramped maze without its monsters.
  // A monster spawns in a biome that actually lists it.
  const monsterKeys = [];
  for (const cellTheme of new Set(deadEnds.map(({ x, y }) => themeOf(x, y)))) {
    for (const key of monsterTextures(cellTheme)) {
      if (!monsterKeys.includes(key)) monsterKeys.push(key);
    }
  }
  if (monsterKeys.length === 0) monsterKeys.push(...monsterTextures(themeOf(START.x, START.y)));
  // One fight per ~30 s needs more than one monster per biome: repeat the pool
  // until there are at least four, so an encounter is never far away.
  for (let i = 0; monsterKeys.length > 0 && monsterKeys.length < 4; i++) {
    monsterKeys.push(monsterKeys[i % monsterKeys.length]);
  }
  const spawns = [];
  for (let pass = 0; pass < 2 && spawns.length < monsterKeys.length; pass++) {
    const used = new Set(spawns.map((spawn) => spawn.y * maze.size + spawn.x));
    const free = [];
    for (let y = 1; y <= maze.size - 2; y++) {
      for (let x = 1; x <= maze.size - 2; x++) {
        if (Math.abs(x - START.x) + Math.abs(y - START.y) < MIN_SPAWN) continue;
        if (used.has(y * maze.size + x)) continue;
        if (pass === 0 && taken.has(y * maze.size + x)) continue;
        free.push({ x, y });
      }
    }
    while (free.length > 0 && spawns.length < monsterKeys.length) {
      spawns.push(free.splice(Math.floor(pick() * free.length), 1)[0]);
    }
  }

  const monsters = spawns.map((cell, index) => {
    const monster = makeMonster(monsterKeys[index], cell.x, cell.y, Math.floor(pick() * 4));
    monster.phase = Math.floor(pick() * 0xffffffff) >>> 0;
    return monster;
  });

  return { monsters, faces, torches };
}

function mixed(seed) {
  // Integer hash to a float in 0..1: a monster's wander depends only on its
  // phase and its own decision counter, never on Math.random.
  let value = (seed | 0) ^ 0x9e3779b9;
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b) >>> 0;
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35) >>> 0;
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

// The exit at a cell centre: straight on with STRAIGHT_CHANCE, otherwise any
// other open side, reversed only in a dead end. `avoid` is the camera's cell
// when it is close enough to count.
function chooseExit(maze, x, y, dir, random, avoid) {
  const open = openDirs(maze, x, y);
  if (open.length === 0) return -1;
  const back = OPPOSITE[dir];
  const options = open.filter((candidate) => {
    if (candidate === back && open.length > 1) return false;
    if (avoid && x + DIR_X[candidate] === avoid.x && y + DIR_Y[candidate] === avoid.y) return false;
    return true;
  });
  if (options.length === 0) return -1;
  if (options.includes(dir) && random() < STRAIGHT_CHANCE) return dir;
  return options[Math.floor(random() * options.length)];
}

// The compass step that shortens the distance to the camera when both cells
// share a corridor; -1 when there is no line of sight.
function chaseDir(maze, cellX, cellY, camera) {
  const cameraX = Math.floor(camera.x);
  const cameraY = Math.floor(camera.y);
  if (cellX === cameraX && cellY === cameraY) return -1;
  if (!inLineOfSight(maze, cellX, cellY, cameraX, cameraY)) return -1;
  if (cellY === cameraY) return cameraX > cellX ? EAST : WEST;
  return cameraY > cellY ? SOUTH : NORTH;
}

// Whether one step of `length` cells would end at or inside `point`, leaving
// the sprite short of it rather than overshooting through a wall.
function reaches(mx, my, tx, ty, length) {
  return Math.hypot(tx - mx, ty - my) <= length;
}

// Walks one monster along the cell centrelines for at most `seconds`: a step
// ends either at the next cell centre (where the next exit is chosen) or short
// of it, and is clamped before the camera's centre so a monster never walks
// into the person.
function advance(maze, monster, camera, seconds, random) {
  const cameraCell = { x: Math.floor(camera.x), y: Math.floor(camera.y) };
  let remaining = seconds;
  // At most one centre per 0.45 cells, so this bound is never reached.
  let guard = Math.ceil(remaining / 0.45) + 8;

  while (remaining > 1e-9 && guard-- > 0) {
    if (!monster.target) {
      // At a centre: chase if the camera is in sight, else wander.
      const cellX = Math.round(monster.x - 0.5);
      const cellY = Math.round(monster.y - 0.5);
      const chase = chaseDir(maze, cellX, cellY, camera);
      let dir = chase >= 0 ? chase : chooseExit(maze, cellX, cellY, monster.dir, random, cameraCell);
      if (dir < 0) return;
      monster.dir = dir;
      monster.target = { x: cellX + 0.5 + DIR_X[dir], y: cellY + 0.5 + DIR_Y[dir] };
    }

    const speed = chaseDir(maze, Math.floor(monster.x), Math.floor(monster.y), camera) >= 0
      ? CHASE_SPEED
      : WALK_SPEED;
    const step = speed * remaining;
    const target = monster.target;
    const distance = Math.hypot(target.x - monster.x, target.y - monster.y);

    // Stop STOP cells short of the camera and never enter its cell.
    const cameraPoint = {
      x: Math.floor(camera.x) + 0.5,
      y: Math.floor(camera.y) + 0.5,
    };
    const toCamera = Math.hypot(cameraPoint.x - monster.x, cameraPoint.y - monster.y);
    if (Math.hypot(monster.x - camera.x, monster.y - camera.y) <= MIN_GAP) return;
    if (reaches(monster.x, monster.y, cameraPoint.x, cameraPoint.y, step)) {
      const gap = toCamera - MIN_GAP;
      if (gap <= 1e-6 || toCamera <= 1e-6) return;
      moveToward(monster, cameraPoint, Math.min(step, gap), camera, MIN_GAP);
      return;
    }

    if (distance <= step) {
      // Land exactly on the centre: float drift must never leave the centreline.
      if (Math.hypot(target.x - camera.x, target.y - camera.y) < MIN_GAP) return;
      monster.x = target.x;
      monster.y = target.y;
      monster.target = null;
      remaining -= distance / speed;
      continue;
    }
    if (!moveToward(monster, target, step, camera, MIN_GAP)) return;
    remaining = 0;
  }
}

// Moves a monster toward `point` but never ends a step closer than `gap` cells to
// the camera: the walker must always see the whole monster before the fight.
// Returns false when the step was refused, so the caller can stop advancing.
function moveToward(monster, point, length, camera, gap) {
  const dx = point.x - monster.x;
  const dy = point.y - monster.y;
  const distance = Math.hypot(dx, dy);
  if (distance <= 1e-9 || length <= 0) return false;
  const ratio = Math.min(1, length / distance);
  const nextX = monster.x + dx * ratio;
  const nextY = monster.y + dy * ratio;
  if (camera && Math.hypot(nextX - camera.x, nextY - camera.y) < gap) return false;
  monster.x = nextX;
  monster.y = nextY;
  return true;
}

// Moves every monster for one frame: WALK_SPEED while wandering, CHASE_SPEED
// when the camera is within SIGHT cells in the same corridor, stopping STOP
// cells short of it. A long dt is walked in short pieces so a stalled frame
// cannot teleport a monster through a wall. Deterministic for a seeded random.
export function stepMonsters({ maze, monsters, camera, dt, random }) {
  const seconds = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if (seconds === 0 || !Array.isArray(monsters)) return monsters;
  const count = Math.min(64, Math.ceil(seconds / STEP_SECONDS));
  const slice = seconds / count;
  const seed = typeof random === 'function' ? random : () => 0.5;

  for (const monster of monsters) {
    for (let i = 0; i < count; i++) {
      monster.phase = (monster.phase + 1) >>> 0;
      const roll = () => mixed(monster.phase ^ seed());
      advance(maze, monster, camera, slice, roll);
    }
  }
  return monsters;
}

// The monster that blocks the walk: the nearest live one within ENGAGE cells and
// in the same corridor. A dying monster still blocks until it is removed.
export function engagedMonster({ maze, monsters, camera }) {
  if (!Array.isArray(monsters)) return null;
  let best = null;
  let bestDistance = Infinity;
  for (const monster of monsters) {
    if (monster.hp <= 0 && monster.dying <= 0) continue;
    const distance = Math.hypot(monster.x - camera.x, monster.y - camera.y);
    if (distance > ENGAGE || distance >= bestDistance) continue;
    // It has to be in front of the walker, not beside or behind it: a monster
    // that is out of view must not freeze the camera.
    const ahead = (monster.x - camera.x) * Math.cos(camera.heading)
      + (monster.y - camera.y) * Math.sin(camera.heading);
    if (ahead < 0.5) continue;
    const monsterCell = { x: Math.floor(monster.x), y: Math.floor(monster.y) };
    const cameraCell = { x: Math.floor(camera.x), y: Math.floor(camera.y) };
    if (!inLineOfSight(maze, monsterCell.x, monsterCell.y, cameraCell.x, cameraCell.y)) {
      continue;
    }
    best = monster;
    bestDistance = distance;
  }
  return best;
}
