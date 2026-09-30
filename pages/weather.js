import {
  resolution,
  drawBox,
  drawAsset,
  renderText,
  pager,
  assets,
} from '../renderer.js';
import { state } from '../state.js';

// ---- adjust these to match your Home Assistant setup ----
const ENTITY_DATE = 'sensor.date';
const ENTITY_TIME = 'sensor.time';
const ENTITY_WEATHER = 'weather.home';
const ENTITY_FORECAST = 'sensor.home_forecast';
const ENTITY_TEMP_OUTSIDE = 'sensor.outside_temperature';
const ENTITY_HUMIDITY_OUTSIDE = 'sensor.outside_humidity';
const ENTITY_TEMP_INSIDE = 'sensor.durchschnittstemperatur_eg';
const ENTITY_WINDOW = 'binary_sensor.fenster_oder_tur_offen';
// ---------------------------------------------------------

export const framerate = 5;

// How long before the right column swaps between humidity and forecast (ms).
const DISPLAY_SWAP_MS = 10 * 1000;
// Number of forecast days shown along the bottom.
const FORECAST_COUNT = 4;

let display = 0;

export function render(frame) {
  const entities = state.entities;
  var frameTime = 1000 / framerate;

  var framesBetweenSwaps = DISPLAY_SWAP_MS / frameTime;
  if (pager(frame, framesBetweenSwaps) == 0) {
    display++;
  }

  drawBox({
    x: 0,
    y: 0,
    width: resolution.x,
    height: resolution.y,
    fillStyle: 'rgba(0,0,0,0.8)',
  });

  var date = new Date(entities[ENTITY_DATE]?.state);

  var day = date.toLocaleDateString('de-DE', { day: 'numeric' });
  var weekday = date.toLocaleDateString('de-DE', { weekday: 'short' });
  renderText({
    text: weekday + ':' + day,
    x: 2,
    y: 2,
    align: 'left',
    shadow: 'rgba(0,0,0,0.5)',
  });

  var averageTempInside = Math.round(entities[ENTITY_TEMP_INSIDE]?.state);
  var tempOutside = Math.round(entities[ENTITY_TEMP_OUTSIDE]?.state);

  if (entities[ENTITY_WINDOW]?.state == 'on') {
    drawAsset(assets['window-open.png'], resolution.x / 2 - 2, 1);
  } else {
    drawAsset(assets['window-closed.png'], resolution.x / 2 - 2, 2);
  }

  if (averageTempInside > tempOutside) {
    drawAsset(assets['snowflake.png'], resolution.x / 2 - 6, 5);
  } else {
    drawAsset(assets['fire.png'], resolution.x / 2 - 6, 4);
  }

  var time = entities[ENTITY_TIME]?.state;
  renderText({
    text: time,
    x: resolution.x - 2,
    y: 2,
    align: 'right',
    size: 6,
    shadow: 'rgba(0,0,0,0.5)',
  });

  drawBox({
    x: 2,
    y: 10,
    width: resolution.x - 4,
    height: 1,
    fillStyle: '#444',
  });

  drawAsset(assets[entities[ENTITY_WEATHER]?.state + '.png'], 1, 8);

  var temperature = tempOutside + '°';
  renderText({
    text: temperature,
    x: resolution.x / 2 + 2,
    y: 12,
    align: 'center',
    size: 16,
    shadow: 'rgba(0,0,0,0.5)',
  });

  var humidity = Math.round(entities[ENTITY_HUMIDITY_OUTSIDE]?.state);

  var forecast_list =
    entities[ENTITY_FORECAST]?.attributes?.forecast_list || [];

  if ((pager(display, 2) == 0) == 0) {
    renderText({
      text: humidity,
      x: resolution.x - 9,
      y: 14,
      align: 'center',
      size: 6,
      color: '#999',
      shadow: 'rgba(0,0,0,0.5)',
    });

    renderText({
      text: '%',
      x: resolution.x - 9,
      y: 21,
      align: 'center',
      size: 6,
      color: '#999',
      shadow: 'rgba(0,0,0,0.5)',
    });
  } else {
    renderText({
      text: String(Math.round(forecast_list[0]?.temperature)) + '°',
      x: resolution.x - 9,
      y: 14,
      align: 'center',
      size: 6,
      color: '#bbb',
      shadow: 'rgba(0,0,0,0.5)',
    });

    renderText({
      text: String(Math.round(forecast_list[0]?.templow)) + '°',
      x: resolution.x - 9,
      y: 21,
      align: 'center',
      size: 6,
      color: '#999',
      shadow: 'rgba(0,0,0,0.5)',
    });
  }

  drawBox({
    x: 2,
    y: 31,
    width: resolution.x - 4,
    height: 1,
    fillStyle: '#444',
  });

  for (let f = 1; f <= FORECAST_COUNT; f++) {
    if (forecast_list[f]) {
      var forecast_date = new Date(forecast_list[f].datetime);
      var forecastWeekday = forecast_date.toLocaleDateString('de-DE', {
        weekday: 'short',
      });
      drawAsset(
        assets[forecast_list[f].condition + '-mini.png'],
        Math.round(
          (resolution.x / FORECAST_COUNT) * f -
            resolution.x / (FORECAST_COUNT * 2),
        ) - 8,
        32,
      );
      renderText({
        text: String(Math.round(forecast_list[f].temperature)) + '°',
        x: Math.round(
          (resolution.x / FORECAST_COUNT) * f -
            resolution.x / (FORECAST_COUNT * 2),
        ),
        y: 48,
        align: 'center',
        size: 6,
        color: '#bbb',
        shadow: 'rgba(0,0,0,0.5)',
      });

      renderText({
        text:
          (pager(display, 2) == 0) == 0
            ? forecastWeekday
            : String(Math.round(forecast_list[f].templow)) + '°',
        x: Math.round(
          (resolution.x / FORECAST_COUNT) * f -
            resolution.x / (FORECAST_COUNT * 2),
        ),
        y: 55,
        align: 'center',
        size: 6,
        color: '#999',
        shadow: 'rgba(0,0,0,0.5)',
      });
    }
  }
}
