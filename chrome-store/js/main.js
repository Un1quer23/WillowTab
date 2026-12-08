import { initClock } from './modules/clock.js';
import { initOnboarding } from './modules/onboarding.js';
import { initSearch } from './modules/search.js';
import { initSettingsPanel } from './modules/settings-panel.js';

let settingsPanel = null;
const t = (key, vars) => (window.__i18n ? window.__i18n.t(key, vars) : key);

const clockApi = initClock();
const onboardingApi = initOnboarding({ t });
const searchApi = initSearch({
  openSettings(returnFocus) {
    if (onboardingApi.isSettingsEntryLocked()) return;
    onboardingApi.completeBySettingsOpen();
    settingsPanel?.open(returnFocus);
  },
  onEngineDropdownToggle(isOpen) {
    onboardingApi.syncDropdownState(isOpen);
  },
});
settingsPanel = initSettingsPanel(searchApi, clockApi, onboardingApi);
onboardingApi.maybeStart();
