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
function writePixel(pixels, index, data, texel, light, fog, fogMix, flash = 0) {
  const keep = 1 - fogMix;
  // A hit flashes the sprite toward white before it is lit and fogged.
  const lift = flash > 0 ? (255 - data[texel]) * flash : 0;
  const liftG = flash > 0 ? (255 - data[texel + 1]) * flash : 0;
  const liftB = flash > 0 ? (255 - data[texel + 2]) * flash : 0;
  pixels[index] = (data[texel] + lift) * light * keep + fog[0] * fogMix;
  pixels[index + 1] = (data[texel + 1] + liftG) * light * keep + fog[1] * fogMix;
  pixels[index + 2] = (data[texel + 2] + liftB) * light * keep + fog[2] * fogMix;
  pixels[index + 3] = 255;
}

// One entry per biome: the textures and the lighting numbers resolved once per
// frame, so the inner loops only index a small array instead of a theme object.
function themeInfo(themes, textures) {
  return themes.map((theme) => ({
    wall: textures[theme.wall] ?? null,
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
  }));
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
  // Torch light: a warm, distance-weighted addition to a surface's brightness.
  // The radius is small, so the inner loops only test a handful of lights.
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
      glow += light.strength * (1 - distance / LIGHT_RADIUS);
    }
    return glow;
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
      const glow = lightList ? glowAt(worldX, worldY) : 0;
      writePixel(
        pixels,
        index,
        source.data,
        texelIndex(source, worldX * FLOOR_TILES, worldY * FLOOR_TILES),
        glow > 0 ? Math.min(MAX_LIGHT, rowLight[ci] + glow) : rowLight[ci],
        entry.fog,
        veil > 0 ? Math.min(1, rowFog[ci] + veil) : rowFog[ci],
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
    const wall = (doorTexture ? textures[doorTexture] : null) ?? entry.wall;
    if (!wall) continue;
    const texWidth = wall.width;
    const texHeight = wall.height;
    // u from the face's world coordinate along the wall, v from the position
    // inside the span: one texture repeat per cell and per wall height.
    const u = along - Math.floor(along);
    // The hit point on the wall face decides how much torch light it gets.
    const hitX = vertical ? camera.x + distance * rayX : along;
    const hitY = vertical ? along : camera.y + distance * rayY;
    const wallGlow = lightList ? glowAt(hitX, hitY) : 0;
    const light =
      clamp(
        (1 / (1 + distance * entry.falloff)) * entry.gain + wallGlow,
        entry.ambient * entry.gain,
        MAX_LIGHT,
      ) * (vertical ? 1 : NS_LIGHT);
    // A wall of the neighbouring biome is veiled too, so a portal never shows
    // the other stone at full brightness.
    const fogMix = Math.min(1, distance / (FOG_RANGE + distance) + veilAt(cellX, cellY));
    // The wall art is pre-squashed to the wall's aspect (see assets/CREDITS.md),
    // so the texture covers the face exactly once: full height, nothing cropped.
    const vScale = 1;
    const vStep = (texHeight * vScale) / lineHeight;
    let v = ((start - horizonRow) / lineHeight + HALF) * texHeight * vScale;
    // u is clamped once per column (two edge cells fall outside 0..1 only by
    // float error); v is clamped per row.
    const texX = Math.min(texWidth - 1, Math.max(0, Math.floor(u * texWidth)));

    let index = (start * width + column) * 4;
    for (let row = start; row < end; row++, index += width * 4, v += vStep) {
      const texY = Math.min(texHeight - 1, Math.max(0, Math.floor(v)));
      writePixel(pixels, index, wall.data, (texY * texWidth + texX) * 4, light, entry.fog, fogMix);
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

  // Dust motes last: single bright pixels that drift through the beam of the
  // torch and vanish behind walls.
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
      if (depth[column] > 0 && depth[column] < forward) continue;
      const fade = 1 - Math.min(1, forward / 3.5);
      if (fade <= 0.05) continue;
      const index = (row * width + column) * 4;
      pixels[index] = Math.min(255, pixels[index] + 150 * fade);
      pixels[index + 1] = Math.min(255, pixels[index + 1] + 130 * fade);
      pixels[index + 2] = Math.min(255, pixels[index + 2] + 95 * fade);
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
