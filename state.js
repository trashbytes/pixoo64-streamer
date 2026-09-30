import { JSONFilePreset } from 'lowdb/node';

const defaultData = {
  pager: 0,
  currentGif: 0,
  autoplay: false,
  watchface: 0,
};

export const db = await JSONFilePreset('db.json', defaultData);
Object.keys(defaultData).forEach(function (key) {
  if (db.data[key] === undefined) {
    db.update((data) => {
      data[key] = defaultData[key];
    });
  }
});

// Live Home Assistant state. `entities` is replaced on every update and
// `lastAction` is consumed once per frame by the render loop.
export const state = {
  entities: {},
  lastAction: '',
};
