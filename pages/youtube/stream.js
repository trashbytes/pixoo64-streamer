// YouTube page backend. yt-dlp resolves one playlist item at a time into a
// direct stream URL; ffmpeg crops and downscales that stream to 64x64 RGB and
// writes raw frames to stdout. This module only assembles those frames into
// ImageData buffers and supervises both child processes, so the render loop
// never waits for I/O: it blits whatever the newest finished frame is.

import { spawn } from 'child_process';
import { ImageData } from 'canvas';
import { pager } from '#core/pager.js';

const WIDTH = 64;
const HEIGHT = 64;
const FRAME_BYTES = WIDTH * HEIGHT * 3;
const WATCHDOG_MS = 1000;

// Downscale kernels that cannot ring: `area` averages a box (alias-free but
// soft, the default) and `neighbor` takes one source pixel per LED (hard pixel
// edges, some aliasing). Every sharper kernel in swscale — bicubic, spline,
// lanczos, sinc — overshoots at edges, which on a 64px panel shows as halos.
// There is no third option: sharpness without ringing is sampling, not filtering.
const SCALERS = new Set(['area', 'neighbor']);

function clamp01(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0.5;
  return Math.min(1, Math.max(0, number));
}

function number(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

// The ffmpeg filter chain for one output frame. fps comes first so the
// expensive geometry filters only ever see five frames per second.
//
// square crops the largest centred square out of the source (a 16:9 frame keeps
// its full height and loses the sides, which is the only way to avoid 14 black
// rows above and below on a 64x64 panel); fit keeps the whole frame and pads.
export function buildFilter({
  fps = 5,
  mode = 'square',
  focusX = 0.5,
  contrast = 1,
  saturation = 1,
  brightness = 0,
  scaler = 'area',
  sharpen = 0,
} = {}) {
  const flags = SCALERS.has(scaler) ? scaler : 'area';
  const parts = [`fps=${number(fps, 5)}`];
  if (mode === 'fit') {
    parts.push(
      `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease:flags=${flags}`,
    );
    parts.push(`pad=${WIDTH}:${HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=black`);
  } else {
    // min(iw,ih) keeps portrait sources working; the quotes protect the commas
    // from the filter-chain parser.
    parts.push(
      `crop=w='min(iw,ih)':h='min(iw,ih)':x='(iw-min(iw,ih))*${clamp01(focusX).toFixed(3)}':y='(ih-min(iw,ih))*0.5'`,
    );
    parts.push(`scale=${WIDTH}:${HEIGHT}:flags=${flags}`);
  }
  // Sharpening happens at panel size, where the box average has just smoothed
  // the micro-contrast away, and before the eq so the contrast lift is not
  // sharpened twice. cas is contrast-adaptive: it leaves hard edges alone (a
  // black/white step stays a step, measured: one level of undershoot), while
  // `unsharp` overshoots 20 levels on the same edge and rings.
  const strength = Math.min(1, Math.max(0, number(sharpen, 0)));
  if (strength > 0) parts.push(`cas=strength=${strength.toFixed(2)}`);
  if (contrast !== 1 || saturation !== 1 || brightness !== 0) {
    parts.push(
      `eq=contrast=${number(contrast, 1)}:saturation=${number(saturation, 1)}:brightness=${number(brightness, 0)}`,
    );
  }
  return parts.join(',');
}

// `--print '%(id)s|||%(title)s'` output, one item per line.
export function parsePlaylistOutput(text) {
  const items = [];
  for (const line of String(text).split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf('|||');
    const id = (separator === -1 ? trimmed : trimmed.slice(0, separator)).trim();
    const title = separator === -1 ? '' : trimmed.slice(separator + 3).trim();
    if (!/^[A-Za-z0-9_-]{3,20}$/.test(id)) continue;
    items.push({ id, title });
  }
  return items;
}

function normalize(settings) {
  return {
    playlist: String(settings.playlist ?? '').trim(),
    ytDlp: settings.ytDlp || 'yt-dlp',
    ffmpeg: settings.ffmpeg || 'ffmpeg',
    format:
      settings.format ||
      'bv*[height<=360][vcodec^=avc1]/bv*[height<=360]/b[height<=360]',
    jsRuntime: settings.jsRuntime === null ? '' : (settings.jsRuntime ?? 'node'),
    mode: settings.mode === 'fit' ? 'fit' : 'square',
    scaler: SCALERS.has(settings.scaler) ? settings.scaler : 'area',
    sharpen: Math.min(1, Math.max(0, number(settings.sharpen, 0.5))),
    focusX: clamp01(settings.focusX ?? 0.5),
    contrast: number(settings.contrast, 1),
    saturation: number(settings.saturation, 1),
    brightness: number(settings.brightness, 0),
    shuffle: settings.shuffle === true,
    repeat: settings.repeat !== false,
    autoplay: settings.autoplay !== false,
    idleTimeout: number(settings.idleTimeout, 5000),
    retryDelay: number(settings.retryDelay, 5000),
    maxRetries: Math.max(1, Math.floor(number(settings.maxRetries, 2))),
    resume: settings.resume !== false,
    refreshHours: number(settings.refreshHours, 6),
    threads: Math.max(1, Math.floor(number(settings.threads, 2))),
  };
}

function shuffle(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// The list can change under the index: an item added above the current one
// shifts it down, a removed one pulls its successors up. The current video is
// therefore re-found by id, so a step is always taken from the item that just
// stopped. If that item itself was removed, its successor now sits in the same
// slot, which is where the step should start.
export function reindex(previous, index, list) {
  const current = previous[index];
  if (current) {
    const found = list.findIndex((item) => item.id === current.id);
    if (found !== -1) return found;
  }
  return Math.min(Math.max(index, 0), list.length - 1);
}

// A shuffled rotation keeps its own order: survivors stay where they were and
// an item that was added since the last read is dropped in at a random position,
// so a re-read neither restarts the rotation nor plays an item twice.
function mergeShuffle(previous, list) {
  const known = new Set(list.map((item) => item.id));
  const merged = previous.filter((item) => known.has(item.id));
  for (const item of shuffle(list)) {
    if (merged.some((entry) => entry.id === item.id)) continue;
    merged.splice(Math.floor(Math.random() * (merged.length + 1)), 0, item);
  }
  return merged;
}

export function createYouTubeStream({ settings, store, log }) {
  const cfg = normalize(settings);

  // Two buffers alternate: one is being filled from stdout while the render
  // loop may still be holding the other. Swapping the reference is atomic.
  const buffers = [
    new ImageData(new Uint8ClampedArray(WIDTH * HEIGHT * 4), WIDTH, HEIGHT),
    new ImageData(new Uint8ClampedArray(WIDTH * HEIGHT * 4), WIDTH, HEIGHT),
  ];
  let spareIndex = 0;
  let front = null;
  let seq = 0;
  let frameAt = 0;
  let pending = Buffer.alloc(0);

  let items = [];
  let index = 0;
  let positionBase = 0;
  let lastPosition = 0;
  let attempts = 0;
  // Start failures are counted apart from `attempts`: a URL that ffmpeg could
  // not open is not a broken item, so it may never skip to the next one.
  let startFailures = 0;
  let skip = 0;
  // Whether the next start continues at the stored position. Armed once at
  // boot and again by every stop, cleared by a manual item step.
  let resumePending = cfg.resume;

  let phase = 'idle';
  let title = '';
  let titleAt = 0;
  let fps = 5;

  // Autoplay steps to the next item when one ends; switched off, the current
  // video repeats instead (the gifs page's play/pause, one level down). The
  // flag lives in the page store so it survives a restart.
  let autoplay = store.get('autoplay', null) ?? cfg.autoplay;
  // A resolved stream URL stays valid for hours, and the loop path re-resolves
  // the same id: caching it makes an item repeat without a resolve delay.
  let urlCache = null;

  let running = false;
  let ffmpeg = null;
  let tool = null;
  let lastRender = 0;
  let watchdog = null;

  function onData(chunk) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    while (pending.length >= FRAME_BYTES) {
      const target = buffers[spareIndex];
      const data = target.data;
      for (let i = 0, o = 0; i < FRAME_BYTES; i += 3, o += 4) {
        data[o] = pending[i];
        data[o + 1] = pending[i + 1];
        data[o + 2] = pending[i + 2];
        data[o + 3] = 255;
      }
      pending = pending.subarray(FRAME_BYTES);
      front = target;
      spareIndex = 1 - spareIndex;
      seq += 1;
      frameAt = Date.now();
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      if (timer.unref) timer.unref();
    });
  }

  function killChild() {
    if (!ffmpeg) return;
    try {
      ffmpeg.kill('SIGKILL');
    } catch {
      // already gone
    }
  }

  function killTool() {
    if (!tool) return;
    try {
      tool.kill('SIGKILL');
    } catch {
      // already gone
    }
  }

  // One-shot helper process (yt-dlp) with a hard timeout. Both processes are
  // tracked so a page change can abort them instead of waiting them out.
  function run(command, args, timeout) {
    return new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      let done = false;
      let timer = null;

      let proc;
      try {
        proc = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (error) {
        reject(error);
        return;
      }
      tool = proc;

      const finish = (error, value) => {
        if (done) return;
        done = true;
        tool = null;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(value);
      };

      timer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // already gone
        }
        finish(new Error(`timed out after ${timeout}ms`));
      }, timeout);
      if (timer.unref) timer.unref();

      proc.stdout.on('data', (chunk) => {
        stdout += chunk;
      });
      proc.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk).slice(-1000);
      });
      proc.on('error', (error) => finish(error));
      proc.on('close', (code) =>
        finish(
          code === 0
            ? null
            : new Error(`exit ${code}: ${stderr.trim().slice(-200)}`),
          stdout,
        ),
      );
    });
  }

  // One flat read of the playlist. Returns null on failure so the caller can
  // keep the list it already has instead of going dark.
  async function fetchPlaylist() {
    const args = [
      '--flat-playlist',
      '--no-warnings',
      '--ignore-errors',
      '--print',
      '%(id)s|||%(title)s',
      cfg.playlist,
    ];
    try {
      const list = parsePlaylistOutput(await run(cfg.ytDlp, args, 60000));
      if (list.length === 0) throw new Error('playlist is empty');
      return list;
    } catch (error) {
      // A read that was aborted by stop() is not a failure: the page is being
      // left, and the list just stays as it is.
      if (running) log.warn(`playlist fetch failed: ${error?.message ?? error}`);
      return null;
    }
  }

  async function rememberPlaylist() {
    try {
      await store.set('playlist', {
        url: cfg.playlist,
        items,
        fetchedAt: Date.now(),
      });
    } catch (error) {
      log.warn(`could not save the playlist: ${error?.message ?? error}`);
    }
  }

  // Boot only. The stored list saves the first yt-dlp call after a restart; it
  // is never trusted as the current list, because every item change re-reads it
  // (see refreshPlaylist).
  async function ensurePlaylist() {
    const cached = store.get('playlist', null);
    const fresh =
      cached &&
      cached.url === cfg.playlist &&
      Date.now() - number(cached.fetchedAt, 0) < cfg.refreshHours * 3600e3;

    if (fresh && Array.isArray(cached.items) && cached.items.length > 0) {
      if (items.length === 0) items = cached.items;
      return true;
    }

    phase = 'loading playlist';
    const list = await fetchPlaylist();
    if (!list) return false;
    items = cfg.shuffle ? shuffle(list) : list;
    log.info(`playlist resolved: ${items.length} item(s)`);
    await rememberPlaylist();
    return true;
  }

  // Every change of the video re-reads the playlist, so an item added since the
  // last read is not skipped and a removed one is not played. The index is
  // re-found by id, and a failed read keeps the old list — the panel keeps
  // playing rather than stopping to refresh.
  async function refreshPlaylist() {
    const previous = items;
    const previousIndex = index;
    const list = await fetchPlaylist();
    if (!list) return;
    items = cfg.shuffle ? mergeShuffle(previous, list) : list;
    index = reindex(previous, previousIndex, items);
    log.info(`playlist re-read: ${items.length} item(s)`);
    await rememberPlaylist();
  }

  const URL_TTL = 30 * 60 * 1000;

  async function resolve(id) {
    if (urlCache && urlCache.id === id && Date.now() - urlCache.at < URL_TTL) {
      return urlCache.url;
    }

    const args = [
      '--no-playlist',
      '--no-warnings',
      '-f',
      cfg.format,
      '-g',
      `https://www.youtube.com/watch?v=${id}`,
    ];
    if (cfg.jsRuntime) args.push('--js-runtimes', cfg.jsRuntime);
    const stdout = await run(cfg.ytDlp, args, 60000);
    const url = stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('http'))
      .pop();
    if (!url) throw new Error('no stream url');
    urlCache = { id, url, at: Date.now() };
    return url;
  }

  function ffmpegArgs(url, position) {
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-threads',
      String(cfg.threads),
      // -re paces the decoder at the input's native rate. Without it ffmpeg
      // reads the whole file in seconds and the panel jumps to the end.
      '-re',
      '-reconnect',
      '1',
      '-reconnect_streamed',
      '1',
      '-reconnect_delay_max',
      '5',
    ];
    if (position > 0.5) args.push('-ss', position.toFixed(2));
    args.push(
      '-i',
      url,
      '-an',
      '-sn',
      '-dn',
      '-vf',
      buildFilter({
        fps,
        mode: cfg.mode,
        scaler: cfg.scaler,
        sharpen: cfg.sharpen,
        focusX: cfg.focusX,
        contrast: cfg.contrast,
        saturation: cfg.saturation,
        brightness: cfg.brightness,
      }),
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
    );
    return args;
  }

  // Resolves when ffmpeg exits, with the playback position at that moment so a
  // retry can resume where the stream died instead of restarting the video.
  function play(url, position) {
    return new Promise((resolve) => {
      const started = Date.now();
      let stderr = '';
      let settled = false;

      positionBase = position;
      pending = Buffer.alloc(0);

      let proc;
      try {
        proc = spawn(cfg.ffmpeg, ffmpegArgs(url, position), {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (error) {
        resolve({ code: -1, position, stderr: String(error?.message ?? error) });
        return;
      }
      ffmpeg = proc;

      const finish = (code) => {
        if (settled) return;
        settled = true;
        ffmpeg = null;
        const elapsed = (Date.now() - started) / 1000;
        resolve({
          code,
          position: position + elapsed,
          stderr: stderr.trim().slice(-300),
        });
      };

      proc.stdout.on('data', onData);
      proc.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk).slice(-2000);
      });
      proc.on('error', (error) => {
        stderr = `${stderr} spawn: ${error?.message ?? error}`;
        finish(-1);
      });
      proc.on('close', (code) => finish(code ?? -1));
    });
  }

  function applySkip() {
    if (skip === 0) return;
    resumePending = false;
    if (items.length > 0) index = pager(index + skip, items.length);
    skip = 0;
    positionBase = 0;
    lastPosition = 0;
    attempts = 0;
    startFailures = 0;
    // The old frame and title are not what the panel will show: drop them, or
    // the step freezes the picture that was stepped away from.
    front = null;
    title = '';
    titleAt = 0;
  }

  function applyResume() {
    if (!resumePending) return;
    resumePending = false;
    const saved = store.get('resume', null);
    if (!saved || !Number.isInteger(saved.index)) return;
    index = pager(saved.index, Math.max(1, items.length));
    positionBase = Math.max(0, number(saved.position, 0));
    log.info(`resuming playlist item ${index} at ${positionBase.toFixed(0)}s`);
  }

  async function saveResume(position) {
    try {
      await store.set('resume', {
        index,
        position: Math.max(0, Math.round(position * 10) / 10),
        at: Date.now(),
      });
    } catch (error) {
      log.warn(`could not save the playback position: ${error?.message ?? error}`);
    }
  }

  function exhausted() {
    attempts += 1;
    if (attempts < cfg.maxRetries) return false;
    attempts = 0;
    return true;
  }

  function advance() {
    if (items.length === 0) return false;
    if (!cfg.repeat && index === items.length - 1) return false;
    index = pager(index + 1, items.length);
    positionBase = 0;
    lastPosition = 0;
    attempts = 0;
    startFailures = 0;
    front = null;
    title = '';
    titleAt = 0;
    return true;
  }

  // What follows the natural end of an item: the next one while autoplay is on,
  // otherwise the same video from the start. Only a real change re-reads the
  // playlist — a repeat is still the same item.
  async function afterEnd() {
    if (!autoplay) {
      positionBase = 0;
      lastPosition = 0;
      attempts = 0;
      return true;
    }
    await refreshPlaylist();
    return advance();
  }

  async function loop() {
    while (running) {
      if (items.length === 0) {
        if (!(await ensurePlaylist())) {
          phase = 'playlist failed';
          await sleep(Math.max(cfg.retryDelay, 10000));
          continue;
        }
      }

      // A step (knob) re-reads the playlist before it is applied, whether the
      // stream was running or had been paused by the idle watchdog.
      if (skip !== 0) {
        await refreshPlaylist();
        if (!running) break;
        applySkip();
      }
      applyResume();

      const item = items[index];
      phase = 'resolving';
      let url = null;
      try {
        url = await resolve(item.id);
      } catch (error) {
        if (running) {
          log.warn(`could not resolve ${item.id}: ${error?.message ?? error}`);
        }
      }
      if (!running) break;
      // A step that arrived while the item was being resolved: take it now, so
      // the knob does not start a video it is already stepping past.
      if (skip !== 0) continue;

      if (!url) {
        if (exhausted()) {
          await refreshPlaylist();
          if (!advance()) break;
        }
        await sleep(cfg.retryDelay);
        continue;
      }

      phase = 'playing';
      title = item.title;
      titleAt = Date.now();

      const before = seq;
      const result = await play(url, positionBase);
      lastPosition = result.position;
      if (!running) break;
      // The knob already marked a step; the loop top re-reads the playlist and
      // applies it.
      if (skip !== 0) continue;

      if (result.code === 0) {
        attempts = 0;
        startFailures = 0;
        if (!(await afterEnd())) break;
        continue;
      }

      // Not a single frame was written: ffmpeg could not open the stream. That
      // is a stale or refused URL, not a broken item — resolve it again and keep
      // the item, because skipping it lands a short playlist back on the video
      // the user just stepped away from.
      if (seq === before) {
        startFailures += 1;
        urlCache = null;
        log.warn(`ffmpeg could not open ${item.id} (${result.code}): ${result.stderr}`);
        phase = 'retrying';
        await sleep(Math.min(60000, cfg.retryDelay * Math.min(startFailures, 6)));
        continue;
      }

      log.warn(
        `ffmpeg stopped with ${result.code} at ${lastPosition.toFixed(0)}s: ${result.stderr}`,
      );
      // A stale or throttled URL is the usual cause: resolve again next time.
      urlCache = null;
      if (exhausted()) {
        await refreshPlaylist();
        if (!advance()) break;
        continue;
      }
      positionBase = lastPosition;
      await sleep(cfg.retryDelay);
    }

    if (phase === 'playing' && !running) phase = 'idle';
    await saveResume(lastPosition);
  }

  function startWatchdog() {
    if (watchdog) return;
    watchdog = setInterval(() => {
      if (!running) return;
      if (Date.now() - lastRender <= cfg.idleTimeout) return;
      log.info('page is not being rendered, pausing the stream');
      stop('idle');
    }, WATCHDOG_MS);
    if (watchdog.unref) watchdog.unref();
  }

  function start() {
    if (running || !cfg.playlist) return;
    running = true;
    startWatchdog();
    loop()
      .catch((error) => log.error(`stream loop failed: ${error?.message ?? error}`))
      .finally(() => {
        running = false;
      });
  }

  // Stops playback and remembers the position. The supervisor loop notices the
  // killed child and exits instead of advancing to the next item.
  function stop(reason) {
    if (!running) return;
    running = false;
    phase = reason;
    resumePending = cfg.resume;
    killChild();
    killTool();
  }

  // Called once per rendered frame: keeps the idle watchdog quiet and starts
  // the stream on the first frame the page is actually shown.
  function touch(framerate) {
    lastRender = Date.now();
    if (framerate) fps = framerate;
    if (!cfg.playlist) return;
    start();
  }

  // Stops the player so the step is not delayed by the rest of the video. A
  // fetch that is already in flight (the playlist read or a resolve) is left
  // alone: the step is applied at the next checkpoint of the loop, and killing
  // the fetch would turn the step into a failed read and a retry.
  function next() {
    if (items.length === 0) return;
    skip = 1;
    if (!running) {
      start();
      return;
    }
    killChild();
  }

  function previous() {
    if (items.length === 0) return;
    skip = -1;
    if (!running) {
      start();
      return;
    }
    killChild();
  }

  // `select`: autoplay on (playlist runs through) / off (current video repeats).
  async function toggleAutoplay() {
    autoplay = !autoplay;
    try {
      await store.set('autoplay', autoplay);
    } catch (error) {
      log.warn(`could not save autoplay: ${error?.message ?? error}`);
    }
    log.info(`autoplay ${autoplay ? 'on' : 'off'}`);
    return autoplay;
  }

  return {
    touch,
    next,
    previous,
    toggleAutoplay,
    autoplay() {
      return autoplay;
    },
    frame() {
      return front ? { imageData: front, seq, at: frameAt } : null;
    },
    status() {
      return {
        phase,
        index,
        title,
        titleAt,
        items: items.length,
        playing: Boolean(ffmpeg),
        autoplay,
        seq,
      };
    },
  };
}
