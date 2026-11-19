import { initClock } from './modules/clock.js';
import { initSearch } from './modules/search.js';
import { initSettingsPanel } from './modules/settings-panel.js';

let settingsPanel = null;

const clockApi = initClock();
const searchApi = initSearch({
  openSettings(returnFocus) {
    settingsPanel?.open(returnFocus);
  },
});
settingsPanel = initSettingsPanel(searchApi, clockApi);
