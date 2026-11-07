import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateMaze } from '../../pages/maze/maze.js';

// Wall bits in N, E, S, W order; direction indexes follow the same order.
const BITS = [1, 2, 4, 8];
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

function cell(maze, x, y) {
  return maze.walls[y * maze.size + x];
}

function open(maze, x, y, dir) {
  return (cell(maze, x, y) & BITS[dir]) === 0;
}

// Flood fill over open sides, starting at the first walkable cell.
function reachable(maze) {
  const seen = new Set(['1,1']);
  const stack = [[1, 1]];
  while (stack.length > 0) {
    const [x, y] = stack.pop();
    for (let dir = 0; dir < 4; dir++) {
      if (!open(maze, x, y, dir)) continue;
      const key = `${x + DX[dir]},${y + DY[dir]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      stack.push([x + DX[dir], y + DY[dir]]);
    }
  }
  return seen;
}

test('every cell of the grid is reachable from the start cell', () => {
  const maze = generateMaze({ size: 11, seed: 12345 });
  const seen = reachable(maze);
  for (let y = 1; y <= maze.size - 2; y++) {
    for (let x = 1; x <= maze.size - 2; x++) {
      assert.ok(seen.has(`${x},${y}`), `cell ${x},${y} is reachable`);
    }
  }
});

test('every cell has one to four open sides, open in both neighbours', () => {
  const maze = generateMaze({ size: 11, seed: 777 });
  for (let y = 1; y <= maze.size - 2; y++) {
    for (let x = 1; x <= maze.size - 2; x++) {
      const dirs = [0, 1, 2, 3].filter((dir) => open(maze, x, y, dir));
      assert.ok(dirs.length >= 1 && dirs.length <= 4, `cell ${x},${y}`);
      for (const dir of dirs) {
        const back = (dir + 2) % 4;
        assert.ok(
          open(maze, x + DX[dir], y + DY[dir], back),
          `exit ${x},${y} dir ${dir} is open in the neighbour`,
        );
      }
    }
  }
  // The border ring stays wall-only, so the maze cannot leak off the grid.
  const last = maze.size - 2;
  for (let n = 1; n <= last; n++) {
    assert.ok(!open(maze, n, 1, 0), `top border at ${n} is closed`);
    assert.ok(!open(maze, n, last, 2), `bottom border at ${n} is closed`);
    assert.ok(!open(maze, 1, n, 3), `left border at ${n} is closed`);
    assert.ok(!open(maze, last, n, 1), `right border at ${n} is closed`);
  }
});

test('the same seed gives an identical grid, another seed differs', () => {
  const a = generateMaze({ size: 11, seed: 42 });
  const b = generateMaze({ size: 11, seed: 42 });
  const c = generateMaze({ size: 11, seed: 43 });
  assert.deepEqual(Array.from(a.walls), Array.from(b.walls));
  const differs = a.walls.some((value, index) => value !== c.walls[index]);
  assert.ok(differs, 'a different seed changes at least one cell');
});

test('the flood fill covers the full grid', () => {
  const maze = generateMaze({ size: 11, seed: 2024 });
  assert.equal(reachable(maze).size, (maze.size - 2) * (maze.size - 2));
});

