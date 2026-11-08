import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFilter,
  parsePlaylistOutput,
} from '../../pages/youtube/stream.js';

test('buildFilter crops a centred square and scales it to the panel', () => {
  const filter = buildFilter({ fps: 5, mode: 'square', focusX: 0.5 });

  assert.match(filter, /^fps=5,/);
  assert.match(filter, /crop=w='min\(iw,ih\)':h='min\(iw,ih\)'/);
  assert.match(filter, /x='\(iw-min\(iw,ih\)\)\*0\.500'/);
  assert.match(filter, /scale=64:64:flags=neighbor$/);
  assert.doesNotMatch(filter, /pad=/);
  assert.doesNotMatch(filter, /eq=/);
});

// The kernel is the one place where quality is decided: only kernels without
// overshoot are allowed, because a ringing edge is a halo on a 64px panel.
test('buildFilter refuses kernels that ring', () => {
  assert.match(
    buildFilter({ scaler: 'area' }),
    /scale=64:64:flags=area$/,
  );
  assert.match(buildFilter({ scaler: 'neighbor' }), /flags=neighbor$/);

  // Anything else — lanczos, spline, bicubic, a typo — falls back to neighbor.
  for (const scaler of ['lanczos', 'bicubic', 'spline', 'sinc', 'nonsense']) {
    assert.match(buildFilter({ scaler }), /scale=64:64:flags=neighbor$/);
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
