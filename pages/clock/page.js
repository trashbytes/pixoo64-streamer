import { definePage, noDataReason, drawNoData } from '#pages/page-kit.js';
import { resolution, context, drawBox, drawAsset, renderText } from '#core/canvas.js';
import { readTime } from '#core/time.js';

function drawHand(
  angle = 0,
  length = 10,
  width = 3,
  color = '#fff',
  offset = 0,
  shadow = 0,
) {
  const startX = resolution.x / 2 + Math.cos(angle) * offset;
  const startY = resolution.y / 2 + Math.sin(angle) * offset;
  const endX = resolution.x / 2 + Math.cos(angle) * (length + offset);
  const endY = resolution.y / 2 + Math.sin(angle) * (length + offset);

  context.lineWidth = width;
  context.lineCap = 'butt';
  context.strokeStyle = color;
  context.beginPath();
  context.moveTo(startX, startY + shadow);
  context.lineTo(endX, endY + shadow);
  context.stroke();
  context.filter = 'none';
}

// Hours and minutes for the text faces. `readTime()` returns `time` as
// HH:MM:SS, but a face that is a minute wide has no room for seconds - and with
// the homeassistant time source they would always read :00, because sensor.time
// has no seconds to begin with.
function hhmm(hours, minutes) {
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export default definePage(import.meta.url, {
  // The shipped default (`time_source: system`) needs no Home Assistant, so this
  // page does not declare `requires: 'homeassistant'`. A user who sets
  // `time_source: homeassistant` accepts that the clock then needs HA and will
  // render nothing while the entities are missing.

  defaults: {
    time_source: 'system',
    timezone: '',
    date_entity: 'sensor.date',
    time_entity: 'sensor.time',
  },

  async setup({ store }) {
    if (store.get('watchface', undefined) === undefined) {
      await store.set('watchface', 0);
    }
  },

  async render({ action, entities, settings, assets, store, homeassistant }) {
    let watchface = store.get('watchface', 0);
    if (action === 'left') {
      watchface--;
      await store.set('watchface', watchface);
    }
    if (action === 'right') {
      watchface++;
      await store.set('watchface', watchface);
    }
    const view = ((watchface % 3) + 3) % 3;

    // Only the homeassistant time source depends on entities. readTime()
    // returning null is exactly the "no data" condition, so reuse it instead of
    // duplicating the entity check. The system source needs nothing.
    const now = readTime({ settings, entities });
    if (!now) {
      if ((settings.time_source ?? 'system') === 'homeassistant') {
        drawNoData(
          noDataReason({
            homeassistant,
            entities,
            required: [settings.time_entity, settings.date_entity],
          }) ?? { kind: 'offline' },
        );
      }
      return;
    }

    switch (view) {
      case 0: {
        const date = new Date(now.date);
        const day = date.toLocaleDateString('de-DE', { day: 'numeric' });
        const weekday = date.toLocaleDateString('de-DE', { weekday: 'short' });
        renderText({
          text: weekday + ':' + day,
          x: 2,
          y: 2,
          align: 'left',
          size: 6,
          background: 'rgba(0,0,0,0.6)',
        });

        renderText({
          text: hhmm(now.hours, now.minutes),
          x: resolution.x - 2,
          y: 2,
          align: 'right',
          size: 6,
          background: 'rgba(0,0,0,0.6)',
        });
        break;
      }

      case 1: {
        drawBox({
          x: 0,
          y: 0,
          width: resolution.x,
          height: resolution.y,
          fillStyle: 'rgba(0,0,0,0.3)',
        });

        const hours = String(now.hours).padStart(2, '0');
        const minutes = String(now.minutes).padStart(2, '0');

        drawAsset(assets['number-' + hours[0] + '-black.png'], 14, 6 + 1, null, 0.5);
        drawAsset(assets['number-' + hours[0] + '.png'], 14, 6);
        drawAsset(assets['number-' + hours[1] + '-black.png'], 34, 6 + 1, null, 0.5);
        drawAsset(assets['number-' + hours[1] + '.png'], 34, 6);
        drawAsset(assets['number-' + minutes[0] + '-black.png'], 14, 34 + 1, null, 0.5);
        drawAsset(assets['number-' + minutes[0] + '.png'], 14, 34);
        drawAsset(assets['number-' + minutes[1] + '-black.png'], 34, 34 + 1, null, 0.5);
        drawAsset(assets['number-' + minutes[1] + '.png'], 34, 34);
        break;
      }

      case 2: {
        drawBox({
          x: 0,
          y: 0,
          width: resolution.x,
          height: resolution.y,
          fillStyle: 'rgba(0,0,0,0.3)',
        });
        const hours = now.hours;
        const minutes = now.minutes;
        const seconds = now.seconds;

        [12, 3, 6, 9].forEach((hour) => {
          const angle = (hour % 12) * (Math.PI / 6);
          drawHand(angle - Math.PI / 2, 4, 2, 'rgba(0,0,0,0.5)', 26, 1);
          drawHand(angle - Math.PI / 2, 4, 2, '#fff', 26);
        });
        [1, 2, 4, 5, 7, 8, 10, 11].forEach((hour) => {
          const angle = (hour % 12) * (Math.PI / 6);
          drawHand(angle - Math.PI / 2, 2, 2, 'rgba(0,0,0,0.5)', 27, 1);
          drawHand(angle - Math.PI / 2, 2, 2, '#fff', 27);
        });

        const h = ((hours % 12) + minutes / 60) * (Math.PI / 6);
        const m = (minutes + seconds / 60) * (Math.PI / 30);

        drawHand(h - Math.PI / 2, 14, 2, 'rgba(0,0,0,0.5)', 0, 1);
        drawHand(h - Math.PI / 2, 14, 2, '#fff', 0);
        drawHand(m - Math.PI / 2, 22, 2, 'rgba(0,0,0,0.5)', 0, 1);
        drawHand(m - Math.PI / 2, 22, 2, '#fff', 0);
        break;
      }
    }
  },
});
