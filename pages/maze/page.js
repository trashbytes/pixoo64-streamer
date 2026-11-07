// "3D Maze" screensaver style page: a randomly generated dungeon labyrinth
// walked in first person, one whole-pixel raycast strip per screen column.
//
// All animation state lives in module scope (the maze is not a store value);
// only the seed is persisted, and only on `select`.

import { definePage } from '#pages/page-kit.js';
import { resolution, drawBox } from '#core/canvas.js';
import { generateMaze, isWalkable, isOpen } from './maze.js';

// Turn duration in seconds (dt is in seconds).
const TURN_SECONDS = 0.4;
// A stalled loop must not teleport the camera through a wall.
const MAX_STEP = 0.5;
const FOV = (66 * Math.PI) / 180;
// Projection-plane distance for a 1-unit-tall wall: the geometrically correct
// scale, so the corridor reads as a corridor instead of a narrow shaft.
const PROJ = 32 / Math.tan(FOV / 2);
// Effective wall height in cell units. The corridor is one cell wide, so a wall
// as tall as the cell fills the whole screen when the camera faces it head-on at
// 0.5 cells (which happens at every junction) — a screensaver must never lose
// floor and ceiling. 0.42 keeps the passage readable at every distance.
const WALL_HEIGHT = 0.42;
// Stone courses as a fraction of the wall height.
const MORTAR_COURSES = [0.3, 0.72];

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

// Four discrete shade steps, E/W faces lighter than N/S so corners read as
// corners. No per-pixel blending.
const SHADE_EW = ['#d2d2d2', '#a4a4a4', '#787878', '#525252'];
const SHADE_NS = ['#a8a8a8', '#808080', '#5c5c5c', '#3e3e3e'];
// The mortar courses are one darker step of the same face, so a wall keeps its
// side shading.
const MORTAR_EW = ['#9c9c9c', '#787878', '#565656', '#3a3a3a'];
const MORTAR_NS = ['#777777', '#5a5a5a', '#404040', '#2b2b2b'];
// Ceiling fades up, floor fades down: a static vertical ramp is geometrically
// right, because walking straight on does not move the horizon.
const CEILING_STEPS = ['#1b1b24', '#20202a', '#262631'];
const FLOOR_STEPS = ['#2c2c37', '#363642', '#404050', '#4a4a5a'];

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
};

function resetCamera() {
  state.turn = null;
  state.x = 1.5;
  state.y = 1.5;
  state.dir = isOpen(state.maze, 1, 1, EAST) ? EAST : SOUTH;
  state.heading = DIR_ANGLE[state.dir];
}

