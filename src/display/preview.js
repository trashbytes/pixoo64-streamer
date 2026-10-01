// Preview bus: every rendered frame is emitted here and forwarded to browser
// WebSocket clients by src/server. Kept separate from the hardware driver so
// the preview works with no Pixoo attached.

import { EventEmitter } from 'events';

export const streamBus = new EventEmitter();
