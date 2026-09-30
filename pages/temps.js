import { resolution, drawBox, renderText } from '../renderer.js';
import { state } from '../state.js';

// ---- adjust these to match your Home Assistant setup ----
// Floor 0 = basement (KG), 1 = ground floor (EG), 2 = attic (DG).
const TEMP_FLOOR_0 = 'sensor.durchschnittstemperatur_kg';
const HUMIDITY_FLOOR_0 = 'sensor.durchschnittsluftfeuchtigkeit_kg';
const TEMP_FLOOR_1 = 'sensor.durchschnittstemperatur_eg';
const HUMIDITY_FLOOR_1 = 'sensor.durchschnittsluftfeuchtigkeit_eg';
const TEMP_FLOOR_2 = 'sensor.durchschnittstemperatur_dg';
const HUMIDITY_FLOOR_2 = 'sensor.durchschnittsluftfeuchtigkeit_dg';
// ---------------------------------------------------------

export const framerate = 5;

export function render(frame) {
  const entities = state.entities;

  drawBox({
    x: 0,
    y: 0,
    width: resolution.x,
    height: resolution.y,
    fillStyle: 'rgba(0,0,0,0.7)',
  });

  var values = [
    {
      label: 'DG',
      temperature: Math.round(entities[TEMP_FLOOR_2]?.state),
      humidity: Math.round(entities[HUMIDITY_FLOOR_2]?.state),
    },
    {
      label: 'EG',
      temperature: Math.round(entities[TEMP_FLOOR_1]?.state),
      humidity: Math.round(entities[HUMIDITY_FLOOR_1]?.state),
    },
    {
      label: 'KG',
      temperature: Math.round(entities[TEMP_FLOOR_0]?.state),
      humidity: Math.round(entities[HUMIDITY_FLOOR_0]?.state),
    },
  ];

  values.forEach((value, index) => {
    renderText({
      text: value.label,
      x: 10,
      y: 5 + 20 * index,
      align: 'center',
      size: 10,
      shadow: 'rgba(0,0,0,0.5)',
    });

    renderText({
      text: String(value.temperature) + '°',
      x: resolution.x / 2 + 1,
      y: 2 + 20 * index,
      align: 'center',
      size: 16,
      shadow: 'rgba(0,0,0,0.5)',
    });

    renderText({
      text: String(value.humidity),
      x: resolution.x - 10,
      y: 4 + 20 * index,
      align: 'center',
      size: 6,
      shadow: 'rgba(0,0,0,0.5)',
    });
    renderText({
      text: '%',
      x: resolution.x - 10,
      y: 11 + 20 * index,
      align: 'center',
      size: 6,
      shadow: 'rgba(0,0,0,0.5)',
    });
  });
}
