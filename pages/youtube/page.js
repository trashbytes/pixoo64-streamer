import { definePage } from '#pages/page-kit.js';
import { drawAsset } from '#core/canvas.js';
import { toast } from '#core/toast.js';
import { createYouTubeStream } from './stream.js';

// One stream per page instance. The cache is keyed by `settings`: the loader
// builds that object once per page, while the render context's `store` and
// `log` are new objects on every frame (keying on them would spawn a decoder
// and a watchdog per frame).
const streams = new WeakMap();
// What the user has already been told, per page instance: the stream phase and
// the item whose title was announced. Keyed on `settings` for the same reason.
const announced = new WeakMap();

function streamFor({ settings, store, log }) {
  let stream = streams.get(settings);
  if (!stream) {
    stream = createYouTubeStream({ settings, store, log });
    streams.set(settings, stream);
  }
  return stream;
}

// Only the video itself is drawn. Every message the page has — a decoder phase,
// a failure, the item title — goes to the toast instead of a placeholder line,
// so the panel speaks one language.
function drawFrame(stream) {
  const frame = stream.frame();
  if (frame) {
    drawAsset({ imageData: frame.imageData }, 0, 0);
  }
}

// 'playing' needs no message (the video is the message) and 'idle' only happens
// while the page is not being rendered.
const QUIET_PHASES = new Set(['playing', 'idle']);

// Announces a phase change and a newly started item. Both are announced once,
// never per frame: a toast that is re-posted every frame would never expire.
function announce(stream, { settings }) {
  let seen = announced.get(settings);
  if (!seen) {
    seen = { phase: '', titleAt: 0 };
    announced.set(settings, seen);
  }
  const { phase, title, titleAt } = stream.status();

  if (phase !== seen.phase) {
    seen.phase = phase;
    if (!QUIET_PHASES.has(phase)) {
      toast(phase.charAt(0).toUpperCase() + phase.slice(1));
    }
  }

  // The title is long by nature — two lines are enough to recognise it, and the
  // toast cuts the rest.
  if (settings.showTitle && title && titleAt !== seen.titleAt) {
    seen.titleAt = titleAt;
    toast(title, { lines: 2 });
  }
}

export default definePage(import.meta.url, {
  defaults: {
    // An empty playlist leaves the page dark and inert.
    playlist: '',
    ytDlp: 'yt-dlp',
    ffmpeg: 'ffmpeg',
    // maxHeight keeps the decode cheap; avc1 is preferred over VP9/AV1 because
    // 2 vCPUs already carry eight other pm2 apps.
    format: '',
    jsRuntime: 'node',
    mode: 'square',
    focusX: 0.5,
    contrast: 1.1,
    saturation: 1.2,
    brightness: 0,
    // Slight sharpening at panel size: the box average is alias-free but soft,
    // and cas (contrast-adaptive) restores the micro-contrast without ringing.
    sharpen: 0.5,
    shuffle: false,
    repeat: true,
    // Autoplay on: the playlist runs through. Off (`select`): the current video
    // repeats. Once toggled, the page store wins over this value.
    autoplay: true,
    // The item title is announced as a toast by default.
    showTitle: true,
    // Playback is paused when the page has not been rendered for this long, so
    // a page that is merely paged over does not keep a decoder busy.
    idleTimeout: 5000,
    retryDelay: 5000,
    maxRetries: 2,
    resume: true,
    refreshHours: 6,
    threads: 2,
  },

  async render({ action, settings, store, log, framerate }) {
    const stream = streamFor({ settings, store, log });

    // left/right step the playlist, select toggles autoplay (run the playlist
    // through, or repeat the current video) — the gifs vocabulary, one level
    // down. A step re-reads the playlist first (stream.js), so an item added or
    // removed on YouTube is honoured on the very next video.
    if (action === 'left') stream.previous();
    else if (action === 'right') stream.next();
    else if (action === 'select') {
      await stream.toggleAutoplay();
      toast(stream.autoplay() ? 'Play' : 'Pause');
    }

    stream.touch(framerate);
    // The active page never gets its own backdrop() call, so render() paints
    // the video itself — being on this page shows the video whether it is the
    // selected backdrop, another page or nothing.
    drawFrame(stream);
    announce(stream, { settings });
  },

  // `backdrop: true`: while youtube is the selected backdrop, this frame is
  // what every other page is composited over. No toast — messages belong to the
  // page the user is looking at.
  backdrop({ settings, store, log, framerate }) {
    const stream = streamFor({ settings, store, log });
    stream.touch(framerate);
    drawFrame(stream);
  },
});
