import { definePage, noDataReason, drawNoData } from '#pages/page-kit.js';
import {
  resolution,
  drawBox,
  drawAssetWithShadow,
  drawText,
  renderText,
  pager,
} from '#core/canvas.js';
import { drawNanofont, measureNanofont } from '#core/nanofont3x4.js';
// Chart data readers, commented out with the charts.
/*
import { RAIN_THRESHOLD, readNowcast, timingLabel } from './rain.js';
import { readHourly, range } from './temp.js';
import { formatHour } from './time.js';
*/
import { toast } from '#core/toast.js';

// How long before the right column swaps between humidity and forecast (ms).
const DISPLAY_SWAP_MS = 10 * 1000;
// Number of forecast days shown along the bottom.
const FORECAST_COUNT = 4;

// Bottom row: lock on the left, fixed 0-100% 3 px bar (divider-colored track,
// green charge fill), range number right-aligned in the 3x4 nanofont. 41 px
// leaves room for a 3-digit range without unit (e.g. 555) plus gaps around
// the 5 px lock.
const CAR_LINE_Y = 59;
const CAR_LINE_HEIGHT = 3;
const CAR_TEXT_RIGHT = 62;
const CAR_BAR_X = 9;
const CAR_LINE_WIDTH = 41;
const CAR_LOCK_X = 2;
const CAR_LOCK_Y = 57;
const CAR_GREEN = '#00e436';
const DIVIDER_COLOR = '#444';

// The condition arrives from the integration's hourly report, so its day/night
// phase lags the real sun: at dusk "sunny" is still current and at dawn
// "clear-night" still says night. The big icon therefore follows the sun's
// position instead — a sun at night becomes the moon and a night icon in
// daylight becomes the sun. Conditions without a sun (cloud, rain, snow, fog)
// are drawn as they arrive; "partlycloudy" is the only one with a night variant.
const NIGHT_ICON = { sunny: 'clear-night', partlycloudy: 'partlycloudy-night' };
const DAY_ICON = { 'clear-night': 'sunny' };

// `sun.sun` is subscribed like every other entity; the setting only names it.
// Without that entity the condition's own phase is the fallback.
function isNight({ entities, settings }) {
  const sun = entities[settings.sun_entity]?.state;
  if (sun === 'below_horizon') return true;
  if (sun === 'above_horizon') return false;
  return entities[settings.weather_entity]?.state === 'clear-night';
}

// Falls back to the unmapped condition when the night variant is missing, so a
// stale asset set never leaves the icon slot empty.
function conditionAsset({ assets, condition, night }) {
  const state = typeof condition === 'string' ? condition : '';
  const mapped = night ? NIGHT_ICON[state] : DAY_ICON[state];
  const name = mapped && assets[mapped + '.png'] ? mapped : state;
  return assets[name + '.png'];
}

// The views of the bottom strip. Only the forecast for the next days is live:
// the two charts are switched off (see the block further down), so stepping the
// strip has nothing to step to. The full list is kept for the comeback.
const VIEWS = ['days']; // ['days', 'rain', 'temp']
// The toast label per view, in the same order.
const VIEW_LABELS = ['Days']; // ['Days', 'Rain', 'Temp']
const VIEW_DAYS = 0;
// const VIEW_RAIN = 1;

// Chart geometry and colours. Commented out with the charts.
/*
const RAIN_BUCKET_COUNT = 12;
const RAIN_BAR_WIDTH = 4;
const RAIN_BAR_STEP = 5;
const RAIN_PLOT_BOTTOM = 56;
const RAIN_PLOT_HEIGHT = 14;
const RAIN_BASELINE_Y = 57;
const RAIN_LEGEND_BASELINE = 63;

// The temperature curve keeps the two rows below the plot for its legend, so it
// plots a pixel higher than the bars and draws no baseline of its own — the
// legend row is the bottom edge.
const TEMP_PLOT_BOTTOM = 57;
const TEMP_PLOT_HEIGHT = 19;
const TEMP_LEGEND_BASELINE = 63;
*/

