// pages/_template.js
//
// Copy-paste starting point for a new page. Copy this file to
// pages/<your-page>.js (WITHOUT the leading underscore) and it is picked up
// automatically on the next start — there is no registration step.
//
// Files whose name starts with "_" are ignored by the page loader, so this
// template itself is never rendered.
//
// A page module exports:
//   framerate             frames per second (number, default 1)
//   render(frame, action) called every frame; draw onto the shared canvas
//   order      (optional) position in the rotation (default 0; lower = earlier,
//                         ties are sorted by filename)
//   background (optional) set false to skip the looping background GIF
//
// Drawing helpers and assets come from ../renderer.js, shared state from
// ../state.js. Never use `this` in render — the module namespace is frozen.
// Keep per-page state in module-level variables instead.

import {
  resolution, // { x: 64, y: 64 }
  drawBox, // drawBox({ x, y, width, height, fillStyle, lineWidth, strokeStyle, shadow })
  drawAsset, // drawAsset(asset, x, y, frame?, alpha?)
  renderText, // renderText({ text, size, x, y, color, align, background, shadow, outline })
  pager, // pager(value, max) -> positive modulo, handy for timed animations
  assets, // assets['sunny.png'] — everything loaded from assets/
} from '../renderer.js';
import { db, state } from '../state.js';

// ---- adjust these to match your Home Assistant setup ----
// Read values with state.entities[ENTITY_X]?.state (or ?.attributes).
const ENTITY_EXAMPLE = 'sensor.example';
// ---------------------------------------------------------

// Position in the page rotation. Omit for the default (0).
export const order = 0;

// Set to false to draw your own background instead of the looping GIF.
export const background = true;

// Frames per second for this page.
export const framerate = 5;

// Per-page state (never `this`).
let counter = 0;

// `action` is 'left' | 'right' | 'select' | 'switch' (set by controls.js) or
// '' when there was no input. It is consumed once per frame.
export function render(frame, action) {
  const entities = state.entities;

  // React to input. `select` also persists a counter as an example of db use.
  if (action == 'select') {
    counter++;
    db.update((data) => {
      data.exampleCounter = (data.exampleCounter ?? 0) + 1;
    });
  }

  // Full-screen background.
  drawBox({
    x: 0,
    y: 0,
    width: resolution.x,
    height: resolution.y,
    fillStyle: 'rgba(0,0,0,0.8)',
  });

  // Read an entity value.
  const value = entities[ENTITY_EXAMPLE]?.state ?? '-';

  // Draw text (supports align, size, color, background, shadow, outline).
  renderText({
    text: String(value),
    x: resolution.x / 2,
    y: 20,
    align: 'center',
    size: 10,
    shadow: 'rgba(0,0,0,0.5)',
  });

  // Draw an image from assets/ (icons, weather conditions, ...).
  drawAsset(assets['sunny.png'], 2, 2);

  // A value that toggles every 2 seconds, using the positive-modulo helper.
  if (pager(frame, framerate * 2) == 0) {
    renderText({
      text: String(db.data.exampleCounter ?? 0),
      x: 2,
      y: 50,
      size: 6,
    });
  }
}
