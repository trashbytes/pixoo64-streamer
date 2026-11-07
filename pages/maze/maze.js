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
export function generateMaze({ size = 11, seed = 0 } = {}) {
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

  return { seed: usedSeed, size: dim, walls };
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