// Settings arrive as YAML scalars; anything that is not a usable number falls
// back so a typo can never produce a NaN duration.
function seconds(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

// Entity states are strings and a missing or unavailable one must not turn
// into 0 (Number('') is 0), so unreadable values come back as null.
function entityNumber(entity) {
  const state = entity?.state;
  if (state === undefined || state === null || state === '') return null;
  if (state === 'unknown' || state === 'unavailable') return null;
  const value = Number(state);
  return Number.isFinite(value) ? value : null;
}

// Centered nanofont text; the degree sign (not in the 3x4 ASCII set) is drawn
// as a single superscript pixel.
function drawNanoCentered({ text, x, y, color }) {
  const hasDegree = text.endsWith('°');
  const body = hasDegree ? text.slice(0, -1) : text;
  const bodyWidth = measureNanofont(body);
  const totalWidth = bodyWidth + (hasDegree ? 2 : 0);
  const startX = x - Math.round(totalWidth / 2);
  drawNanofont({ text: body, x: startX, y, color });
  if (hasDegree) {
    drawBox({ x: startX + bodyWidth + 1, y, width: 1, height: 1, fillStyle: color });
  }
}

// The two strip charts (12 h rain nowcast and 12 h temperature curve)
// are switched off at the request of the household. The code is kept
// verbatim: delete this marker pair to bring both views back (and the
// two entries in VIEWS/VIEW_LABELS plus the branches in render()).
/*
// renderText() recomputes the wrap width for centred text, and its centre
// branch sizes that width from the x coordinate — so a long single line breaks
// into fragments. Header and label lines must never wrap, so measure them and
// draw them left-aligned at the true centre.
function drawCentredLine({ text, y, color, shadow = 'rgba(0,0,0,0.25)' }) {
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

function temperatureColor(value) {
  if (value < 0) return '#7fd3ff';
  if (value < 10) return '#ffe0a0';
  return '#ff8a5c';
}

// The kind of precipitation the radar series carries. The radar value has no
// phase of its own, so the current weather condition names it.
function precipitationLabel(condition) {
  const state = typeof condition === 'string' ? condition : '';
  if (state.includes('snow')) return 'SCHNEE';
  if (state.includes('hail')) return 'HAGEL';
  return 'REGEN';
}

// Two labels share the 64 px label row. Drawn with drawText, not renderText:
// renderText derives the wrap width from the x coordinate for right-aligned
// text, so a label containing a space would stack its words into two rows.
// When the two labels would touch, the timing loses its prefix.
function drawStripLabels({ left, leftColor, right, rightColor = '#999' }) {
  const baseline = 38;
  drawText({ text: left, x: 2, y: baseline, size: 6, color: leftColor });
  if (!right) return;
  const leftWidth = Math.round(drawText({ mode: 'measure', text: left, size: 6 }).width);
  let text = right;
  let width = Math.round(drawText({ mode: 'measure', text, size: 6 }).width);
  if (leftWidth + 1 + width > resolution.x - 4) {
    text = right.slice(right.indexOf(' ') + 1);
    width = Math.round(drawText({ mode: 'measure', text, size: 6 }).width);
  }
  drawText({ text, x: resolution.x - 2 - width, y: baseline, size: 6, color: rightColor });
}

// Three clock labels under a chart: both edges and the middle.
function drawTimeLabels(texts, baseline) {
  const measure = (text) =>
    Math.round(drawText({ mode: 'measure', text, size: 6 }).width);
  const draw = (text, x) => drawText({ text, x, y: baseline, size: 6, color: '#777' });

  draw(texts[0], 2);
  if (texts.length > 2) {
    draw(texts[1], Math.round((resolution.x - measure(texts[1])) / 2));
  }
  const last = texts[texts.length - 1];
  draw(last, resolution.x - 2 - measure(last));
}

function drawRainView(entity, timezone, condition) {
  const nowcast = readNowcast(entity);
  drawBox({ x: 2, y: RAIN_BASELINE_Y, width: resolution.x - 4, height: 1, fillStyle: '#333' });
  if (!nowcast) {
    drawCentredLine({ text: 'KEIN RADAR', y: 32, color: '#888', shadow: false });
    return;
  }

  const wet = nowcast.points.some((point) => point.mm >= RAIN_THRESHOLD);
  drawStripLabels({
    left: wet ? precipitationLabel(condition) : 'TROCKEN',
    leftColor: wet ? '#7fd3ff' : '#888',
    right: timingLabel(nowcast, timezone) ?? '2H',
  });

  const peak = Math.max(...nowcast.buckets);
  const scale = Math.max(0.5, peak);
  const barHeight = (mm) =>
    Math.max(1, Math.round(Math.sqrt(mm / scale) * RAIN_PLOT_HEIGHT));
  const barTop = (mm) => RAIN_PLOT_BOTTOM - barHeight(mm) + 1;

  // Guides behind the bars: the intensities that separate drizzle from rain
  // (only those the plotted scale actually reaches) and a line every 30 minutes.
  const plotTop = RAIN_PLOT_BOTTOM - RAIN_PLOT_HEIGHT + 1;
  for (const mm of [0.5, 2, 5]) {
    if (mm >= scale * 0.95) continue;
    drawBox({
      x: 2,
      y: barTop(mm),
      width: resolution.x - 4,
      height: 1,
      fillStyle: '#262626',
    });
  }
  for (let bucket = 3; bucket < RAIN_BUCKET_COUNT; bucket += 3) {
    drawBox({
      x: 6 + (bucket - 1) * RAIN_BAR_STEP,
      y: plotTop,
      width: 1,
      height: RAIN_PLOT_HEIGHT,
      fillStyle: '#262626',
    });
  }

  for (let i = 0; i < RAIN_BUCKET_COUNT; i++) {
    const mm = nowcast.buckets[i];
    if (!(mm >= RAIN_THRESHOLD)) continue;
    drawBox({
      x: 2 + i * RAIN_BAR_STEP,
      y: barTop(mm),
      width: RAIN_BAR_WIDTH,
      height: barHeight(mm),
      fillStyle: rainBarColor(mm, i),
    });
  }

  const points = nowcast.points;
  const marks = [points[0], points[Math.floor((points.length - 1) / 2)], points[points.length - 1]];
  drawTimeLabels(
    marks.map((point) => formatHour(point.time, timezone)),
    RAIN_LEGEND_BASELINE,
  );
}

// The next 12 hours as a one-pixel line: one column per x pixel, so the curve
// stays crisp on the LED grid. Below zero reads blue — that is the thing worth
// spotting at a glance.
function drawTempView(entity, timezone) {
  const points = readHourly(entity, 12);
  if (!points) {
    drawCentredLine({ text: 'KEINE DATEN', y: 32, color: '#888', shadow: false });
    return;
  }

  const { min, max } = range(points);
  const span = max - min || 1;
  drawStripLabels({
    left: 'TEMP',
    leftColor: '#999',
    right: `${Math.round(min)}/${Math.round(max)}°`,
  });

  // Horizontal guides so the curve can be read against a value, with the frost
  // line picked out — the one threshold that matters at a glance. The step
  // follows the span, otherwise a narrow range gets either no guide or eight.
  const scale = (value) =>
    TEMP_PLOT_BOTTOM - Math.round(((value - min) / span) * (TEMP_PLOT_HEIGHT - 1));
  const step = [1, 2, 5, 10, 20].find((candidate) => span / candidate <= 4) ?? 20;
  for (let value = Math.ceil(min / step) * step; value <= max; value += step) {
    drawBox({
      x: 2,
      y: scale(value),
      width: resolution.x - 4,
      height: 1,
      fillStyle: value === 0 ? '#3f6f9e' : '#262626',
    });
  }

  // Vertical guides every three hours, so a point on the curve can be placed in
  // time without counting bars.
  for (let hour = 3; hour <= 9; hour += 3) {
    drawBox({
      x: Math.round(2 + (59 * hour) / 11),
      y: TEMP_PLOT_BOTTOM - TEMP_PLOT_HEIGHT + 1,
      width: 1,
      height: TEMP_PLOT_HEIGHT,
      fillStyle: '#262626',
    });
  }

  const hours = points.length - 1;
  for (let x = 2; x <= 61; x++) {
    const position = ((x - 2) / 59) * hours;
    const index = Math.min(hours - 1, Math.floor(position));
    const fraction = position - index;
    const value =
      points[index].value + (points[index + 1].value - points[index].value) * fraction;
    drawBox({ x, y: scale(value), width: 1, height: 1, fillStyle: temperatureColor(value) });
  }

  // The axis legend: the top row carries the value span, this one the hours of
  // the curve — the minutes are always :00, so the hour is enough.
  const indexes = points.length >= 8 ? [0, 6, points.length - 1] : [0, points.length - 1];
  drawTimeLabels(
    indexes.map((index) => formatHour(points[index].time, timezone)),
    TEMP_LEGEND_BASELINE,
  );
}
*/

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
    sun_entity: 'sun.sun',
    car_battery_entity: 'sensor.car_battery_level',
    car_range_entity: 'sensor.car_range',
    car_lock_entity: 'binary_sensor.car_doors_locked',
    radar_entity: 'sensor.home_radar_precipitation_now',
    temp_forecast_entity: 'sensor.home_temperature',
    timezone: 'Europe/Berlin',
    strip_view: 'days',
    strip_rotation: true,
    strip_seconds: 12,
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

    // Strip view state. The page follows the action vocabulary: `left`/`right`
    // step the view, `select` plays or pauses the rotation. The rotation runs on
    // a wall-clock timer, because `frame` restarts at 0 with the process.
    const stripSeconds = Math.max(1, seconds(settings.strip_seconds, 12));
    // `strip_view` seeds the first run, `strip_rotation` the initial play state;
    // both are then owned by the store, like the gifs page's autoplay.
    let stripView =
      store.get('stripView', undefined) ??
      Math.max(0, VIEWS.indexOf(settings.strip_view ?? 'days'));
    stripView = pager(stripView, VIEWS.length);
    let playing = store.get('stripPlaying', undefined) ?? on(settings.strip_rotation, true);
    const now = Date.now();
    let stripAt = Number(store.get('stripAt', 0)) || 0;
    let moved = false;

    // With a single view there is nothing to step and no rotation to run: it
    // would only rewrite the same values into the state file every interval.
    const steppable = VIEWS.length > 1;

    if (steppable && action === 'select') {
      playing = !playing;
      stripAt = now;
      moved = true;
      await store.set('stripPlaying', playing);
      toast(playing ? 'Play' : 'Pause');
    }
    if (steppable && (action === 'left' || action === 'right')) {
      stripView = pager(stripView + (action === 'right' ? 1 : -1), VIEWS.length);
      stripAt = now;
      moved = true;
      await store.set('stripView', stripView);
      toast(VIEW_LABELS[stripView]);
    }
    if (stripAt === 0) {
      // First run after the feature was added: start the countdown without
      // flipping away from the configured view right away.
      stripAt = now;
      moved = true;
    } else if (steppable && playing && now - stripAt >= stripSeconds * 1000) {
      stripView = pager(stripView + 1, VIEWS.length);
      stripAt = now;
      moved = true;
      await store.set('stripView', stripView);
    }
    // Nothing here may write the state file per frame.
    if (moved) await store.set('stripAt', stripAt);

    const tempOutside = Math.round(entities[settings.temp_outside_entity]?.state);

    renderText({
      text: weekday + ':' + day,
      x: 2,
      y: 2,
      align: 'left',
      shadow: 'rgba(0,0,0,0.25)',
    });

    // The window entity is optional: a missing one just means no window icon.
    // It stays centred between the two top texts.
    const windowState = entities[settings.window_entity]?.state;
    const windowOpen = windowState == 'on';
    const windowAsset = windowOpen
      ? assets['window-open.png']
      : windowState !== undefined && windowState !== null && windowState !== ''
        ? assets['window-closed.png']
        : null;
    const windowX = Math.round((resolution.x - (windowAsset?.width ?? 0)) / 2);
    if (windowAsset) {
      drawAssetWithShadow(windowAsset, windowX, windowOpen ? 1 : 2);
    }

    const time = entities[settings.time_entity]?.state;
    renderText({
      text: time,
      x: resolution.x - 2,
      y: 2,
      align: 'right',
      size: 6,
      shadow: 'rgba(0,0,0,0.25)',
    });

    // Car status on the second row: the lock on the left, the fixed 0-100% red
    // track filled green by the actual charge with a white target tick, and the
    // remaining range number ("241") right-aligned.
    const carCharge = entityNumber(entities[settings.car_battery_entity]);
    const carRange = entityNumber(entities[settings.car_range_entity]);

    const lockState = entities[settings.car_lock_entity]?.state;
    const lockAsset =
      lockState == 'on'
        ? assets['lock-closed.png']
        : lockState == 'off'
          ? assets['lock-open.png']
          : lockState !== undefined && lockState !== null && lockState !== ''
            ? assets['lock-unknown.png']
            : null;
    if (lockAsset) {
      drawAssetWithShadow(lockAsset, CAR_LOCK_X, CAR_LOCK_Y);
    }

    const hasCar = carCharge !== null || carRange !== null;
    const carText = carRange === null ? null : String(Math.round(carRange));
    const barWidth = hasCar ? CAR_LINE_WIDTH : resolution.x - CAR_BAR_X - 2;
    // Full bar = 100 %: the divider-colored track stays visible, the green fill
    // shows the actual charge from the left.
    drawBox({
      x: CAR_BAR_X,
      y: CAR_LINE_Y,
      width: barWidth,
      height: CAR_LINE_HEIGHT,
      fillStyle: DIVIDER_COLOR,
      shadow: 'rgba(0,0,0,0.25)',
    });
    if (carCharge !== null) {
      const charge = Math.max(0, Math.min(100, carCharge));
      const fillWidth =
        charge === 0
          ? 0
          : charge >= 100
            ? barWidth
            : Math.min(barWidth - 1, Math.max(1, Math.round((barWidth * charge) / 100)));
      if (fillWidth > 0) {
        drawBox({
          x: CAR_BAR_X,
          y: CAR_LINE_Y,
          width: fillWidth,
          height: CAR_LINE_HEIGHT,
          fillStyle: CAR_GREEN,
          shadow: 'rgba(0,0,0,0.25)',
        });
      }
    }
    if (carText) {
      drawNanofont({
        text: carText,
        x: CAR_TEXT_RIGHT,
        y: CAR_LINE_Y + 1,
        color: 'rgba(0,0,0,0.25)',
        align: 'right',
      });
      drawNanofont({
        text: carText,
        x: CAR_TEXT_RIGHT,
        y: CAR_LINE_Y,
        color: '#fff',
        align: 'right',
      });
    }

    drawBox({
      x: 2,
      y: 11,
      width: resolution.x - 4,
      height: 1,
      fillStyle: DIVIDER_COLOR,
      shadow: 'rgba(0,0,0,0.25)',
    });

    drawAssetWithShadow(
      conditionAsset({
        assets,
        condition: entities[settings.weather_entity]?.state,
        night: isNight({ entities, settings }),
      }),
      1,
      8,
    );

    const tempText = String(tempOutside);
    const tempFont = 'Sergamon.ttf';
    const tempSize = 16;
    const tempBaseline = 25;
    const tempAdvance = Math.round(
      drawText({ mode: 'measure', text: tempText, size: tempSize, font: tempFont }).width,
    );
    // Keep the digits where the centred string placed them; leave the degree
    // cell out and draw a 5x4 ring 1 px narrower and 1 px to the left.
    const tempX = 36 - Math.round((tempAdvance + 8) / 2);
    drawText({
      text: tempText,
      x: tempX,
      y: tempBaseline + 2,
      size: tempSize,
      font: tempFont,
      color: 'rgba(0,0,0,0.25)',
    });
    drawText({
      text: tempText,
      x: tempX,
      y: tempBaseline,
      size: tempSize,
      font: tempFont,
      color: '#fff',
    });
    // Faux bold for the temperature digits only: a second white pass 1 px lower.
    drawText({
      text: tempText,
      x: tempX,
      y: tempBaseline + 1,
      size: tempSize,
      font: tempFont,
      color: '#fff',
    });
    const degreeX = tempX + tempAdvance;
    const degreeY = tempBaseline - 10;
    const degreePixels = ['.###.', '##.##', '##.##', '.###.'];
    for (let row = 0; row < degreePixels.length; row++) {
      for (let col = 0; col < degreePixels[row].length; col++) {
        if (degreePixels[row][col] === '#') {
          drawBox({
            x: degreeX + col,
            y: degreeY + row,
            width: 1,
            height: 1,
            fillStyle: '#fff',
            shadow: 'rgba(0,0,0,0.25)',
          });
        }
      }
    }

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
        shadow: 'rgba(0,0,0,0.25)',
      });
      renderText({
        text: '%',
        x: resolution.x - 9,
        y: 20,
        align: 'center',
        size: 6,
        color: '#999',
        shadow: 'rgba(0,0,0,0.25)',
      });
    } else {
      renderText({
        text: String(Math.round(forecast_list[0]?.temperature)) + '°',
        x: resolution.x - 9,
        y: 14,
        align: 'center',
        size: 6,
        color: '#bbb',
        shadow: 'rgba(0,0,0,0.25)',
      });
      renderText({
        text: String(Math.round(forecast_list[0]?.templow)) + '°',
        x: resolution.x - 9,
        y: 20,
        align: 'center',
        size: 6,
        color: '#999',
        shadow: 'rgba(0,0,0,0.25)',
      });
    }

    drawBox({
      x: 2,
      y: 29,
      width: resolution.x - 4,
      height: 1,
      fillStyle: DIVIDER_COLOR,
      shadow: 'rgba(0,0,0,0.25)',
    });

    if (stripView === VIEW_DAYS) {
      for (let f = 1; f <= FORECAST_COUNT; f++) {
        if (forecast_list[f]) {
          const forecast_date = new Date(forecast_list[f].datetime);
          const forecastWeekday = forecast_date.toLocaleDateString('de-DE', {
            weekday: 'short',
          });
          drawAssetWithShadow(
            assets[forecast_list[f].condition + '-mini.png'],
            Math.round(
              (resolution.x / FORECAST_COUNT) * f -
                resolution.x / (FORECAST_COUNT * 2),
            ) - 8,
            29,
          );
          renderText({
            text: String(Math.round(forecast_list[f].temperature)) + '°',
            x: Math.round(
              (resolution.x / FORECAST_COUNT) * f -
                resolution.x / (FORECAST_COUNT * 2),
            ),
            y: 43,
            align: 'center',
            size: 6,
            color: '#bbb',
            shadow: 'rgba(0,0,0,0.25)',
          });
          const bottomX = Math.round(
            (resolution.x / FORECAST_COUNT) * f -
              resolution.x / (FORECAST_COUNT * 2),
          );
          const bottomText =
            (pager(display, 2) == 0) == 0
              ? forecastWeekday
              : String(Math.round(forecast_list[f].templow)) + '°';
          drawNanoCentered({ text: bottomText, x: bottomX, y: 52, color: 'rgba(0,0,0,0.25)' });
          drawNanoCentered({ text: bottomText, x: bottomX, y: 51, color: '#999' });
        }
      }
    }
    // The chart branches belong here; both views are switched off for now.
    // } else if (stripView === VIEW_RAIN) {
    //   drawRainView(
    //     entities[settings.radar_entity],
    //     settings.timezone,
    //     entities[settings.weather_entity]?.state,
    //   );
    // } else {
    //   drawTempView(entities[settings.temp_forecast_entity], settings.timezone);
    // }
  },
});
