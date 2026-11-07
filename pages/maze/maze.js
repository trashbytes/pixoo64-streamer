// Seeded dungeon maze generator for the maze page (and its unit test).
//
// One wall bitmask per cell: N = 1, E = 2, S = 4, W = 8. An open side is open in
// both neighbours, so the grid is the single source of truth for the raycaster
// and the walker. Everything here is synchronous and pure: no store, no I/O.

export const N = 1;
export const E = 2;
export const S = 4;
export const W = 8;

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];
const WALL = [N, E, S, W];
const OPPOSITE = [S, W, N, E];

// mulberry32: tiny seeded PRNG, deterministic for a given 32-bit seed.
export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// An odd size keeps the border ring wall-only; an even one is bumped up so a
// caller-supplied size can never produce a border that is not solid.
function normalizeSize(size) {
  const value = Number.isFinite(size) ? Math.floor(size) : 11;
  const clamped = Math.min(63, Math.max(5, value));
  return clamped % 2 === 1 ? clamped : clamped + 1;
}

function randomSeed() {
  return (Math.random() * 0x100000000) >>> 0;
}

// Carves a perfect maze with an iterative recursive-backtracker (an explicit
// stack, so a large grid cannot overflow the call stack).
//
// Returns { seed, size, walls } where walls[y * size + x] is the cell bitmask.
// `seed === 0` means "pick one at generation time"; the chosen value is
// returned so the caller can persist it.
// Rooms are openings, not new cells: a rectangle of the grid has its inner walls
// removed, so the raycaster draws it as one wide cell with real walls around it.
// The perimeter is left as the maze carved it — every remaining opening in it is
// a doorway of exactly one cell.
function carveRooms(walls, size, { random, count }) {
  const rooms = [];
  if (count <= 0) return rooms;

  // Bigger rooms read as halls at 64x64: 3x3 to 4x3 cells, never touching the
  // border ring (which has to stay solid).
  for (let attempt = 0; attempt < count * 30 && rooms.length < count; attempt++) {
    const width = random() < 0.5 ? 3 : 4;
    const height = 3;
    const x = 1 + Math.floor(random() * (size - 2 - width));
    const y = 1 + Math.floor(random() * (size - 2 - height));
    if (x + width > size - 1 || y + height > size - 1) continue;

    // Rooms keep a one-cell gap to each other, so their walls never merge into
    // one big hall with a shared doorway.
    const apart = rooms.every(
      (room) =>
        x + width + 1 <= room.x ||
        room.x + room.width + 1 <= x ||
        y + height + 1 <= room.y ||
        room.y + room.height + 1 <= y,
    );
    if (!apart) continue;

    for (let cy = y; cy < y + height; cy++) {
      for (let cx = x; cx < x + width; cx++) {
        // Clear the boundary to the right and below inside the room, both sides
        // so the wall bits stay symmetric.
        if (cx < x + width - 1) {
          walls[cy * size + cx] &= ~E;
          walls[cy * size + cx + 1] &= ~W;
        }
        if (cy < y + height - 1) {
          walls[cy * size + cx] &= ~S;
          walls[(cy + 1) * size + cx] &= ~N;
        }
      }
    }
    rooms.push({ x, y, width, height });
  }

  return rooms;
}

export function generateMaze({ size = 11, seed = 0, rooms = 0 } = {}) {
  const dim = normalizeSize(size);
  const actual = (Number.isFinite(seed) ? Math.floor(seed) : 0) >>> 0;
  const usedSeed = actual === 0 ? randomSeed() : actual;
  const random = mulberry32(usedSeed);

  // Border ring stays solid: every cell starts with all four walls.
  const walls = new Uint8Array(dim * dim).fill(N | E | S | W);
  const visited = new Uint8Array(dim * dim);
  const stack = [1 * dim + 1];
  visited[1 * dim + 1] = 1;

  while (stack.length > 0) {
    const cell = stack[stack.length - 1];
    const x = cell % dim;
    const y = (cell - x) / dim;

    const options = [];
    for (let dir = 0; dir < 4; dir++) {
      const nx = x + DX[dir];
      const ny = y + DY[dir];
      // 1..dim-2 keeps the outer ring intact.
      if (nx < 1 || ny < 1 || nx > dim - 2 || ny > dim - 2) continue;
      if (visited[ny * dim + nx]) continue;
      options.push(dir);
    }

    if (options.length === 0) {
      stack.pop();
      continue;
    }

    const dir = options[Math.floor(random() * options.length)];
    const next = (y + DY[dir]) * dim + (x + DX[dir]);
    walls[cell] &= ~WALL[dir];
    walls[next] &= ~OPPOSITE[dir];
    visited[next] = 1;
    stack.push(next);
  }

  const carved = carveRooms(walls, dim, { random, count: Math.max(0, Math.floor(rooms)) });

  return { seed: usedSeed, size: dim, walls, rooms: carved };
}

// World grid coordinate to cell index; out of bounds is a solid wall.
export function cellAt(maze, x, y) {
  if (x < 0 || y < 0 || x >= maze.size || y >= maze.size) return -1;
  return y * maze.size + x;
}

export function isWalkable(maze, x, y) {
  return x >= 1 && y >= 1 && x <= maze.size - 2 && y <= maze.size - 2;
}

export function isOpen(maze, x, y, dir) {
  const cell = cellAt(maze, x, y);
  if (cell < 0) return false;
  return (maze.walls[cell] & WALL[dir]) === 0;
}

// Directions are ordered N, E, S, W (the bit order above).
export { DX as DIR_X, DY as DIR_Y, WALL as DIR_BIT, OPPOSITE as DIR_OPPOSITE };

// A planned walk through the maze: breadth-first from `from` to the farthest
// cell, returning the cell indices to walk through (the start cell excluded).
// A breadth-first path never revisits a cell, so the walk cannot go in circles,
// and it always ends somewhere far from where it started.
export function planRoute({ maze, from }) {
  const size = maze.size;
  const startCell = from.y * size + from.x;
  const distance = new Int32Array(size * size).fill(-1);
  const parent = new Int32Array(size * size).fill(-1);
  const queue = [startCell];
  distance[startCell] = 0;

  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head];
    const x = cell % size;
    const y = (cell - x) / size;
    for (let dir = 0; dir < 4; dir++) {
      if ((maze.walls[cell] & WALL[dir]) !== 0) continue;
      const nx = x + DX[dir];
      const ny = y + DY[dir];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const next = ny * size + nx;
      if (distance[next] >= 0) continue;
      distance[next] = distance[cell] + 1;
      parent[next] = cell;
      queue.push(next);
    }
  }

  // The farthest cell is the chapter's exit. Ties keep the first one found, so
  // the route is deterministic for a given maze.
  let exit = startCell;
  let best = 0;
  for (let cell = 0; cell < distance.length; cell++) {
    if (distance[cell] > best) {
      best = distance[cell];
      exit = cell;
    }
  }

  const route = [];
  for (let cell = exit; cell !== startCell && cell >= 0; cell = parent[cell]) {
    route.push(cell);
  }
  route.reverse();
  return { route, exit };
}
