// Per-pixel software renderer for the maze page: a texture-mapped raycaster
// with floor casting. Pure function of its arguments — no page state, no
// imports — so it can be timed and probed outside the app.
//
// `pixels` is the caller's RGBA buffer and is written in place; nothing is
// allocated inside the loops.
//
// Camera convention (shared with page.js): `heading` in radians, world y grows
// downwards, the projection-plane distance is `proj`, `focal` scales cells to
// screen columns and `wallHeight` is one wall's height in cell units. Floor and
// ceiling rows derive their distance from `proj` alone, which makes the horizon
// the eye height and puts the walls on the same floor plane.

// Wall bits N = 1, E = 2, S = 4, W = 8 (maze.js). The renderer reads the wall
// array directly instead of importing isOpen(), so the bit order lives here too.
const WALL_N = 1;
const WALL_E = 2;
const WALL_S = 4;
const WALL_W = 8;
// N/S faces are darker than E/W faces, so corners read as corners.
const NS_LIGHT = 0.8;
const HALF = 0.5;
// Distance over which the fog fully takes over.
const FOG_RANGE = 14;
// Ceiling for the light factor: a theme may brighten its dark tiles beyond 1.
const MAX_LIGHT = 3.2;
// The floor and the near stone already sit at the light clamp, so a torch that
// only adds brightness changes nothing on screen. The light value a torch
// produces is instead spent on warmth: a lit pixel is pushed toward amber, at a
// level below the clamp so bright faces keep room for a hue shift, and at least
// as bright as the unlit stone so a pool never reads as a shadow. Amber renders
// distinctly warm through the panel's own greenish white balance
// ([100, 100, 40]). The wall torches warm their own pool less than the torch in
// the walker's hand, so the hand still lights the corridor it faces.
const AMBER_RED = 1.25;
const AMBER_GREEN = 0.7;
const AMBER_BLUE = 0.12;
const WARM_LEVEL = 0.85;
// The hand light is a pool at the walker's feet: short, so the far end of the
// corridor stays cold and dark, and wide enough that the near floor is warm.
const HAND_LIGHT_RADIUS = 3.2;
const HAND_LIGHT_STRENGTH = 1;
// A wall torch lights its own face and the floor beneath it at full warmth.
const WALL_MIX = 0.3;
// A weak torch value is squared away, so the edge of a pool fades out instead
// of leaving a ring where the radius test cuts off.
const WARM_CURVE = 2;
// Dust is drawn only this far from the camera, and it is a dim warm amber: a
// bright mote on a dark wall reads as noise, not as air.
const DUST_RANGE = 2.5;
const DUST_TINT = [70, 54, 30];
// A neighbouring biome is veiled: you see it through the portal, darkened toward
// its fog colour, instead of its stone being mixed into your own corridor.
const PORTAL_VEIL = 0.5;
// A billboard closer than this to the camera plane is not drawn: its projection
// is degenerate and it would fill the whole screen with a handful of texels.
const MIN_SPRITE_DISTANCE = 0.05;
// A sprite's own plane sits this far back from its centre, so that a sprite
// touching a cell boundary stays in front of the wall face on it.
const QUARTER = 0.25;

