// Native GIF playback driver.
//
// Why this exists: the HTTP frame path is capped at ~7 fps. Every frame costs one
// POST carrying 12 KB (~150 ms measured, and the device serialises requests, so
// concurrency does not help). The panel, however, decodes GIFs itself: given a URL
// it fetches the file once, keeps it in memory and plays it on its own clock.
//
// Measured on the device with a bar-sweep ruler recorded over RTSP:
//   - native playback at 20/25/28 fps runs at 1.00x nominal, sustained over 30 s
//   - per-frame GIF delays ARE honoured (alternating 40 ms / 200 ms delays show up
//     as alternating 17 ms / 183 ms holds), so existing art plays as authored
//   - ~29 distinct frames per second is the display's own ceiling: a 40 fps GIF
//     plays at the right speed but only 73% of its frames are ever shown
//   - switching animations is acknowledged in ~50 ms
//
// The consequence for the app: a frame is never pushed on this path. A whole file
// is handed over and the device owns the timing, which is what removes the latency
// ceiling instead of optimising around it.

import { createLogger } from '#core/log.js';
import { createWhiteBalance } from './white-balance.js';

export function createNativeGifDriver({ host, log, getUrl, whiteBalance }) {
  const logger = log ?? createLogger('gif-driver');
  const enabled = Boolean(host);
  let online = false;
  let stopped = false;
  let currentKey = null;
  let inflight = null;

  // This driver posts directly instead of through pixoo-api, and the panel forgets
  // its white balance on a power cycle without failing a command. So the value is
  // applied after every handover — the only sign of life this driver gets — and
  // refreshed by the timer in between.
  const balance = createWhiteBalance({
    host,
    rgb: whiteBalance?.rgb ?? [100, 100, 40],
    interval: whiteBalance?.interval ?? 0,
  });

  async function post(body, timeout = 20000) {
    const res = await fetch(`http://${host}/post`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* keep the text for the error */ }
    if (json?.error_code !== 0) {
      throw new Error(`device rejected ${body.Command}: ${text.slice(0, 140)}`);
    }
    return json;
  }

  // Ask the panel to fetch and play `name`, which getUrl resolves to a URL. The
  // previously playing animation keeps running until the device swaps, so there is
  // no black frame and no pause between them.
  async function show({ name, file, key }) {
    if (!enabled || stopped) return { ok: false, reason: 'disabled' };
    if (key && key === currentKey) return { ok: false, reason: 'unchanged' };
    // A publication in flight is not an error: the caller retries on the next frame
    // and the currently playing animation covers the gap.
    if (inflight) return { ok: false, reason: 'busy' };
    inflight = (async () => {
      try {
        const url = await getUrl({ name, file });
        if (!url) throw new Error(`no url for "${name}"`);
        await post({ Command: 'Device/PlayTFGif', FileType: 2, FileName: url });
        currentKey = key ?? null;
        online = true;
        // The first accepted command is what proves the device is up again, and the
        // interval timer would otherwise leave the factory value in place for hours.
        await balance.apply();
        logger.debug(`playing "${name}" natively from ${url}`);
        return { ok: true, url, key: key ?? null };
      } catch (error) {
        online = false;
        logger.warn(`native gif failed (${error?.message ?? error})`);
        // Clear the key so the same animation is retried rather than skipped.
        currentKey = null;
        return { ok: false, reason: error?.message ?? String(error) };
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  // Forget what is playing, so the next request re-publishes even if it is the
  // same file (used when the panel is driven by frames again in between).
  function forget() {
    currentKey = null;
  }

  function status() {
    return { online: enabled && online, enabled, mode: 'gif' };
  }

  function stop() {
    stopped = true;
    online = false;
    balance.stop();
  }

  if (!enabled) logger.info('native gif driver disabled (no pixoo host)');

  return { show, forget, post, status, stop };
}
