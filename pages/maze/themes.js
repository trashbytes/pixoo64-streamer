// Biome table for the maze page: which textures a generated maze is built
// from and how its light and fog read. Plain data plus one picker, no
// rendering; the keys are asset paths exactly as the page loader produces them
// (`'walls/brick_dark.png'`), and render.js resolves them via the texture map.

// Shading numbers per theme:
//   ambient  brightness of the floor and ceiling right at the horizon (0..1)
//   floorLight extra brightness of the floor at the horizon, so near stone stands
//            out against a dim distance instead of blending into it
//   falloff  distance falloff: light = 1 / (1 + distance * falloff)
//   fog      hex colour the far distance blends toward
//
// Sprite keys (asset paths under the page's assets directory):
//   props     2..4 keys placed at the dead ends
//   startProp the one prop the start cell gets
//   monsters  1..2 keys; one is spawned per monster
//
// The colours are all mid-tone: the assets are dark tile art (cobble averages
// 54/255, grass 32/255), so nothing is scaled down at full light.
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
    name: 'cellar',
    wall: 'walls/brick_brown.png',
    floor: 'floors/dirt.png',
    ceiling: 'walls/brick_brown.png',
    ambient: 0.3,
    floorLight: 0.06,
    falloff: 0.18,
    gain: 2.1,
    fog: '#150f09',
    props: ['props/column.png', 'props/door.png', 'props/statue.png'],
    startProp: 'props/column.png',
    monsters: ['sprites/goblin.png', 'sprites/rat.png'],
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
    name: 'desert',
    wall: 'walls/sandstone.png',
    floor: 'floors/sand.png',
    ceiling: 'walls/sandstone.png',
    ambient: 0.5,
    floorLight: 0.08,
    falloff: 0.12,
    gain: 1.35,
    fog: '#3a3220',
    props: ['props/column.png', 'props/statue.png', 'props/door.png'],
    startProp: 'props/column.png',
    monsters: ['sprites/gnoll.png', 'sprites/rat.png'],
  },
  {
    name: 'ice',
    wall: 'walls/marble.png',
    floor: 'floors/ice.png',
    ceiling: 'floors/ice.png',
    ambient: 0.5,
    floorLight: 0.06,
    falloff: 0.12,
    gain: 1.15,
    fog: '#16202a',
    props: ['props/column.png', 'props/fountain.png', 'props/statue.png'],
    startProp: 'props/fountain.png',
    monsters: ['sprites/jelly.png', 'sprites/bat.png'],
  },
  {
    name: 'cave',
    wall: 'walls/lair.png',
    floor: 'floors/bog.png',
    ceiling: 'walls/lair.png',
    ambient: 0.3,
    floorLight: 0.06,
    falloff: 0.2,
    gain: 2.4,
    fog: '#0a0f09',
    props: ['props/column.png', 'props/statue.png', 'props/tree.png'],
    startProp: 'props/column.png',
    monsters: ['sprites/goblin.png', 'sprites/gnoll.png'],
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

export function pickTheme(name, random) {
  if (typeof name === 'string' && name !== 'auto') {
    const found = THEMES.find((theme) => theme.name === name);
    if (found) return found;
  }
  // Same seeded random as the maze, so the same seed always yields the same
  // biome. Called straight after the generator, whose random it never shares.
  const roll = typeof random === 'function' ? random() : 0;
  const index = Math.min(THEMES.length - 1, Math.floor(roll * THEMES.length));
  return THEMES[Math.max(0, index)];
}