function parseHex(hex) {
  const value = typeof hex === 'string' && hex[0] === '#' ? Number.parseInt(hex.slice(1), 16) : 0;
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

// Highlight roll-off: `texel * light` easily reaches twice the range near the
// camera, and a hard clamp turned a lit ceiling into a flat yellow-white band.
// Everything up to `KNEE` stays untouched; above it the curve approaches 255
// without reaching it, so a highlight keeps its shape.
const KNEE = 200;
const HEADROOM = 55;
function tone(value) {
  if (value <= KNEE) return value;
  return KNEE + (HEADROOM * (value - KNEE)) / (HEADROOM + (value - KNEE));
}

function clamp(value, low, high) {
  return value < low ? low : value > high ? high : value;
}

// Texture lookup for a world coordinate: the texture repeats once per cell, so
// the fractional part of u and v selects the texel. Without the wrap every
// floor pixel sampled the texture's last column and the floor turned flat.
function texelIndex(texture, u, v) {
  const fracU = u - Math.floor(u);
  const fracV = v - Math.floor(v);
  const x = Math.min(texture.width - 1, Math.floor(fracU * texture.width));
  const y = Math.min(texture.height - 1, Math.floor(fracV * texture.height));
  return (y * texture.width + x) * 4;
}

// One pixel: texel * light, blended toward the fog colour by `fogMix` (0..1).
// Float maths on 64x64 is cheap and keeps the shading continuous instead of
// stepping through integer buckets.
function writePixel(
  pixels,
  index,
  data,
  texel,
  light,
  fog,
  fogMix,
  flash = 0,
  underlay = null,
  underlayTexel = 0,
  warm = 0,
) {
  const keep = 1 - fogMix;
  // A hit flashes the sprite toward white before it is lit and fogged.
  const lift = flash > 0 ? (255 - data[texel]) * flash : 0;
  const liftG = flash > 0 ? (255 - data[texel + 1]) * flash : 0;
  const liftB = flash > 0 ? (255 - data[texel + 2]) * flash : 0;
  let red = (data[texel] + lift) * light * keep + fog[0] * fogMix;
  let green = (data[texel + 1] + liftG) * light * keep + fog[1] * fogMix;
  let blue = (data[texel + 2] + liftB) * light * keep + fog[2] * fogMix;
  // Torch light is warmth: the pixel is pushed toward amber at a level just
  // under its own brightness, scaled by the torch value the caller's radius
  // test produced. It runs before the fog, so a lit pool turns warm while the
  // far end of the corridor keeps its cold distance colour.
  if (warm > 0) {
    const peak = Math.max(red, green, blue);
    const amount = warm >= 1 ? 1 : warm ** WARM_CURVE;
    const luminance = red * 0.299 + green * 0.587 + blue * 0.114;
    const level = luminance * WARM_LEVEL;
    const warmRed = red + (level * AMBER_RED - red) * amount;
    const warmGreen = green + (level * AMBER_GREEN - green) * amount;
    const warmBlue = blue + (level * AMBER_BLUE - blue) * amount;
    // A pool must never read as a shadow: if the amber came out darker than the
    // stone (a dark, saturated floor loses its blue), it is scaled back up.
    const kept = warmRed * 0.299 + warmGreen * 0.587 + warmBlue * 0.114;
    const boost = kept < luminance ? luminance / (kept + 1) : 1;
    red = warmRed * boost;
    green = warmGreen * boost;
    blue = warmBlue * boost;
    // Warmth shifts the hue, it must never add brightness: a bright stone lit by
    // a torch clipped to a yellow-white streak at the screen edge. Scaling the
    // tinted pixel back to its own peak keeps a highlight a highlight.
    const tintedPeak = Math.max(red, green, blue);
    if (tintedPeak > peak && tintedPeak > 0) {
      const scale = peak / tintedPeak;
      red *= scale;
      green *= scale;
      blue *= scale;
    }
  }
  // A wall decoration is alpha-composited over the biome's stone: a torch or a
  // banner covers only its own pixels, and the stone shows through around it.
  // Without this the transparent texels were written as black and every
  // decoration left a black rectangle on the wall. The stone underneath is the
  // unlit write: the decoration's own opaque pixels took the warmth above, but
  // the stone around it must not be lit twice.
  if (underlay) {
    const alpha = data[texel + 3] / 255;
    if (alpha < 1) {
      const stone = underlay[underlayTexel];
      const stoneG = underlay[underlayTexel + 1];
      const stoneB = underlay[underlayTexel + 2];
      red = red * alpha + (stone * light * keep + fog[0] * fogMix) * (1 - alpha);
      green = green * alpha + (stoneG * light * keep + fog[1] * fogMix) * (1 - alpha);
      blue = blue * alpha + (stoneB * light * keep + fog[2] * fogMix) * (1 - alpha);
    }
  }
  pixels[index] = tone(red);
  pixels[index + 1] = tone(green);
  pixels[index + 2] = tone(blue);
  pixels[index + 3] = 255;
}

// One entry per biome: the textures and the lighting numbers resolved once per
// frame, so the inner loops only index a small array instead of a theme object.
function themeInfo(themes, textures) {
  return themes.map((theme) => {
    const wall = textures[theme.wall] ?? null;
    return {
      wall: wall ? stoneTile(wall) : null,
      floor: textures[theme.floor] ?? null,
      ceiling: theme.sky ? null : textures[theme.ceiling] ?? null,
      skyZenith: theme.sky ? parseHex(theme.sky[0]) : null,
      skyLow: theme.sky ? parseHex(theme.sky[1]) : null,
      fog: parseHex(theme.fog),
      falloff: theme.falloff,
      ambient: theme.ambient,
      floorLight: theme.floorLight ?? 0,
      // The tiles are dark art (a cobble floor averages 54/255), so a theme lifts
      // its light with a gain; without it the panel shows an unreadable murk.
      gain: theme.gain ?? 1,
    };
  });
}

// One square stone tile per biome, built from the wall art the first time the
// renderer sees it, so the per-frame cost stays a single map lookup.
const stoneTiles = new WeakMap();
const WALL_TILE = 32;
const BLOCKS = 5;
const JOINT = 0.2;
// The stone faces read against the mortar, which is the art at `JOINT`. This is
// the lift that separates the two; it tracks the peak brightness the renderer
// reaches (a lit crypt floor is around 120-250).
const FACE_LIFT = 1.6;

// The wall art is pre-squashed: a 32x13 tile is the square 32x32 picture
// stretched to the wall's aspect (one cell wide, `WALL_HEIGHT` tall), which is
// why a repeat of it reads as wide flat bars. Doubling `wallHeight` is not an
// option (the wall would fill the screen at every junction), so the tile is
// rebuilt as square stones here and the renderer repeats it once per cell: the
// stones stay square whatever the wall height. The art is not cropped and not
// stretched: it is the material of the stones, and the tile is derived in the
// renderer so the PNG stays exactly the source.
function stoneTile(texture) {
  const cached = stoneTiles.get(texture);
  if (cached) return cached;
  if (texture.height === texture.width) {
    stoneTiles.set(texture, texture);
    return texture;
  }
  const width = texture.width;
  // The tile is the squashed picture squared: `height / width` of the row
  // resolution. The whole art lands in the tile with its aspect kept, every
  // source texel in its own cell.
  const rows = texture.height;
  const data = new Uint8ClampedArray(width * width * 4);
  // The art is a fine, noisy pebble texture with no joints of its own: at one
  // texel per texel it reads as gravel. The tile is therefore cut into a square
  // grid of stones, each course taking the mean of its own rows of the art as
  // its colour, with the art's variation kept inside the stone as grain. A face
  // only a few texels tall then shows stones instead of a wash.
  const squareRows = Math.round((WALL_TILE * rows) / width);
  const squared = new Uint8ClampedArray(width * width * 4);
  for (let y = 0; y < width; y++) {
    const ty = clamp(Math.floor((y * squareRows) / width), 0, rows - 1);
    squared.set(texture.data.subarray(ty * width * 4, (ty + 1) * width * 4), y * width * 4);
  }
  const source = (x, y) => {
    const at =
      (Math.min(width - 1, y) * width + Math.min(width - 1, ((x % width) + width) % width)) * 4;
    return at;
  };
  const block = Math.max(3, Math.round(width / BLOCKS));
  // A square grid of `BLOCKS` by `BLOCKS` stones, in art rows.
  const rowCourse = Math.max(2, Math.round(rows / BLOCKS));
  // The art is 13 squashed rows, so simple stretching alternates a light and a
  // dark row inside one course. Each course therefore takes the mean of its own
  // rows as its colour, which keeps every stone an even block instead of a
  // stripe.
  const courseColour = (courseTop) => {
    const sum = [0, 0, 0];
    let count = 0;
    for (let by = courseTop; by < Math.min(rows, courseTop + rowCourse - 1); by++) {
      for (let bx = 0; bx < width; bx++) {
        const from = source(bx, by);
        sum[0] += squared[from];
        sum[1] += squared[from + 1];
        sum[2] += squared[from + 2];
        count++;
      }
    }
    return count === 0 ? [0, 0, 0] : [sum[0] / count, sum[1] / count, sum[2] / count];
  };
  const courses = [];
  for (let row = 0; row < rows; row += rowCourse) {
    const colour = courseColour(row);
    courses.push({
      colour,
      level: colour[0] * 0.299 + colour[1] * 0.587 + colour[2] * 0.114,
      mortar: [colour[0] * JOINT, colour[1] * JOINT, colour[2] * JOINT],
    });
  }
  for (let row = 0; row < rows; row++) {
    const top = Math.floor((row * width) / rows);
    const bottom = Math.max(top + 1, Math.floor(((row + 1) * width) / rows));
    const rowStart = Math.floor(row / rowCourse) * rowCourse;
    const inCourse = row - rowStart;
    const course = courses[Math.floor(row / rowCourse)];
    const stagger = Math.floor(row / rowCourse) % 2 === 0 ? 0 : Math.round(block / 2);
    // One texel of mortar between two stones, at the course's own dark end: the
    // joint is what makes a stone read as a block at 15 rows per face.
    const jointY = inCourse === rowCourse - 1;
    // The stone's light falls off a little toward its foot, so a face reads as
    // a slab rather than a flat patch of colour.
    const shade = (inCourse === 0 ? 1.08 : inCourse === rowCourse - 2 ? 0.92 : 1) * FACE_LIFT;
    for (let x = 0; x < width; x++) {
      const jointX = (x + stagger) % block === block - 1;
      for (let y = top; y < bottom; y++) {
        const at = (y * width + x) * 4;
        if (jointX || jointY) {
          data[at] = course.mortar[0];
          data[at + 1] = course.mortar[1];
          data[at + 2] = course.mortar[2];
          continue;
        }
        // Stone face: the course's colour, with the art's own variation inside
        // the stone kept to a narrow band (±10%), so it reads as stone and not
        // as speckle.
        const from = source(x, row);
        const level = squared[from] * 0.299 + squared[from + 1] * 0.587 + squared[from + 2] * 0.114;
        const grain = clamp(0.9 + (level - course.level) / 255, 0.9, 1.1);
        data[at] = Math.min(255, course.colour[0] * grain * shade);
        data[at + 1] = Math.min(255, course.colour[1] * grain * shade);
        data[at + 2] = Math.min(255, course.colour[2] * grain * shade);
      }
    }
  }
  const tile = { width, height: width, data };
  stoneTiles.set(texture, tile);
  return tile;
}

// Exposed for the probe script and the tests: the square tile a wall texture is
// rendered from.
export function wallTile(texture) {
  return stoneTile(texture);
}

// A maze may hold several biomes side by side: `zones` maps every grid cell to
// an index into `themes`, so a corridor can lead from a crypt into a crystal
// cavern. Without `zones` the whole maze uses the first theme.
export function renderFrame({
  pixels,
  width,
  height,
  maze,
  camera,
  themes,
  theme,
  zones,
  textures,
  sprites,
  doors,
  lights,
  dust,
}) {
  const list = themes ?? (theme ? [theme] : []);
  if (list.length === 0) return;
  const info = themeInfo(list, textures);
  const size = maze.size;
  const zonesAt = (cellX, cellY) =>
    zones && cellX >= 0 && cellY >= 0 && cellX < size && cellY < size
      ? zones[cellY * size + cellX]
      : 0;
  const themeAt = (cellX, cellY) => info[Math.min(info.length - 1, zonesAt(cellX, cellY))];
  // Torch light: a warm pool around every flame, with an inverse-square
  // falloff squared a second time so the edge of the pool is visible instead of
  // an even wash. The radius is small, so the inner loops only test a handful of
  // lights.
  const lightList = Array.isArray(lights) ? lights : null;
  const LIGHT_RADIUS = 3.2;
  const glowAt = (worldX, worldY) => {
    if (!lightList) return 0;
    let glow = 0;
    for (const light of lightList) {
      const dx = worldX - light.x;
      const dy = worldY - light.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance > LIGHT_RADIUS) continue;
      const falloff = 1 - distance / LIGHT_RADIUS;
      glow += light.strength * falloff * falloff;
    }
    return glow;
  };
  // The walker's own torch: a warm pool under the camera, so the floor and the
  // near walls are warmed by the hand that carries it while the far end of the
  // corridor stays cold and dark.
  const handX = camera.x;
  const handY = camera.y;
  const handGlowAt = (worldX, worldY) => {
    const dx = worldX - handX;
    const dy = worldY - handY;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance > HAND_LIGHT_RADIUS) return 0;
    const falloff = 1 - distance / HAND_LIGHT_RADIUS;
    return HAND_LIGHT_STRENGTH * falloff * falloff;
  };

  // The zone the camera stands in: everything outside it is veiled, so a biome
  // change reads as a portal instead of a patchwork.
  const cameraZone = zones ? zonesAt(Math.floor(camera.x), Math.floor(camera.y)) : 0;
  const veilAt = (cellX, cellY) =>
    zones && zonesAt(cellX, cellY) !== cameraZone ? PORTAL_VEIL : 0;
  const horizonRow = clamp(Math.round(camera.horizon), 1, height - 1);
  const halfProj = camera.proj * HALF;
  const base = info[0];

  // Floor and ceiling repeat the tile twice per cell: at one repeat the bottom
  // row shows a single tile across the whole screen and the floor reads as a
  // flat colour.
  const FLOOR_TILES = 2;
  // Floor and ceiling by floor casting: a row's distance from the horizon fixes
  // the world point of its first pixel, and the point advances by a constant
  // step along the row. One texture repeat per world cell. An empty `ceiling`
  // means the theme has no ceiling texture: the caller's pixels stay there.
  // Per row and per biome the light and fog terms are constant, so they are
  // computed once per row instead of once per pixel.
  const rowLight = new Float64Array(info.length);
  const rowFog = new Float64Array(info.length);
  const skyRow = new Uint8ClampedArray(info.length * 3);
  for (let row = 0; row < height; row++) {
    const up = row < horizonRow;
    const p = up ? horizonRow - row : row - horizonRow + HALF;
    const distance = halfProj / p;
    const fogMix = distance / (FOG_RANGE + distance);
    const skyT = Math.min(1, Math.max(0, row / Math.max(1, horizonRow - 1)));
    for (let i = 0; i < info.length; i++) {
      const entry = info[i];
      const atHorizon = up ? entry.ambient : entry.ambient + entry.floorLight;
      rowLight[i] = clamp(
        (1 / (1 + distance * entry.falloff)) * entry.gain,
        atHorizon * entry.gain,
        MAX_LIGHT,
      );
      rowFog[i] = fogMix;
      if (entry.skyZenith) {
        skyRow[i * 3] = entry.skyZenith[0] + (entry.skyLow[0] - entry.skyZenith[0]) * skyT;
        skyRow[i * 3 + 1] = entry.skyZenith[1] + (entry.skyLow[1] - entry.skyZenith[1]) * skyT;
        skyRow[i * 3 + 2] = entry.skyZenith[2] + (entry.skyLow[2] - entry.skyZenith[2]) * skyT;
      }
    }

    const stepX = (distance * camera.planeX * 2) / width;
    const stepY = (distance * camera.planeY * 2) / width;
    let worldX = camera.x + distance * (camera.dirX - camera.planeX);
    let worldY = camera.y + distance * (camera.dirY - camera.planeY);

    let index = row * width * 4;
    for (let column = 0; column < width; column++, index += 4) {
      const floorCellX = Math.floor(worldX);
      const floorCellY = Math.floor(worldY);
      const entry = themeAt(floorCellX, floorCellY);
      const ci = entry.skyZenith ? info.indexOf(entry) : 0;
      const veil = veilAt(floorCellX, floorCellY);
      const source = up ? entry.ceiling : entry.floor;
      if (!source) {
        // An open sky above this cell: the gradient replaces the ceiling tile.
        if (up && entry.skyZenith) {
          pixels[index] = skyRow[ci * 3];
          pixels[index + 1] = skyRow[ci * 3 + 1];
          pixels[index + 2] = skyRow[ci * 3 + 2];
          pixels[index + 3] = 255;
        } else if (up) {
          pixels[index] = 0;
          pixels[index + 1] = 0;
          pixels[index + 2] = 0;
          pixels[index + 3] = 255;
        }
        worldX += stepX;
        worldY += stepY;
        continue;
      }
      const glow =
        (lightList ? glowAt(worldX, worldY) * WALL_MIX : 0) + handGlowAt(worldX, worldY);
      writePixel(
        pixels,
        index,
        source.data,
        texelIndex(source, worldX * FLOOR_TILES, worldY * FLOOR_TILES),
        glow > 0 ? Math.min(MAX_LIGHT, rowLight[ci] + glow) : rowLight[ci],
        entry.fog,
        veil > 0 ? Math.min(1, rowFog[ci] + veil) : rowFog[ci],
        0,
        null,
        0,
        glow,
      );
      worldX += stepX;
      worldY += stepY;
    }
  }

  const walls = maze.walls;
  const limit = size * 2;
  // One distance per screen column, written below. A ray that leaves the grid
  // without a hit stores 0: nothing can stand behind the far border.
  const depth = new Float64Array(width).fill(-1);

  // One DDA per column over the zero-thickness cell boundaries: the ray stops
  // at the first boundary whose wall bit is closed, and crosses an open one.
  for (let column = 0; column < width; column++) {
    const cameraX = (2 * (column + HALF)) / width - 1;
    const rayX = camera.dirX + camera.planeX * cameraX;
    const rayY = camera.dirY + camera.planeY * cameraX;

    // The camera is always inside a walkable cell (camera sanity in page.js).
    let cellX = Math.floor(camera.x);
    let cellY = Math.floor(camera.y);
    const deltaX = rayX === 0 ? Infinity : Math.abs(1 / rayX);
    const deltaY = rayY === 0 ? Infinity : Math.abs(1 / rayY);
    const stepX = rayX < 0 ? -1 : 1;
    const stepY = rayY < 0 ? -1 : 1;
    let sideX = rayX < 0 ? (camera.x - cellX) * deltaX : (cellX + 1 - camera.x) * deltaX;
    let sideY = rayY < 0 ? (camera.y - cellY) * deltaY : (cellY + 1 - camera.y) * deltaY;

    let distance = 0;
    let along = 0;
    let vertical = false;
    let hit = false;
    let hitDir = WALL_N;
    for (let i = 0; i < limit; i++) {
      vertical = sideX < sideY;
      distance = vertical ? sideX : sideY;
      along = vertical ? camera.y + distance * rayY : camera.x + distance * rayX;
      const dir = vertical ? (stepX > 0 ? WALL_E : WALL_W) : stepY > 0 ? WALL_S : WALL_N;
      const cell = cellX < 0 || cellY < 0 || cellX >= size || cellY >= size
        ? -1
        : cellY * size + cellX;
      if (cell < 0 || (walls[cell] & dir) !== 0) {
        hit = true;
        hitDir = dir;
        break;
      }
      if (vertical) {
        sideX += deltaX;
        cellX += stepX;
      } else {
        sideY += deltaY;
        cellY += stepY;
      }
    }
    // A column without a hit keeps its floor and ceiling pixels and stays at
    // -1: nothing hides behind the open sky.
    if (!hit) continue;

    distance = Math.max(1e-4, distance);
    // The billboard pass compares depths along the view axis; the wall pass
    // measures along its ray, `distance` cells out along `dir + plane * cameraX`.
    const rayLength = Math.hypot(rayX, rayY);
    depth[column] = distance / rayLength;
    // Same vertical framing as the flat renderer: a wall is `wallHeight` cells
    // tall and centred on the horizon.
    const lineHeight = Math.max(1, Math.round((camera.proj * camera.wallHeight) / distance));
    const start = Math.max(0, Math.round(horizonRow - lineHeight / 2));
    const end = Math.min(height, start + lineHeight);
    if (end <= start) continue;

    // The wall belongs to the cell whose boundary it is, so a corridor can run
    // from one biome into the next. A door is a wall face, not an object: the
    // face textures as the door instead of the biome's stone.
    const entry = themeAt(cellX, cellY);
    // `hitDir` is a wall bit (1/2/4/8); the door map is keyed by compass index.
    const dirIndex =
      hitDir === WALL_N ? 0 : hitDir === WALL_E ? 1 : hitDir === WALL_S ? 2 : 3;
    const face = (cellY * size + cellX) * 4 + dirIndex;
    const doorTexture = doors?.get(face);
    // An upright object on the wall face (door, banner, torch): its texture was
    // drawn to cover the face once, so it is neither repeated nor squashed.
    const decor = doorTexture !== undefined && textures[doorTexture] !== undefined;
    // A decoration is drawn over the biome's own stone: its texture is the
    // overlay, so the stone shows through wherever the decoration is transparent.
    const stoneWall = entry.wall;
    const wall = (decor ? textures[doorTexture] : null) ?? stoneWall;
    if (!wall) continue;
    const underlay = decor && stoneWall ? stoneWall.data : null;
    const texWidth = wall.width;
    const texHeight = wall.height;
    // The hit point on the wall face decides how much torch light it gets.
    const hitX = vertical ? camera.x + distance * rayX : along;
    const hitY = vertical ? along : camera.y + distance * rayY;
    const wallGlow = glowAt(hitX, hitY) * WALL_MIX + handGlowAt(hitX, hitY);
    const light =
      clamp(
        (1 / (1 + distance * entry.falloff)) * entry.gain + wallGlow,
        entry.ambient * entry.gain,
        MAX_LIGHT,
      ) * (vertical ? 1 : NS_LIGHT);
    // A wall of the neighbouring biome is veiled too, so a portal never shows
    // the other stone at full brightness.
    const fogMix = Math.min(1, distance / (FOG_RANGE + distance) + veilAt(cellX, cellY));
    // u from the face's world coordinate along the wall. A stone tile is one
    // block and repeats once per cell across and once per cell down the face:
    // the face is `wallHeight` cells tall, so it holds exactly `wallHeight`
    // whole tiles and every stone keeps its square shape. The squashed art
    // keeps covering the face once, as it was drawn to. Doors, banners and
    // torches cover their face exactly once either way.
    const vScale = decor ? 1 : camera.wallHeight;
    const vStep = (texHeight * vScale) / lineHeight;
    let v = ((start - horizonRow) / lineHeight + HALF) * texHeight * vScale;
    // u is clamped once per column (float error only); v is clamped per row.
    const texX = Math.min(texWidth - 1, Math.max(0, Math.floor((along - Math.floor(along)) * texWidth)));

    let index = (start * width + column) * 4;
    for (let row = start; row < end; row++, index += width * 4, v += vStep) {
      const texY = Math.min(texHeight - 1, Math.max(0, Math.floor(v)));
      const underlayTexel = underlay
        ? (Math.min(stoneWall.height - 1, texY) * stoneWall.width +
            Math.min(stoneWall.width - 1, texX)) *
          4
        : 0;
      writePixel(
        pixels,
        index,
        wall.data,
        (texY * texWidth + texX) * 4,
        light,
        entry.fog,
        fogMix,
        0,
        underlay,
        underlayTexel,
        wallGlow,
      );
    }
  }

  drawSprites({
    pixels,
    width,
    height,
    maze,
    camera,
    info,
    themeAt,
    veilAt,
    textures,
    sprites,
    depth,
  });

  // Dust motes last: sparse warm specks drifting through the torch beam that
  // vanish behind walls and in the dark distance. They only sit near the camera,
  // below eye level, and dim with distance, so they read as dust and not noise.
  if (Array.isArray(dust) && dust.length > 0) {
    const dirX = camera.dirX;
    const dirY = camera.dirY;
    for (const mote of dust) {
      const dx = mote.x - camera.x;
      const dy = mote.y - camera.y;
      const forward = dx * dirX + dy * dirY;
      if (forward <= 0.15) continue;
      const lateral = dy * dirX - dx * dirY;
      const column = Math.round(width / 2 + (lateral / forward) * camera.proj);
      const row = Math.round(horizonRow + (camera.proj * (HALF - mote.z)) / forward);
      if (column < 0 || column >= width || row < 0 || row >= height) continue;
      // Nothing in the ceiling: a speck that high reads as a dead pixel.
      if (row < horizonRow) continue;
      if (depth[column] > 0 && depth[column] < forward) continue;
      const fade = 1 - Math.min(1, forward / DUST_RANGE);
      if (fade <= 0.05) continue;
      const index = (row * width + column) * 4;
      for (let channel = 0; channel < 3; channel++) {
        pixels[index + channel] = Math.min(
          255,
          pixels[index + channel] + DUST_TINT[channel] * fade,
        );
      }
    }
  }
}

