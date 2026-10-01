import { definePage, noDataReason, drawNoData } from '#pages/page-kit.js';
import { resolution, drawBox, renderText } from '#core/canvas.js';

export default definePage(import.meta.url, {
  requires: 'homeassistant',

  defaults: {
    temp_floor_0: 'sensor.durchschnittstemperatur_kg',
    humidity_floor_0: 'sensor.durchschnittsluftfeuchtigkeit_kg',
    temp_floor_1: 'sensor.durchschnittstemperatur_eg',
    humidity_floor_1: 'sensor.durchschnittsluftfeuchtigkeit_eg',
    temp_floor_2: 'sensor.durchschnittstemperatur_dg',
    humidity_floor_2: 'sensor.durchschnittsluftfeuchtigkeit_dg',
  },

  render({ entities, settings, homeassistant }) {
    const reason = noDataReason({
      homeassistant,
      entities,
      required: [
        settings.temp_floor_0,
        settings.humidity_floor_0,
        settings.temp_floor_1,
        settings.humidity_floor_1,
        settings.temp_floor_2,
        settings.humidity_floor_2,
      ],
    });
    if (reason) {
      drawNoData(reason);
      return;
    }

    drawBox({
      x: 0,
      y: 0,
      width: resolution.x,
      height: resolution.y,
      fillStyle: 'rgba(0,0,0,0.7)',
    });

    const values = [
      {
        label: 'DG',
        temperature: Math.round(entities[settings.temp_floor_2]?.state),
        humidity: Math.round(entities[settings.humidity_floor_2]?.state),
      },
      {
        label: 'EG',
        temperature: Math.round(entities[settings.temp_floor_1]?.state),
        humidity: Math.round(entities[settings.humidity_floor_1]?.state),
      },
      {
        label: 'KG',
        temperature: Math.round(entities[settings.temp_floor_0]?.state),
        humidity: Math.round(entities[settings.humidity_floor_0]?.state),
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
  },
});
