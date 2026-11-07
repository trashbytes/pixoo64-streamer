// Biome table for the maze page: which textures a generated maze is built
// from, how its light and fog read, and what dresses it. Plain data plus the
// pickers, no rendering; the keys are asset paths exactly as the page loader
// produces them (`'walls/brick_dark.png'`), and render.js resolves them via the
// texture map.
//
// Shading numbers per theme:
//   ambient  brightness of the floor and ceiling right at the horizon (0..1)
//   floorLight extra brightness of the floor at the horizon, so near stone stands
//            out against a dim distance instead of blending into it
//   falloff  distance falloff: light = 1 / (1 + distance * falloff) * gain
//   gain     lifts the dark tile art; without it the panel shows a murk
//   fog      hex colour the far distance blends toward
//
// Sprite keys (asset paths under the page's assets directory):
//   props     2..4 keys placed at the dead ends
//   startProp the one prop the start cell gets
//   monsters  1..2 keys; one is spawned per monster
//
// Four biomes only: they have to be distinguishable at 64x64, and one maze may
// hold two or three of them side by side (see assignZones).
export const THEMES = [
  {
    name: 'crypt',
    wall: 'walls/brick_dark.png',
    floor: 'floors/cobble.png',
    ceiling: 'floors/cobble.png',
    ambient: 0.26,
    floorLight: 0.06,
    falloff: 0.22,
    gain: 2.6,
    fog: '#0c0e12',
    props: ['props/statue.png', 'props/column.png'],
    startProp: 'props/statue.png',
    monsters: ['sprites/goblin.png', 'sprites/gnoll.png'],
  },
  {
    name: 'crystal',
    wall: 'walls/crystal.png',
    floor: 'floors/crystal.png',
    ceiling: 'walls/crystal.png',
    ambient: 0.32,
    floorLight: 0.08,
    falloff: 0.16,
    gain: 1.7,
    fog: '#061618',
    props: ['props/column.png', 'props/statue.png', 'props/fountain.png'],
    startProp: 'props/fountain.png',
    monsters: ['sprites/jelly.png', 'sprites/bat.png'],
  },
  {
    name: 'volcanic',
    wall: 'walls/volcanic.png',
    floor: 'floors/dirt.png',
    ceiling: 'walls/volcanic.png',
    ambient: 0.32,
    floorLight: 0.04,
    falloff: 0.2,
    gain: 2.3,
    fog: '#1a0805',
    props: ['props/statue.png', 'props/column.png'],
    startProp: 'props/statue.png',
    monsters: ['sprites/jelly.png', 'sprites/orc.png'],
  },
  {
    name: 'outdoor',
    wall: 'walls/hedge.png',
    floor: 'floors/grass.png',
    ceiling: null,
    // Zenith to horizon: `ceiling` is ignored while `sky` is set.
    sky: ['#24426e', '#9db6c9'],
    // The sky is open light, so a hedge maze stays readable to the far wall.
    ambient: 0.42,
    floorLight: 0.08,
    falloff: 0.1,
    gain: 1.5,
    fog: '#2a3438',
    props: ['props/tree.png', 'props/column.png'],
    startProp: 'props/tree.png',
    monsters: ['sprites/gnoll.png', 'sprites/bat.png'],
  },
];

const DIR_X = [0, 1, 0, -1];
const DIR_Y = [-1, 0, 1, 0];
const WALL_BIT = [1, 2, 4, 8];

function pickIndex(count, random) {
  const roll = typeof random === 'function' ? random() : 0;
  return Math.min(count - 1, Math.max(0, Math.floor(roll * count)));
}

// A theme for the next maze: a name forces that biome on the whole maze, `auto`
// gives every zone its own. The roll comes from the caller's seeded random, so
// a seed always produces the same biomes.
export function pickTheme(name, random) {
  if (typeof name === 'string' && name !== 'auto') {
    const found = THEMES.find((theme) => theme.name === name);
    if (found) return found;
  }
  return THEMES[pickIndex(THEMES.length, random)];
}

// Breadth-first step distances over the open sides, starting from `roots`.
// Unreachable cells keep Infinity.
function stepDistances(maze, roots) {
  const size = maze.size;
  // Int32Array cannot hold Infinity (it stores 0), which silently made every
  // cell look reachable at distance 0 and collapsed all zones into one.
  const distance = new Float64Array(size * size).fill(Infinity);
  const queue = [];
  for (const root of roots) {
    distance[root] = 0;
    queue.push(root);
  }
  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head];
    const x = cell % size;
    const y = (cell - x) / size;
    for (let dir = 0; dir < 4; dir++) {
      if ((maze.walls[cell] & WALL_BIT[dir]) !== 0) continue;
      const nx = x + DIR_X[dir];
      const ny = y + DIR_Y[dir];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const next = ny * size + nx;
      if (distance[next] <= distance[cell] + 1) continue;
      distance[next] = distance[cell] + 1;
      queue.push(next);
    }
  }
  return distance;
}

// One biome per maze chapter, with a lead corridor: the first cells of the route
// belong to the *previous* biome, so a new biome only starts after a long
// corridor. The chapter order is the order of THEMES — the walk moves on to the
// next biome every time it reaches the end of its route.
//
// Returns { zones, themes }: zones[cell] indexes themes; every walkable cell of
// the chapter uses the chapter biome, the `lead` cells keep the previous one.
export function buildZones({ maze, chapter, leadCells = [], previous = null, themeName = 'auto' }) {
  const size = maze.size;
  const forced =
    typeof themeName === 'string' && themeName !== 'auto'
      ? THEMES.find((theme) => theme.name === themeName)
      : null;

  const current = forced ?? THEMES[((chapter % THEMES.length) + THEMES.length) % THEMES.length];
  const zones = new Uint8Array(size * size);
  if (forced || !previous || leadCells.length === 0) {
    return { zones, themes: [current] };
  }

  // Slot 0 is the previous biome (only on the corridor cells), slot 1 the new one.
  for (const cell of leadCells) zones[cell] = 0;
  for (let y = 1; y <= size - 2; y++) {
    for (let x = 1; x <= size - 2; x++) {
      const cell = y * size + x;
      if (leadCells.includes(cell)) continue;
      zones[cell] = 1;
    }
  }
  return { zones, themes: [previous, current] };
}
