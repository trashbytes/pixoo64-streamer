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

// The item title for the first seconds of a video: the panel is 64x64, so the
// text is cut instead of wrapped, and the background box keeps it readable over
// bright footage.
function drawTitle(status, { showTitle, titleMs }) {
  if (!showTitle || !status.title || !status.titleAt) return;
  if (Date.now() - status.titleAt > titleMs) return;

  const limit = 34;
  const text =
    status.title.length > limit
      ? `${status.title.slice(0, limit - 3)}...`
      : status.title;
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
    showTitle: true,
    titleMs: 2500,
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

    // left/right step the playlist, select pauses and resumes playback.
    if (action === 'left') stream.previous();
    else if (action === 'right') stream.next();
    else if (action === 'select') stream.toggle();

    stream.touch(framerate);

    const frame = stream.frame();
    if (frame) {
      drawAsset({ imageData: frame.imageData }, 0, 0);
    } else {
      const { phase } = stream.status();
      renderText({
        text: settings.playlist ? phase : 'No playlist',
        size: 6,
        x: 4,
        y: 26,
        align: 'left',
        color: '#8899ff',
      });
    }

    drawTitle(stream.status(), settings);
  },
});
