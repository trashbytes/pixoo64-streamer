// Sprite placement and monster behaviour for the maze page: props that dress
// the dungeon and monsters that walk it. Pure functions over the maze, the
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
// How far a prop is pushed into the wall it stands against, in cells.
const PROP_INSET = 0.38;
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

// Narrow enough that a prop pushed PROP_INSET into a wall never reaches the
// cell centre the camera walks through.
export const PROP_SIZE = { width: 0.6, height: 0.58, lift: 0 };
// A monster floats at eye level (its centre on the horizon) instead of standing
// on the floor, so the fight happens face to face and the sprite is fully in
// frame before the walker reaches it.
export const MONSTER_SIZE = { width: 0.7, height: 0.8, lift: 0, eyeLevel: true };
export function makeProp(texture, cellX, cellY, lift = PROP_SIZE.lift) {
  return {
    x: cellX + 0.5,
    y: cellY + 0.5,
    texture,
    size: PROP_SIZE.width,
    height: PROP_SIZE.height,
    lift,
  };
}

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

function openDirs(maze, x, y) {
  const dirs = [];
  for (let dir = 0; dir < 4; dir++) {
    if (isOpen(maze, x, y, dir)) dirs.push(dir);
  }
  return dirs;
}

// Prop assets of one theme, deduplicated and in theme order.
export function propTextures(theme) {
  const keys = [...(theme.props ?? []), theme.startProp].filter(Boolean);
  return [...new Set(keys)];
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
  const props = [];
  const deadEnds = [];

  for (let y = 1; y <= maze.size - 2; y++) {
    for (let x = 1; x <= maze.size - 2; x++) {
      const open = openDirs(maze, x, y);
      if (open.length === 1) deadEnds.push({ x, y });
    }
  }

  const taken = new Set([START.y * maze.size + START.x]);
  const doors = [];

  // A prop never stands in the walking lane: it sits tight against a closed wall
  // of its cell, pushed into the stone by PROP_INSET, so the camera walks past it
  // instead of through it. A door is not a prop at all — it is one wall face.
  const closedDirs = (cellX, cellY) => {
    const dirs = [];
    for (let dir = 0; dir < 4; dir++) {
      if (!isOpen(maze, cellX, cellY, dir)) dirs.push(dir);
    }
    return dirs;
  };

  const placeAgainstWall = (cellX, cellY, texture, dirs) => {
    if (dirs.length === 0) return false;
    const dir = dirs[Math.floor(pick() * dirs.length)];
    const prop = makeProp(texture, cellX, cellY);
    prop.x = cellX + 0.5 + DIR_X[dir] * PROP_INSET;
    prop.y = cellY + 0.5 + DIR_Y[dir] * PROP_INSET;
    props.push(prop);
    taken.add(cellY * maze.size + cellX);
    return true;
  };

  // Dead ends: one prop against the end wall, never in the middle of the cell.
  for (const { x, y } of deadEnds) {
    if (x === START.x && y === START.y) continue;
    const cellTheme = themeOf(x, y);
    const pool = propTextures(cellTheme).filter((key) => key !== cellTheme.startProp);
    const choices = pool.length > 0 ? pool : [cellTheme.startProp];
    const texture = choices[Math.floor(pick() * choices.length)];
    placeAgainstWall(x, y, texture, closedDirs(x, y));
  }

  // Rooms: a door in a wall and one or two props against other walls. The door is
  // a wall face, so nobody can stand in it and nothing blocks the floor.
  for (const room of maze.rooms ?? []) {
    const cellTheme = themeOf(room.x, room.y);
    const pool = propTextures(cellTheme).filter((key) => key !== cellTheme.startProp);
    const choices = pool.length > 0 ? pool : [cellTheme.startProp];

    const faces = [];
    for (let y = room.y; y < room.y + room.height; y++) {
      for (let x = room.x; x < room.x + room.width; x++) {
        for (let dir = 0; dir < 4; dir++) {
          const nx = x + DIR_X[dir];
          const ny = y + DIR_Y[dir];
          const outside =
            nx < room.x || ny < room.y || nx >= room.x + room.width || ny >= room.y + room.height;
          // Only a real wall of the room, not its doorway.
          if (!outside || isOpen(maze, x, y, dir)) continue;
          faces.push({ x, y, dir });
        }
      }
    }
    if (faces.length === 0) continue;

    // A door is only worth a wall face that can be seen: its outside cell has to
    // be walkable, otherwise the door would look into the border ring.
    const visible = faces.filter((face) =>
      isWalkable(maze, face.x + DIR_X[face.dir], face.y + DIR_Y[face.dir]),
    );
    const doorPool = visible.length > 0 ? visible : faces;
    const door = doorPool.splice(Math.floor(pick() * doorPool.length), 1)[0];
    const doorIndex = faces.indexOf(door);
    if (doorIndex >= 0) faces.splice(doorIndex, 1);
    doors.push({ x: door.x, y: door.y, dir: door.dir, texture: 'props/door.png' });

    const extras = 1 + (pick() < 0.5 ? 1 : 0);
    for (let i = 0; i < extras && faces.length > 0; i++) {
      const face = faces.splice(Math.floor(pick() * faces.length), 1)[0];
      const prop = makeProp(choices[Math.floor(pick() * choices.length)], face.x, face.y);
      prop.x = face.x + 0.5 + DIR_X[face.dir] * PROP_INSET;
      prop.y = face.y + 0.5 + DIR_Y[face.dir] * PROP_INSET;
      props.push(prop);
      taken.add(face.y * maze.size + face.x);
    }
  }

  // The start prop and the stairs also hug a wall.
  placeAgainstWall(
    START.x,
    START.y,
    themeOf(START.x, START.y).startProp,
    closedDirs(START.x, START.y),
  );

  const minimum = Math.floor(maze.size / 2);
  const far = [];
  for (let y = 1; y <= maze.size - 2; y++) {
    for (let x = 1; x <= maze.size - 2; x++) {
      if (Math.abs(x - START.x) + Math.abs(y - START.y) < minimum) continue;
      if (taken.has(y * maze.size + x)) continue;
      far.push({ x, y });
    }
  }
  if (far.length > 0) {
    const cell = far[Math.floor(pick() * far.length)];
    placeAgainstWall(cell.x, cell.y, 'props/stairs.png', closedDirs(cell.x, cell.y));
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

  return { props, monsters, doors };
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
