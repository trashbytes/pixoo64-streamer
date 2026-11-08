import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFilter,
  parsePlaylistOutput,
  reindex,
} from '../../pages/youtube/stream.js';

test('buildFilter crops a centred square and scales it to the panel', () => {
  const filter = buildFilter({ fps: 5, mode: 'square', focusX: 0.5 });

  assert.match(filter, /^fps=5,/);
  assert.match(filter, /crop=w='min\(iw,ih\)':h='min\(iw,ih\)'/);
  assert.match(filter, /x='\(iw-min\(iw,ih\)\)\*0\.500'/);
  assert.match(filter, /scale=64:64:flags=area$/);
  assert.doesNotMatch(filter, /pad=/);
  assert.doesNotMatch(filter, /eq=/);
});

// The kernel is the one place where quality is decided: only kernels without
// overshoot are allowed, because a ringing edge is a halo on a 64px panel.
test('buildFilter refuses kernels that ring', () => {
  assert.match(buildFilter({ scaler: 'neighbor' }), /flags=neighbor$/);
  assert.match(buildFilter({ scaler: 'area' }), /flags=area$/);

  // Anything else — lanczos, spline, bicubic, a typo — falls back to the box
  // average, which is the default.
  for (const scaler of ['lanczos', 'bicubic', 'spline', 'sinc', 'nonsense']) {
    assert.match(buildFilter({ scaler }), /scale=64:64:flags=area$/);
  }
});

test('buildFilter clamps the focus and switches to letterboxing', () => {
  const fit = buildFilter({ mode: 'fit', focusX: 9 });

  assert.match(fit, /force_original_aspect_ratio=decrease/);
  assert.match(fit, /pad=64:64:\(ow-iw\)\/2:\(oh-ih\)\/2:color=black/);
  assert.doesNotMatch(fit, /crop=/);

  // Out-of-range focus must never produce a crop outside the frame.
  assert.match(buildFilter({ focusX: 9 }), /\*1\.000'/);
  assert.match(buildFilter({ focusX: -3 }), /\*0\.000'/);
});

test('buildFilter adds a contrast-adaptive sharpen only when asked', () => {
  assert.doesNotMatch(buildFilter({}), /cas=/);
  assert.match(buildFilter({ sharpen: 0.3 }), /,cas=strength=0\.30/);
  // Off and nonsense stay off; the range is clamped to 0..1.
  assert.doesNotMatch(buildFilter({ sharpen: 0 }), /cas=/);
  assert.match(buildFilter({ sharpen: 9 }), /cas=strength=1\.00/);
  // Sharpening sits at panel size, before the eq, never before the downscale.
  assert.match(
    buildFilter({ sharpen: 0.3, contrast: 1.1 }),
    /scale=64:64:flags=area,cas=strength=0\.30,eq=/,
  );
});

test('parsePlaylistOutput keeps ids and titles and drops junk', () => {
  const items = parsePlaylistOutput(
    [
      '6AB0oswqo7E|||3 Hours of Endless Driving 4K Live Wallpaper',
      '',
      'not a line',
      'abcDEF12345|||',
      '  dQw4w9WgXcQ  |||  A title with | pipes  ',
    ].join('\n'),
  );

  assert.deepEqual(items, [
    {
      id: '6AB0oswqo7E',
      title: '3 Hours of Endless Driving 4K Live Wallpaper',
    },
    { id: 'abcDEF12345', title: '' },
    { id: 'dQw4w9WgXcQ', title: 'A title with | pipes' },
  ]);
});

// The page re-reads the playlist on every video change, so the index must
// follow the item that is playing, not the slot it used to occupy.
test('reindex follows the current item through a changed playlist', () => {
  const item = (id) => ({ id, title: id });
  const before = [item('a'), item('b'), item('c')];

  // A video was added in front: 'b' moved from 1 to 2.
  assert.equal(reindex(before, 1, [item('new'), ...before]), 2);
  // The playing item was removed: its successor now sits in that slot.
  assert.equal(reindex(before, 1, [item('a'), item('c')]), 1);
  // An item above the current one was removed: 'c' moved from 2 to 1.
  assert.equal(reindex(before, 2, [item('b'), item('c')]), 1);
  // The index no longer exists, so it lands on the last item.
  assert.equal(reindex(before, 2, [item('a')]), 0);
});
