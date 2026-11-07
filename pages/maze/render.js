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
function writePixel(pixels, index, data, texel, light, fog, fogMix) {
  const keep = 1 - fogMix;
  pixels[index] = data[texel] * light * keep + fog[0] * fogMix;
  pixels[index + 1] = data[texel + 1] * light * keep + fog[1] * fogMix;
  pixels[index + 2] = data[texel + 2] * light * keep + fog[2] * fogMix;
  pixels[index + 3] = 255;
}

export function renderFrame({ pixels, width, height, maze, camera, theme, textures, sprites }) {
  const wall = textures[theme.wall] ?? null;
  const floor = textures[theme.floor] ?? null;
  const ceiling = theme.sky ? null : textures[theme.ceiling] ?? null;

  const fog = parseHex(theme.fog);
  const falloff = theme.falloff;
  const ambient = theme.ambient;
  // The tiles are dark art (a cobble floor averages 54/255), so a theme lifts
  // its light with a gain; without it the panel shows an unreadable murk.
  const gain = theme.gain ?? 1;
  const horizonRow = clamp(Math.round(camera.horizon), 1, height - 1);
  // The projection plane is one `proj` unit wide and `width` columns wide, so
  // these are the per-row floor-casting steps for every row (depth p cancels
  // out of the arithmetic, which is why they are hoisted).
  const halfProj = camera.proj * HALF;

  // Sky: one gradient from the top row down to the horizon.
  if (theme.sky) {
    const zenith = parseHex(theme.sky[0]);
    const low = parseHex(theme.sky[1]);
    const span = Math.max(1, horizonRow - 1);
    for (let row = 0; row < horizonRow; row++) {
      const t = row / span;
      const r = Math.round(zenith[0] + (low[0] - zenith[0]) * t);
      const g = Math.round(zenith[1] + (low[1] - zenith[1]) * t);
      const b = Math.round(zenith[2] + (low[2] - zenith[2]) * t);
      let index = row * width * 4;
      for (let column = 0; column < width; column++, index += 4) {
        pixels[index] = r;
        pixels[index + 1] = g;
        pixels[index + 2] = b;
        pixels[index + 3] = 255;
      }
    }
  }

  // Floor and ceiling repeat the tile twice per cell: at one repeat the bottom
  // row shows a single tile across the whole screen and the floor reads as a
  // flat colour.
  const FLOOR_TILES = 2;
  // Floor and ceiling by floor casting: a row's distance from the horizon fixes
  // the world point of its first pixel, and the point advances by a constant
  // step along the row. One texture repeat per world cell. An empty `ceiling`
  // means the theme has no ceiling texture: the caller's pixels stay there.
  for (let row = 0; row < height; row++) {
    const up = row < horizonRow;
    const source = up ? ceiling : floor;
    if (!source) continue;

    // Row depth in screen units; the ceiling mirrors the floor row below.
    const p = up ? horizonRow - row : row - horizonRow + HALF;
    // Row distance in cells: a floor point `p` rows below the horizon at eye
    // height 0.5 is `proj * 0.5 / p` cells away.
    const distance = halfProj / p;
    // The row spans the camera plane at that distance, so the per-column step
    // and the start point scale with the distance, not with the row index.
    const stepX = (distance * camera.planeX * 2) / width;
    const stepY = (distance * camera.planeY * 2) / width;
    let worldX = camera.x + distance * (camera.dirX - camera.planeX);
    let worldY = camera.y + distance * (camera.dirY - camera.planeY);
    // The plane sits on the horizon, so its brightness is the ambient; the
    // floor gets a little more so near stone reads against the distance.
    const atHorizon = up ? ambient : ambient + (theme.floorLight ?? 0);
    const light = clamp((1 / (1 + distance * falloff)) * gain, atHorizon * gain, MAX_LIGHT);
    // Fog grows with distance: nothing nearby, the fog colour at FOG_RANGE and
    // beyond. (The inverse made every surface nearly pure fog two cells out.)
    const fogMix = distance / (FOG_RANGE + distance);
    const data = source.data;

    let index = row * width * 4;
    for (let column = 0; column < width; column++, index += 4) {
      writePixel(
        pixels,
        index,
        data,
        texelIndex(source, worldX * FLOOR_TILES, worldY * FLOOR_TILES),
        light,
        fog,
        fogMix,
      );
      worldX += stepX;
      worldY += stepY;
    }
  }

  if (!wall) return;

  const size = maze.size;
  const walls = maze.walls;
  const limit = size * 2;
  const texWidth = wall.width;
  const texHeight = wall.height;
  const data = wall.data;
  // One distance per screen column, written below. A ray that leaves the grid
  // without a hit stores 0: nothing can stand behind the far border. Sprites
  // are hidden where a wall is nearer, which is only meaningful while the wall
  // pass ran at all.
  const depth = wall ? new Float64Array(width).fill(-1) : null;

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
    // The billboard pass compares against the ray distance, which is the view
    // depth divided by the ray's cosine toward the view axis (the ray is not
    // normalised, hence the length in the denominator).
    depth[column] = distance;
    // Same vertical framing as the flat renderer: a wall is `wallHeight` cells
    // tall and centred on the horizon.
    const lineHeight = Math.max(1, Math.round((camera.proj * camera.wallHeight) / distance));
    const start = Math.max(0, Math.round(horizonRow - lineHeight / 2));
    const end = Math.min(height, start + lineHeight);
    if (end <= start) continue;

    // u from the face's world coordinate along the wall, v from the position
    // inside the span: one texture repeat per cell and per wall height.
    const u = along - Math.floor(along);
    const light =
      clamp((1 / (1 + distance * falloff)) * gain, ambient * gain, MAX_LIGHT) *
      (vertical ? 1 : NS_LIGHT);
    const fogMix = distance / (FOG_RANGE + distance);
    const vStep = texHeight / lineHeight;
    let v = ((start - horizonRow) / lineHeight + HALF) * texHeight;
    // u is clamped once per column (two edge cells fall outside 0..1 only by
    // float error); v is clamped per row.
    const texX = Math.min(texWidth - 1, Math.max(0, Math.floor(u * texWidth)));

    let index = (start * width + column) * 4;
    for (let row = start; row < end; row++, index += width * 4, v += vStep) {
      const texY = Math.min(texHeight - 1, Math.max(0, Math.floor(v)));
      writePixel(pixels, index, data, (texY * texWidth + texX) * 4, light, fog, fogMix);
    }
  }

  drawSprites({ pixels, width, height, maze, camera, theme, textures, sprites, depth });
}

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
function drawSprites({ pixels, width, height, camera, theme, textures, sprites, depth }) {
  if (!depth || !Array.isArray(sprites) || sprites.length === 0) return;

  const fog = parseHex(theme.fog);
  const falloff = theme.falloff;
  const ambient = theme.ambient;
  const gain = theme.gain ?? 1;
  const horizon = clamp(camera.horizon, 0, height);
  const frameColumn = width / 2;
  // The view axis and the camera plane are an orthonormal pair, so a world
  // offset projects onto them directly: `forward` is the distance along the
  // view axis, `lateral` the offset across it (positive = screen right).
  const dirX = camera.dirX;
  const dirY = camera.dirY;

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
    const lateral = relY * dirX - relX * dirY;
    const plane = forward - QUARTER;
    if (plane <= MIN_SPRITE_DISTANCE) continue;

    const centre = frameColumn + (lateral / forward) * camera.proj;
    const halfColumns = (camera.proj * (sprite.size ?? 0)) / (2 * plane);
    const halfRows = (camera.proj * (sprite.height ?? 0)) / (2 * plane);
    // A wall foot at this distance sits `proj * wallHeight / 2` rows below the
    // horizon (the floor plane through the camera's cell centre); the sprite's
    // foot goes on the same plane, `lift` cells up (sunk: down) of it.
    const footRow = horizon + camera.proj * (HALF - (sprite.lift ?? 0)) / plane;
    const centreRow = footRow - halfRows;

    const columnFrom = Math.max(0, Math.floor(centre - halfColumns));
    const columnTo = Math.min(width, Math.ceil(centre + halfColumns));
    const rowFrom = Math.max(0, Math.floor(centreRow - halfRows));
    const rowTo = Math.min(height, Math.ceil(centreRow + halfRows));
    if (columnTo <= columnFrom || rowTo <= rowFrom) continue;

    const light = clamp((1 / (1 + forward * falloff)) * gain, ambient * gain, MAX_LIGHT);
    const fogMix = forward / (FOG_RANGE + forward);
    const texWidth = texture.width;
    const texHeight = texture.height;
    const texData = texture.data;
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
        // The z-buffer holds the wall's ray distance; the billboard's plane
        // `forward` is a view depth, so its ray distance at this column is
        // `plane / cosine` (the frame's rays fan out from the view axis).
        if (depth[column] > 0) {
          const rayX = dirX + camera.planeX * ((2 * (column + HALF)) / width - 1);
          const rayY = dirY + camera.planeY * ((2 * (column + HALF)) / width - 1);
          const cosine = (rayX * dirX + rayY * dirY) / Math.hypot(rayX, rayY);
          if (depth[column] < plane / cosine) continue;
        }
        writePixel(pixels, index, texData, texel, light, fog, fogMix);
      }
      index += (width - (columnTo - columnFrom)) * 4;
    }
  }
}
