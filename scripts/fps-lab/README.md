# fps-lab

Measurement rig for the panel's real frame rate. See `docs/panel-framerate.md` for
the findings; this is the tooling that produced them.

```bash
node make-ruler.mjs --fps 25 --seconds 6 --out ruler-25.gif
node measure-recording.mjs recording.mp4 --fps 25
```

`make-ruler.mjs` builds a GIF whose bar sweeps the panel once per second, so the bar's
on-screen position encodes GIF time. `measure-recording.mjs` takes a camera recording
of that ruler and reports the sweep period: `1.000 s` means the panel plays at
nominal speed, `2.000 s` means half speed.

Both are deliberately dependency-free beyond `ffmpeg`/`ffprobe`.

If you change the wrap detector or the panel-box detection, verify against ground
truth first: record a ruler GIF with `ffmpeg -i ruler.gif -vf fps=60 out.mp4` and
check that the measurement reports 1.00x. A detector that is merely plausible is how
a 5 fps clip once "measured" 8.9 fps.
