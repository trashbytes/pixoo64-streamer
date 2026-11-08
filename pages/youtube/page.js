import { definePage } from '#pages/page-kit.js';
import { drawAsset, renderText } from '#core/canvas.js';
import { createYouTubeStream } from './stream.js';

// One stream per page instance. The cache is keyed by `settings`: the loader
// builds that object once per page, while the render context's `store` and
// `log` are new objects on every frame (keying on them would spawn a decoder
// and a watchdog per frame).
const streams = new WeakMap();

function streamFor({ settings, store, log }) {
  let stream = streams.get(settings);
  if (!stream) {
    stream = createYouTubeStream({ settings, store, log });
    streams.set(settings, stream);
  }
  return stream;
}

function drawFrame(stream, { placeholder }) {
  const frame = stream.frame();
  if (frame) {
    drawAsset({ imageData: frame.imageData }, 0, 0);
    return;
  }
  if (!placeholder) return;

  const { phase } = stream.status();
  renderText({
    text: phase,
    size: 6,
    x: 4,
    y: 26,
    align: 'left',
    color: '#8899ff',
  });
}

// Play/pause in the bottom-right corner for two seconds after `select` — the
// same indicator the gifs page shows.
function drawIndicator(stream, { assets, settings, store }) {
  if (Date.now() - Number(store.get('indicator', 0)) >= settings.indicatorMs) {
    return;
  }
  if (stream.autoplay()) {
    drawAsset(assets['play.png'], 54, 53);
  } else {
    drawAsset(assets['pause.png'], 53, 53);
  }
}

// The item title for the first seconds of a video: the panel is 64x64, so the
// text is cut instead of wrapped, and the background box keeps it readable over
// bright footage.
function drawTitle(stream, { settings }) {
  if (!settings.showTitle) return;
  const { title, titleAt } = stream.status();
  if (!title || !titleAt) return;
  if (Date.now() - titleAt > settings.titleMs) return;

  const limit = 34;
  const text = title.length > limit ? `${title.slice(0, limit - 3)}...` : title;
  renderText({
    text,
    size: 6,
    x: 2,
    y: 50,
    align: 'left',
    color: '#fff',
    background: '#000',
    linebreak: 60,
  });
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
    shuffle: false,
    repeat: true,
    // Autoplay on: the playlist runs through. Off (`select`): the current video
    // repeats. Once toggled, the page store wins over this value.
    autoplay: true,
    showTitle: true,
    titleMs: 2500,
    indicatorMs: 2000,
    // Playback is paused when the page has not been rendered for this long, so
    // a page that is merely paged over does not keep a decoder busy.
    idleTimeout: 5000,
    retryDelay: 5000,
    maxRetries: 2,
    resume: true,
    refreshHours: 6,
    threads: 2,
  },

  async render({ action, settings, assets, store, log, framerate }) {
    const stream = streamFor({ settings, store, log });

    // left/right step the playlist, select toggles autoplay (run the playlist
    // through, or repeat the current video) — the gifs vocabulary, one level
    // down.
    if (action === 'left') stream.previous();
    else if (action === 'right') stream.next();
    else if (action === 'select') {
      await stream.toggleAutoplay();
      await store.set('indicator', Date.now());
    }

    stream.touch(framerate);
    drawFrame(stream, { placeholder: true });
    drawIndicator(stream, { assets, settings, store });
    drawTitle(stream, { settings });
  },

  // `backdrop: true`: while youtube is the selected backdrop, this frame is
  // what every other page is composited over. No indicator and no title — those
  // belong to the page the user is looking at.
  backdrop({ settings, store, log, framerate }) {
    const stream = streamFor({ settings, store, log });
    stream.touch(framerate);
    drawFrame(stream, { placeholder: false });
  },
});