function regenerate(seed) {
  state.maze = generateMaze({ size: state.size, seed });
  resetCamera();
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
  if (state.turn) {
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
  const next = chooseExit(x, y, forward);
  if (!isOpen(state.maze, x, y, next)) {
    regenerate(state.maze.seed);
    return;
  }
  // Start the turn with the leftover slice of this frame: otherwise the frame
  // that arrives at a junction is still drawn facing the closed wall, which is
  // a flat grey screen on the panel.
  if (next !== forward) {
    startTurn(next);
    advanceTurn(Math.max(0, dt - distance / state.speed));
  }
}

// DDA over the cell grid. The maze walls are zero-thickness cell boundaries,
// so a ray does not stop at a solid cell: it stops at the first boundary whose
// wall bit is closed. Crossing an open boundary steps into the next cell.
// Returns the perpendicular distance and the world coordinate along the face.
function castRay(rayX, rayY) {
  let cellX = Math.floor(state.x);
  let cellY = Math.floor(state.y);
  const deltaX = rayX === 0 ? Infinity : Math.abs(1 / rayX);
  const deltaY = rayY === 0 ? Infinity : Math.abs(1 / rayY);
  const stepX = rayX < 0 ? -1 : 1;
  const stepY = rayY < 0 ? -1 : 1;
  let sideX = rayX < 0 ? (state.x - cellX) * deltaX : (cellX + 1 - state.x) * deltaX;
  let sideY = rayY < 0 ? (state.y - cellY) * deltaY : (cellY + 1 - state.y) * deltaY;
  const limit = state.maze.size * 2;

  for (let i = 0; i < limit; i++) {
    const vertical = sideX < sideY;
    const distance = vertical ? sideX : sideY;
    const dir = vertical ? (stepX > 0 ? EAST : WEST) : stepY > 0 ? SOUTH : NORTH;

    if (!isOpen(state.maze, cellX, cellY, dir)) {
      const along = vertical
        ? state.y + distance * rayY
        : state.x + distance * rayX;
      return { distance: Math.max(1e-4, distance), along, vertical };
    }

    if (vertical) {
      sideX += deltaX;
      cellX += stepX;
    } else {
      sideY += deltaY;
      cellY += stepY;
    }
  }
  return null;
}

function shadeIndex(distance) {
  if (distance < 1.5) return 0;
  if (distance < 3) return 1;
  if (distance < 6) return 2;
  return 3;
}

function drawScene() {
  const width = resolution.x;
  const height = resolution.y;
  const horizon = Math.min(height - 1, Math.max(1, Math.round(state.horizon)));

  const ceilingRows = horizon - 1;
  const floorRows = height - horizon;
  for (let i = 0; i < CEILING_STEPS.length; i++) {
    const y0 = Math.floor((ceilingRows * i) / CEILING_STEPS.length);
    const y1 = Math.floor((ceilingRows * (i + 1)) / CEILING_STEPS.length);
    drawBox({ x: 0, y: y0, width, height: y1 - y0, fillStyle: CEILING_STEPS[i] });
  }
  for (let i = 0; i < FLOOR_STEPS.length; i++) {
    const y0 = horizon + Math.floor((floorRows * i) / FLOOR_STEPS.length);
    const y1 = horizon + Math.floor((floorRows * (i + 1)) / FLOOR_STEPS.length);
    drawBox({ x: 0, y: y0, width, height: y1 - y0, fillStyle: FLOOR_STEPS[i] });
  }

  const dirX = Math.cos(state.heading);
  const dirY = Math.sin(state.heading);
  const plane = Math.tan(FOV / 2);
  const planeX = -dirY * plane;
  const planeY = dirX * plane;

  for (let column = 0; column < width; column++) {
    const cameraX = (2 * (column + 0.5)) / width - 1;
    const hit = castRay(dirX + planeX * cameraX, dirY + planeY * cameraX);
    if (!hit) continue;

    const step = shadeIndex(hit.distance);
    const ns = !hit.vertical;
    const lineHeight = Math.max(1, Math.round((PROJ * WALL_HEIGHT) / hit.distance));
    const start = Math.max(0, Math.round(horizon - lineHeight / 2));
    const end = Math.min(height, start + lineHeight);
    if (end <= start) continue;

    drawBox({
      x: column,
      y: start,
      width: 1,
      height: end - start,
      fillStyle: (ns ? SHADE_NS : SHADE_EW)[step],
    });

    // Two horizontal mortar courses at fixed world heights: they converge on
    // the horizon with distance, so the wall reads as stone courses instead of
    // a flat bar, and a diagonal wall stays a straight edge.
    const mortar = (ns ? MORTAR_NS : MORTAR_EW)[step];
    const thickness = Math.max(1, Math.round(lineHeight / 16));
    for (const fraction of MORTAR_COURSES) {
      const row = start + Math.round(fraction * lineHeight);
      if (row < start || row + thickness > end) continue;
      drawBox({ x: column, y: row, width: 1, height: thickness, fillStyle: mortar });
    }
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

export default definePage(import.meta.url, {
  defaults: {
    size: 11,
    speed: 1.5,
    seed: 0,
    horizon: 32,
  },

  setup({ settings, store }) {
    state.size = number(settings.size, 11);
    state.speed = number(settings.speed, 1.5);
    state.horizon = number(settings.horizon, 32);
    // The store keeps the last seed: a 0 in the config means "random once,
    // then stay deterministic across restarts".
    const stored = number(store.get('seed', 0), 0);
    regenerate(stored >>> 0 || number(settings.seed, 0) >>> 0);
  },

  async render({ settings, store, action, framerate }) {
    // Settings are re-read every frame: a capture run edits config.yaml.
    state.speed = number(settings.speed, 1.5);
    state.horizon = number(settings.horizon, 32);

    if (action === 'select') {
      const seed = (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
      regenerate(seed);
      drawScene();
      await store.set('seed', seed);
      return;
    }

    // Manual turn: only where the current cell actually has that exit open.
    if ((action === 'left' || action === 'right') && !state.turn) {
      const x = cellOf(state.x);
      const y = cellOf(state.y);
      const delta = action === 'right' ? 1 : -1;
      const target = (state.dir + delta + 4) % 4;
      if (isOpen(state.maze, x, y, target)) startTurn(target);
    }

    // dt in seconds: speed is cells per second, so the step is framerate-aware.
    const fps = number(framerate, 10) || 10;
    move(1 / fps);
    if (!cameraIsSane()) regenerate(state.maze?.seed || 1);
    drawScene();
  },
});
