import { assets, drawAsset } from '../renderer.js';
import { db } from '../state.js';

// Framerate of this page (frames per second).
export const framerate = 5;

// How long a background GIF is shown before autoplay advances (ms).
export const gifDuration = 60 * 1000;

// How long the play/pause indicator stays visible after an action (ms).
const INDICATOR_MS = 2000;

let toggle = 0;

export function render(frame, action) {
  if (action == 'switch') {
    toggle = Date.now();
  }
  if (action == 'left') {
    db.update((data) => {
      data.currentGif--;
    });
    toggle = Date.now();
  }
  if (action == 'right') {
    db.update((data) => {
      data.currentGif++;
    });
    toggle = Date.now();
  }
  if (action == 'select') {
    db.update((data) => {
      data.autoplay = !data.autoplay;
    });
    toggle = Date.now();
  }
  if (Date.now() - toggle < INDICATOR_MS) {
    if (db.data.autoplay) {
      drawAsset(assets['play.png'], 54, 53);
    } else {
      drawAsset(assets['pause.png'], 53, 53);
    }
  }
}
