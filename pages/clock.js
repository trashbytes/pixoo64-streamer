import {
  resolution,
  context,
  drawBox,
  drawAsset,
  renderText,
  pager,
  assets,
} from '../renderer.js';
import { db, state } from '../state.js';

// ---- adjust these to match your Home Assistant setup ----
const ENTITY_DATE = 'sensor.date';
const ENTITY_TIME = 'sensor.time';
// ---------------------------------------------------------

export const framerate = 5;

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

export function render(frame, action) {
  const entities = state.entities;
  if (action == 'left') {
    db.update((data) => {
      data.watchface--;
    });
  }
  if (action == 'right') {
    db.update((data) => {
      data.watchface++;
    });
  }
  var view = pager(db.data.watchface, 3);

  switch (view) {
    case 0:
      var date = new Date(entities[ENTITY_DATE]?.state);

      var day = date.toLocaleDateString('de-DE', { day: 'numeric' });
      var weekday = date.toLocaleDateString('de-DE', { weekday: 'short' });
      renderText({
        text: weekday + ':' + day,
        x: 2,
        y: 2,
        align: 'left',
        size: 6,
        background: 'rgba(0,0,0,0.6)',
      });

      var time = entities[ENTITY_TIME]?.state;
      renderText({
        text: time,
        x: resolution.x - 2,
        y: 2,
        align: 'right',
        size: 6,
        background: 'rgba(0,0,0,0.6)',
      });
      break;

    case 1:
      drawBox({
        x: 0,
        y: 0,
        width: resolution.x,
        height: resolution.y,
        fillStyle: 'rgba(0,0,0,0.3)',
      });

      var time = entities[ENTITY_TIME]?.state || ':';
      var hours = time.split(':')[0];
      var minutes = time.split(':')[1];

      drawAsset(
        assets['number-' + hours[0] + '-black.png'],
        14,
        6 + 1,
        null,
        0.5,
      );
      drawAsset(assets['number-' + hours[0] + '.png'], 14, 6);
      drawAsset(
        assets['number-' + hours[1] + '-black.png'],
        34,
        6 + 1,
        null,
        0.5,
      );
      drawAsset(assets['number-' + hours[1] + '.png'], 34, 6);

      drawAsset(
        assets['number-' + minutes[0] + '-black.png'],
        14,
        34 + 1,
        null,
        0.5,
      );
      drawAsset(assets['number-' + minutes[0] + '.png'], 14, 34);
      drawAsset(
        assets['number-' + minutes[1] + '-black.png'],
        34,
        34 + 1,
        null,
        0.5,
      );
      drawAsset(assets['number-' + minutes[1] + '.png'], 34, 34);

      break;
    case 2:
      drawBox({
        x: 0,
        y: 0,
        width: resolution.x,
        height: resolution.y,
        fillStyle: 'rgba(0,0,0,0.3)',
      });
      var time = entities[ENTITY_TIME]?.state || ':';
      var hours = parseInt(time.split(':')[0]);
      var minutes = parseInt(time.split(':')[1]);
      var seconds = parseInt(time.split(':')[2]) || 0;

      [12, 3, 6, 9].forEach((hour) => {
        var angle = (hour % 12) * (Math.PI / 6);
        drawHand(angle - Math.PI / 2, 4, 2, 'rgba(0,0,0,0.5)', 26, 1);
        drawHand(angle - Math.PI / 2, 4, 2, '#fff', 26);
      });
      [1, 2, 4, 5, 7, 8, 10, 11].forEach((hour) => {
        var angle = (hour % 12) * (Math.PI / 6);
        drawHand(angle - Math.PI / 2, 2, 2, 'rgba(0,0,0,0.5)', 27, 1);
        drawHand(angle - Math.PI / 2, 2, 2, '#fff', 27);
      });

      var h = ((hours % 12) + minutes / 60) * (Math.PI / 6);
      var m = (minutes + seconds / 60) * (Math.PI / 30);

      drawHand(h - Math.PI / 2, 14, 2, 'rgba(0,0,0,0.5)', 0, 1);
      drawHand(h - Math.PI / 2, 14, 2, '#fff', 0);
      drawHand(m - Math.PI / 2, 22, 2, 'rgba(0,0,0,0.5)', 0, 1);
      drawHand(m - Math.PI / 2, 22, 2, '#fff', 0);
      break;
  }
}
