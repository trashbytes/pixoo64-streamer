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
    props: ['props/statue.png', 'props/column.png', 'props/door.png'],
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
    props: ['props/statue.png', 'props/column.png', 'props/door_open.png'],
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

// Two or three biomes per maze, split by corridor distance: the walker crosses
// an invisible border and the next corridor is somewhere else entirely.
//
// Returns { zones, themes } where zones[cell] indexes themes. A forced theme
// name gives every cell that one biome.
export function assignZones({ maze, themeName = 'auto', random, maxZones = 3 }) {
  // A room is one place: every cell of it takes the biome that most of its cells
  // already fell into, so a biome border never runs through a room (the walker
  // always crosses it in a one-cell corridor).
  const settleRooms = (zones) => {
    for (const room of maze.rooms ?? []) {
      const tally = new Map();
      for (let y = room.y; y < room.y + room.height; y++) {
        for (let x = room.x; x < room.x + room.width; x++) {
          const zone = zones[y * maze.size + x];
          tally.set(zone, (tally.get(zone) ?? 0) + 1);
        }
      }
      let bestZone = 0;
      let bestCount = -1;
      for (const [zone, count] of tally) {
        if (count > bestCount) {
          bestCount = count;
          bestZone = zone;
        }
      }
      for (let y = room.y; y < room.y + room.height; y++) {
        for (let x = room.x; x < room.x + room.width; x++) {
          zones[y * maze.size + x] = bestZone;
        }
      }
    }
    return zones;
  };
  const size = maze.size;
  const forced =
    typeof themeName === 'string' && themeName !== 'auto'
      ? THEMES.find((theme) => theme.name === themeName)
      : null;
  if (forced) {
    return { zones: new Uint8Array(size * size), themes: [forced] };
  }

  const walkable = [];
  for (let y = 1; y <= size - 2; y++) {
    for (let x = 1; x <= size - 2; x++) walkable.push(y * size + x);
  }
  if (walkable.length === 0) {
    return { zones: new Uint8Array(size * size), themes: [THEMES[0]] };
  }

  const count = Math.min(maxZones, 2 + pickIndex(2, random), THEMES.length);
  const seeds = [walkable[pickIndex(walkable.length, random)]];
  const zones = new Uint8Array(size * size);

  // The next seed is the cell farthest (in steps) from every seed so far, so
  // the biomes end up in different corners instead of next door.
  for (let i = 1; i < count; i++) {
    const distance = stepDistances(maze, seeds);
    let best = -1;
    let bestDistance = -1;
    for (const cell of walkable) {
      if (!Number.isFinite(distance[cell])) continue;
      if (distance[cell] > bestDistance) {
        bestDistance = distance[cell];
        best = cell;
      }
    }
    if (best < 0) break;
    seeds.push(best);
  }

  // Every cell belongs to the nearest seed; the lowest index wins ties.
  const distances = seeds.map((seed) => stepDistances(maze, [seed]));
  const tally = new Array(seeds.length).fill(0);
  for (const cell of walkable) {
    let bestSeed = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < seeds.length; i++) {
      if (distances[i][cell] < bestDistance) {
        bestDistance = distances[i][cell];
        bestSeed = i;
      }
    }
    zones[cell] = bestSeed;
    tally[bestSeed]++;
  }

  // A zone that ended up tiny only flashes past as a colour glitch, so it is
  // folded into its neighbours.
  const minimum = Math.max(6, Math.floor(walkable.length * 0.12));
  const kept = [];
  for (let i = 0; i < seeds.length; i++) {
    if (tally[i] >= minimum) kept.push(i);
  }
  if (kept.length === 0) kept.push(0);

  // Every kept zone gets its own biome, so two zones are never the same place.
  const order = THEMES.map((_, index) => index);
  for (let i = order.length - 1; i > 0; i--) {
    const j = pickIndex(i + 1, random);
    const swap = order[i];
    order[i] = order[j];
    order[j] = swap;
  }
  const zonesThemes = [];
  const remap = new Map();
  kept.forEach((seedIndex, slot) => {
    remap.set(seedIndex, slot);
    zonesThemes.push(THEMES[order[slot % order.length]]);
  });

  for (const cell of walkable) {
    const seedIndex = zones[cell];
    if (remap.has(seedIndex)) {
      zones[cell] = remap.get(seedIndex);
      continue;
    }
    // Folded zone: take the biome of the nearest kept zone.
    let bestSlot = 0;
    let bestDistance = Infinity;
    for (const [candidate, slot] of remap) {
      const distance = distances[candidate][cell];
      if (distance < bestDistance) {
        bestDistance = distance;
        bestSlot = slot;
      }
    }
    zones[cell] = bestSlot;
  }

  return { zones: settleRooms(zones), themes: zonesThemes };
}
