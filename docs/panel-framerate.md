# Panel frame rate: what the device can do, and how it was measured

Everything here was measured against the physical Pixoo64 at `192.168.1.50` on
2026-11-25, by recording the panel with a phone camera (RTSP) while known test
animations played. No number in this document is an estimate or a quote from
Divoom's documentation.

## The short version

| Path | Measured ceiling |
| --- | --- |
| One `Draw/SendHttpGif` POST per frame (the default, `mode: frames`) | **~7 fps** |
| The panel playing a GIF it fetched itself (`mode: gif`) | **~29 fps rendered**, clean up to **25–28 fps** |

The 5 fps that used to be assumed is not a device limit at all. It was the render
loop's own frame time, chosen because per-frame pushes could not keep up.

## Why per-frame pushes cannot exceed ~7 fps

Sending one frame costs one HTTP request with a 12 KB base64 payload. Measured:

| Request | p50 latency |
| --- | --- |
| tiny command, no payload | 40 ms |
| 4 KB payload | 85 ms |
| 8 KB payload | 121 ms |
| 16 KB payload (a real frame) | 159 ms |

The payload dominates: the device's HTTP stack spends the time receiving and
decoding, not round-tripping. **Concurrency does not help** — the device serialises:

| Concurrent POSTs | Upload rate |
| --- | --- |
| 1 | 7.7 fps |
| 2 | 7.5 fps |
| 4 | 7.7 fps |
| 8 | 5.5 fps (worse) |
| 16 | connection timeouts |

So ~7 fps is a wall for *this* transport, not for the display.

Practical consequences that were tried and do not work around it:

- **Upload a multi-frame animation and let the device play it.** The API accepts
  `PicNum` up to ~80 (100+ is rejected with `illegal json`), but 40 frames at 25 fps
  play for 1.6 s while the upload takes 5.7 s. The upload is 3.5× slower than
  playback, so it can never be kept ahead. A 200-frame upload took 38 s and produced
  78 errors, after which the device stopped answering for a while.
- **Prewarm the next animation while the current one plays.** This works (a second
  animation uploaded during playback, 0 errors) but does not solve the rate problem,
  because the upload is still slower than playback.
- There is **no read-back**: `Device/GetScreenPic`, `Draw/GetScreenPic`,
  `Device/GetScreenShot` and friends all answer `Request data illegal json`. The
  undocumented realtime channels (`Draw/Sync`, `Draw/SetSpeedMode`, `Draw/SendLocal`,
  `Draw/SendRealTimeEQ`) are rejected the same way. Screen content can only be
  observed with a camera.

## The working path: let the device decode

`Device/PlayTFGif` with `FileType: 2` takes a **URL**. The device fetches it once
(`User-Agent: ESP32 HTTP Client/1.0`), keeps it in memory and plays it on its own
clock. Measured with a bar-sweep ruler and camera recordings:

| Property | Result |
| --- | --- |
| 20 / 25 / 28 fps animation | plays at **1.00x** nominal |
| 120 s continuous play | 105 loops, wrap intervals **0.97–1.07 s**, no drift |
| Loop seam | clean: no extra frame, no stall at the wrap |
| Switch between animations | acknowledged in **~50 ms**, **no black frame** between them |
| Delay between switches | no failures down to 400 ms spacing |
| Frames actually shown | 25 fps → 104 %, 30 fps → 93 %, 40 fps → 73 %, 50 fps → 58 % |

That last row is the real ceiling: the panel renders **~29 distinct frames per
second** and silently drops the rest. Above ~28 fps the playback *speed* stays
correct but frames are lost, which is the opposite of smooth. Keep authored
animations at 25–28 fps.

**Per-frame GIF delays are honoured.** A ruler GIF with alternating 40 ms and
200 ms delays produced alternating 17 ms and 183 ms holds on screen. So a GIF plays
at the rate it was authored at, instead of being re-timed to whatever the app would
have used — which is why the app now hands over the original file unchanged.

## The trade-off, and why it is per page

On the native path the **device** draws the frames, so nothing can be composited on
top: no clock over a video, no text over an animation. That is why the mode is a
per-page setting (`settings.panel: gif`) rather than global. Pages that draw
themselves (clock, weather, temps, maze, youtube) keep per-frame pushes.

`maze` stays at 5 fps deliberately: it is a per-pixel raycaster whose motion is
tuned in whole frames, and it shares the panel's frame budget with whatever page is
active.

## Tooling

`scripts/fps-lab/` holds the measurement rig, so these numbers can be re-derived
after a firmware update:

```bash
# 1. a ruler: a bar sweeps the panel once per second, so position encodes GIF time
node scripts/fps-lab/make-ruler.mjs --fps 25 --seconds 6 --out ruler-25.gif

# 2. play it (in gif mode it is enough to drop it into pages/gifs/assets/backgrounds/
#    and select it; or hand it over directly)
curl -X POST http://<panel-ip>/post -H 'Content-Type: application/json' \
  -d '{"Command":"Device/PlayTFGif","FileType":2,"FileName":"http://<host>:<port>/panel/<name>.gif"}'

# 3. record the panel with a phone (RTSP), then measure
ffmpeg -rtsp_transport tcp -i rtsp://<phone>:8554/ -t 12 -vf fps=60 recording.mp4
node scripts/fps-lab/measure-recording.mjs recording.mp4 --fps 25
```

A correct measurement prints `period 1.000 s => plays at 1.00x nominal`. Validated
against ground truth: rulers at 5, 25 and 50 fps are all read back as 1.00x, from
30 fps and 60 fps recordings alike.

### Measurement pitfalls that cost real time

- **Counting distinct bar positions is not reliable.** A centroid drifts between
  capture frames, so a 5 fps GIF once measured 8.9 "fps".
- **Fitting a slope across whole sweeps is biased low.** The frames at each wrap
  contain a teleport; including them reported 0.92x on a correct 1.00x clip.
- **Requiring adjacent frames for a wrap finds none.** Video compression dims a bar
  sitting at the panel edge, so the frame before the wrap can be unmeasurable. The
  wrap detector must compare the last *measurable* position with the next one.
- **`ffprobe` reports an empty frame delay for these GIFs.** Its `duration` is then
  derived from the frame rate, not from the delays the device obeys. To know a GIF's
  true timing, parse its Graphic Control Extensions (`gif-delays`-style byte walk) —
  one real background turned out to be 59 frames at 200 ms plus one at 10 ms.
- **A phone in slow motion helps for fast content**, but is not required: the sweep
  period is measured in wall-clock seconds, so a 30 fps recording is enough as long
  as the capture rate is well above the panel's.

## What would change this

- A firmware update could raise or lower the ~29 fps rendering ceiling or the ~7 fps
  request cost; re-run the rig above rather than trusting this page.
- A faster transport (if Divoom ever exposes a binary/realtime socket on the local
  API) would remove the 7 fps wall for *interactive* pages, which is the one thing
  the native path cannot do.
