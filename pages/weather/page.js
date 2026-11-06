import { definePage, noDataReason, drawNoData } from '#pages/page-kit.js';
import { resolution, drawBox, drawAsset, drawText, renderText, pager } from '#core/canvas.js';
import { RAIN_THRESHOLD, readNowcast, headline } from './rain.js';

// How long before the right column swaps between humidity and forecast (ms).
const DISPLAY_SWAP_MS = 10 * 1000;
// Number of forecast days shown along the bottom.
const FORECAST_COUNT = 4;

// The two views of the bottom strip.
const VIEWS = ['days', 'rain'];
const VIEW_DAYS = 0;

const RAIN_BUCKET_COUNT = 12;
const RAIN_BAR_WIDTH = 4;
const RAIN_BAR_STEP = 5;
const RAIN_BAR_BOTTOM = 58;
const RAIN_BAR_HEIGHT = 20;
const RAIN_BASELINE_Y = 59;

// Settings arrive as YAML scalars; anything that is not a usable number falls
// back so a typo can never produce a NaN duration.
function seconds(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

// renderText() recomputes the wrap width for centred text, and its centre
// branch sizes that width from the x coordinate — so a long single line breaks
// into fragments. Header and label lines must never wrap, so measure them and
// draw them left-aligned at the true centre.
function drawCentredLine({ text, y, color, shadow = 'rgba(0,0,0,0.5)' }) {
  const width = Math.round(drawText({ mode: 'measure', text, size: 6 }).width);
  const x = Math.round((resolution.x - width) / 2);
  if (shadow) drawText({ text, x, y: y + 7, size: 6, color: shadow });
  drawText({ text, x, y: y + 6, size: 6, color });
}

function rainBarColor(mm, index) {
  if (index === 0) return '#ffffff';
  if (mm < 0.5) return '#2b5f8f';
  if (mm < 2) return '#4aa3ff';
  return '#bfe6ff';
}

function drawRainView(nowcast) {
  if (nowcast) {
    const wet = nowcast.points.some((point) => point.mm >= RAIN_THRESHOLD);
    renderText({
      text: wet ? 'REGEN' : 'TROCKEN',
      x: 2,
      y: 32,
      align: 'left',
      size: 6,
      color: wet ? '#7fd3ff' : '#888',
    });
    renderText({
      text: '2H',
      x: 62,
      y: 32,
      align: 'right',
      size: 6,
      color: '#555',
    });

    const peak = Math.max(...nowcast.buckets);
    const scale = Math.max(0.5, peak);
    for (let i = 0; i < RAIN_BUCKET_COUNT; i++) {
      const mm = nowcast.buckets[i];
      if (!(mm >= RAIN_THRESHOLD)) continue;
      const height = Math.max(1, Math.round(Math.sqrt(mm / scale) * RAIN_BAR_HEIGHT));
      drawBox({
        x: 2 + i * RAIN_BAR_STEP,
        y: RAIN_BAR_BOTTOM - height + 1,
        width: RAIN_BAR_WIDTH,
        height,
        fillStyle: rainBarColor(mm, i),
      });
    }
  } else {
    drawCentredLine({ text: 'KEIN RADAR', y: 32, color: '#888', shadow: false });
  }

  drawBox({
    x: 2,
    y: RAIN_BASELINE_Y,
    width: resolution.x - 4,
    height: 1,
    fillStyle: '#333',
  });
}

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
    radar_entity: 'sensor.home_radar_precipitation_now',
    timezone: 'Europe/Berlin',
    strip_view: 'days',
    strip_rotation: true,
    strip_seconds: 12,
    rain_alert: true,
    rain_alert_show: 4,
    rain_alert_hide: 8,
  },

  async setup({ store }) {
    if (store.get('display', undefined) === undefined) {
      await store.set('display', 0);
    }
  },

  async render({
    frame,
    action,
    framerate,
    entities,
    settings,
    assets,
    store,
    homeassistant,
  }) {
    const on = (value, fallback) =>
      value === undefined || value === null ? fallback : value;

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

    // Strip view state: rotation advances on a timer, `select` on demand.
    const rotation = on(settings.strip_rotation, true);
    const stripSeconds = Math.max(1, seconds(settings.strip_seconds, 12));
    // The stored view survives a restart, so `strip_view` only seeds the first
    // run. `frame` restarts at 0 with the process, so a stored frame from a
    // previous run must never hold the countdown back.
    let stripView =
      store.get('stripView', undefined) ??
      Math.max(0, VIEWS.indexOf(settings.strip_view ?? 'days'));
    stripView = pager(stripView, VIEWS.length);
    let stripFrame = Math.min(Number(store.get('stripFrame', frame)) || 0, frame);
    const framesPerView = stripSeconds * (framerate || 5);
    if (rotation && frame - stripFrame >= framesPerView) {
      stripView = pager(stripView + 1, VIEWS.length);
      stripFrame = frame;
      await store.set('stripView', stripView);
      await store.set('stripFrame', stripFrame);
    }
    if (action === 'select') {
      stripView = pager(stripView + 1, VIEWS.length);
      stripFrame = frame;
      await store.set('stripView', stripView);
      await store.set('stripFrame', stripFrame);
    }

    // The header alternately shows the rain line while rain is near.
    const nowcast = readNowcast(entities[settings.radar_entity]);
    const rainLine = on(settings.rain_alert, true)
      ? headline(nowcast, settings.timezone)
      : null;
    let rainPhase = false;
    if (rainLine) {
      const show = seconds(settings.rain_alert_show, 4);
      const hide = seconds(settings.rain_alert_hide, 8);
      const cycle = show + hide;
      const framesPerSecond = framerate || 5;
      rainPhase =
        cycle > 0 &&
        frame % Math.round(cycle * framesPerSecond) < Math.round(show * framesPerSecond);
    }

    const averageTempInside = Math.round(entities[settings.temp_inside_entity]?.state);
    const tempOutside = Math.round(entities[settings.temp_outside_entity]?.state);

    if (rainPhase) {
      drawCentredLine({ text: rainLine, y: 2, color: '#bfe6ff' });
    } else {
      renderText({
        text: weekday + ':' + day,
        x: 2,
        y: 2,
        align: 'left',
        shadow: 'rgba(0,0,0,0.5)',
      });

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
    }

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

    if (stripView === VIEW_DAYS) {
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
    } else {
      drawRainView(nowcast);
    }
  },
});