// How long a hit flash lasts, mirroring sprites.js so the renderer can turn the
// remaining time into a 0..1 white blend without importing the page state.
const FLASH_SECONDS = 0.12;

// Texels below this alpha are holes; the rest are opaque, so a billboard pixel
// is either fully painted or not painted at all.
const ALPHA_CUT = 128;

// Billboards, painter's order from far to near. Each sprite is projected from
// the camera, sampled at the projected centre and shaded with the walls' own
// light and fog terms, so it sits in the scene instead of glowing: an unshaded
// sprite reads as a sticker on the lens.
//
// A billboard is a plane `QUARTER` cells behind the sprite's centre, `size`
// wide and `height` tall. The per-column z-buffer hides whatever wall stands in
// front of any of its pixels, so a sprite in the camera's own cell disappears
// as soon as the camera steps away from it and a wall takes the frame.
function drawSprites({ pixels, width, height, camera, themeAt, veilAt, textures, sprites, depth }) {
  if (!depth || !Array.isArray(sprites) || sprites.length === 0) return;

  const horizon = clamp(camera.horizon, 0, height);
  const frameColumn = width / 2;
  // The view axis and the camera plane are an orthonormal pair, so a world
  // offset projects onto them directly: `forward` is the distance along the
  // view axis, `lateral` the offset across it (positive = screen right). The
  // plane vector has length tan(fov / 2), hence the normalisation.
  const dirX = camera.dirX;
  const dirY = camera.dirY;
  const planeX = camera.planeX;
  const planeY = camera.planeY;
  const planeLength = Math.hypot(planeX, planeY) || 1;

  // Sort a copy: the caller does not guarantee an order, and the nearer sprite
  // must overwrite the farther one where the two overlap.
  const order = sprites.slice().sort((a, b) => {
    const awayA = (a.x - camera.x) ** 2 + (a.y - camera.y) ** 2;
    const awayB = (b.x - camera.x) ** 2 + (b.y - camera.y) ** 2;
    return awayB - awayA;
  });

  for (const sprite of order) {
    const texture = textures[sprite.texture];
    if (!texture) continue;

    // The billboard is a plane a quarter cell behind the sprite's centre, so a
    // sprite touching a cell boundary stays in front of the wall face on it.
    const relX = sprite.x - camera.x;
    const relY = sprite.y - camera.y;
    const forward = relX * dirX + relY * dirY;
    if (forward <= MIN_SPRITE_DISTANCE) continue;
    // The camera plane is `plane` long, so the offset across it in screen units
    // (`proj` columns per unit) is the dot product with the unit plane.
    const lateral = (relX * planeX + relY * planeY) / planeLength;
    const plane = forward - QUARTER;
    if (plane <= MIN_SPRITE_DISTANCE) continue;

    const centre = frameColumn + (lateral / forward) * camera.proj;
    const halfColumns = (camera.proj * (sprite.size ?? 0)) / (2 * plane);
    const halfRows = (camera.proj * (sprite.height ?? 0)) / (2 * plane);
    // A wall foot at this distance sits `proj * wallHeight / 2` rows below the
    // horizon (the floor plane through the camera's cell centre); the sprite's
    // foot goes on the same plane, `lift` cells up (sunk: down) of it.
    // Props stand on the floor; a monster floats with its centre on the horizon,
    // so the encounter happens at eye level.
    const footRow = horizon + (camera.proj * (HALF - (sprite.lift ?? 0))) / plane;
    const centreRow = sprite.eyeLevel ? horizon : footRow - halfRows;

    const columnFrom = Math.max(0, Math.floor(centre - halfColumns));
    const columnTo = Math.min(width, Math.ceil(centre + halfColumns));
    const rowFrom = Math.max(0, Math.floor(centreRow - halfRows));
    const rowTo = Math.min(height, Math.ceil(centreRow + halfRows));
    if (columnTo <= columnFrom || rowTo <= rowFrom) continue;

    // A sprite is lit and fogged by the biome it stands in.
    const entry = themeAt(Math.floor(sprite.x), Math.floor(sprite.y));
    const light = clamp(
      (1 / (1 + forward * entry.falloff)) * entry.gain,
      entry.ambient * entry.gain,
      MAX_LIGHT,
    );
    const fogMix = Math.min(
      1,
      forward / (FOG_RANGE + forward) + veilAt(Math.floor(sprite.x), Math.floor(sprite.y)),
    );
    const texWidth = texture.width;
    const texHeight = texture.height;
    const texData = texture.data;
    const flash = Math.min(1, Math.max(0, (sprite.flash ?? 0) / FLASH_SECONDS));
    const uStep = texWidth / (2 * halfColumns);
    const vStep = texHeight / (2 * halfRows);

    let index = (rowFrom * width + columnFrom) * 4;
    for (let row = rowFrom; row < rowTo; row++) {
      const texY = clamp(Math.floor((row - centreRow + halfRows) * vStep), 0, texHeight - 1);
      let u = (columnFrom - centre + halfColumns) * uStep;
      for (let column = columnFrom; column < columnTo; column++, u += uStep, index += 4) {
        const texX = clamp(Math.floor(u), 0, texWidth - 1);
        const texel = (texY * texWidth + texX) * 4;
        if (texData[texel + 3] < ALPHA_CUT) continue;
        // The z-buffer holds the wall's depth along the view axis, the same
        // measure as the billboard's own plane.
        const depthAt = depth[column];
        if (depthAt > 0 && depthAt < plane) continue;
        writePixel(pixels, index, texData, texel, light, entry.fog, fogMix, flash);
      }
      index += (width - (columnTo - columnFrom)) * 4;
    }
  }
}
