import { definePage } from '#pages/page-kit.js';
import { resolution, context, drawBox, drawAsset, renderText } from '#core/canvas.js';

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

export default definePage(import.meta.url, {
  requires: 'homeassistant',

  defaults: {
    date_entity: 'sensor.date',
    time_entity: 'sensor.time',
  },

  async setup({ store }) {
    if (store.get('watchface', undefined) === undefined) {
      await store.set('watchface', 0);
    }
  },

  async render({ action, entities, settings, assets, store }) {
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

    switch (view) {
      case 0: {
        const date = new Date(entities[settings.date_entity]?.state);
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

        const time = entities[settings.time_entity]?.state;
        renderText({
          text: time,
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

        const time = entities[settings.time_entity]?.state || ':';
        const hours = time.split(':')[0];
        const minutes = time.split(':')[1];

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
        const time = entities[settings.time_entity]?.state || ':';
        const hours = parseInt(time.split(':')[0]);
        const minutes = parseInt(time.split(':')[1]);
        const seconds = parseInt(time.split(':')[2]) || 0;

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
