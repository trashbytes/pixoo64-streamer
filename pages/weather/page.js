import { definePage, noDataReason, drawNoData } from '#pages/page-kit.js';
import { resolution, drawBox, drawAsset, renderText, pager } from '#core/canvas.js';

// How long before the right column swaps between humidity and forecast (ms).
const DISPLAY_SWAP_MS = 10 * 1000;
// Number of forecast days shown along the bottom.
const FORECAST_COUNT = 4;

export default definePage(import.meta.url, {
  requires: 'homeassistant',

  defaults: {
    date_entity: 'sensor.date',
    time_entity: 'sensor.time',
    weather_entity: 'weather.home',
    forecast_entity: 'sensor.home_forecast',
    temp_outside_entity: 'sensor.outside_temperature',
    humidity_outside_entity: 'sensor.outside_humidity',
    temp_inside_entity: 'sensor.durchschnittstemperatur_eg',
    window_entity: 'binary_sensor.fenster_oder_tur_offen',
  },

  async setup({ store }) {
    if (store.get('display', undefined) === undefined) {
      await store.set('display', 0);
    }
  },

  async render({ frame, framerate, entities, settings, assets, store, homeassistant }) {
    const reason = noDataReason({
      homeassistant,
      entities,
      required: [
        settings.weather_entity,
        settings.forecast_entity,
        settings.temp_outside_entity,
        settings.humidity_outside_entity,
      ],
    });
    if (reason) {
      drawNoData(reason);
      return;
    }

    const frameTime = 1000 / (framerate || 5);
    const framesBetweenSwaps = DISPLAY_SWAP_MS / frameTime;
    let display = store.get('display', 0);
    if (pager(frame, framesBetweenSwaps) === 0) {
      display++;
      await store.set('display', display);
    }

    drawBox({
      x: 0,
      y: 0,
      width: resolution.x,
      height: resolution.y,
      fillStyle: 'rgba(0,0,0,0.8)',
    });

    const date = new Date(entities[settings.date_entity]?.state);
    const day = date.toLocaleDateString('de-DE', { day: 'numeric' });
    const weekday = date.toLocaleDateString('de-DE', { weekday: 'short' });
    renderText({
      text: weekday + ':' + day,
      x: 2,
      y: 2,
      align: 'left',
      shadow: 'rgba(0,0,0,0.5)',
    });

    const averageTempInside = Math.round(entities[settings.temp_inside_entity]?.state);
    const tempOutside = Math.round(entities[settings.temp_outside_entity]?.state);

    // The window entity is optional: a missing one just means no window icon.
    const windowState = entities[settings.window_entity]?.state;
    if (windowState == 'on') {
      drawAsset(assets['window-open.png'], resolution.x / 2 - 2, 1);
    } else if (windowState !== undefined && windowState !== null && windowState !== '') {
      drawAsset(assets['window-closed.png'], resolution.x / 2 - 2, 2);
    }

    if (averageTempInside > tempOutside) {
      drawAsset(assets['snowflake.png'], resolution.x / 2 - 6, 5);
    } else {
      drawAsset(assets['fire.png'], resolution.x / 2 - 6, 4);
    }

    const time = entities[settings.time_entity]?.state;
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

    drawAsset(assets[entities[settings.weather_entity]?.state + '.png'], 1, 8);

    renderText({
      text: tempOutside + '°',
      x: resolution.x / 2 + 2,
      y: 12,
      align: 'center',
      size: 16,
      shadow: 'rgba(0,0,0,0.5)',
    });

    const humidity = Math.round(entities[settings.humidity_outside_entity]?.state);
    const forecast_list =
      entities[settings.forecast_entity]?.attributes?.forecast_list || [];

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
        const forecast_date = new Date(forecast_list[f].datetime);
        const forecastWeekday = forecast_date.toLocaleDateString('de-DE', {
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
  },
});
