import { CLOCK_STYLES, formatClockParts, renderClockInto } from './clock-renderers.js';

const WATCHED_FIELDS = new Set([
  'clockStyle',
  'clockSize',
  'clockFormat',
  'showSeconds',
]);

export function initClock() {
  const sectionEl = document.getElementById('clock-section');
  const stageEl = document.getElementById('clock-stage') || document.getElementById('time');
  const preferences = window.__willowPreferences;
  if (!stageEl || !preferences) return null;

  let updateTimer = null;

  function readPref(key) {
    try {
      return preferences.readEntry(key).value;
    } catch (_) {
      return undefined;
    }
  }

  function readConfig() {
    const rawStyle = readPref('clockStyle');
    const defaultStyle = window.__theme?.defaultClockStyle || 'sans';
    const clockStyle = CLOCK_STYLES.includes(rawStyle) ? rawStyle : defaultStyle;
    const clockFormat = readPref('clockFormat') === '12h' ? '12h' : '24h';
    const showSeconds = readPref('showSeconds') === true;
    return { clockStyle, clockFormat, showSeconds };
  }

  function update(config = readConfig(), { instant = false } = {}) {
    const now = new Date();
    const parts = formatClockParts(now, config);
    if (sectionEl) sectionEl.dataset.clockStyle = config.clockStyle;
    if (document.documentElement?.dataset) {
      document.documentElement.dataset.clockStyle = config.clockStyle;
      delete document.documentElement.dataset.clockPending;
    }
    renderClockInto(stageEl, parts, { ...config, instant });
  }

  function millisecondsUntilNextTick(showSeconds, now = Date.now()) {
    return showSeconds
      ? 1000 - (now % 1000) + 15
      : 60000 - (now % 60000) + 25;
  }

  function clearScheduledUpdate() {
    clearTimeout(updateTimer);
    updateTimer = null;
  }

  function scheduleUpdate(showSeconds) {
    clearScheduledUpdate();
    if (document.hidden) return;
    updateTimer = setTimeout(() => {
      const latest = readConfig();
      update(latest, { instant: false });
      scheduleUpdate(latest.showSeconds);
    }, millisecondsUntilNextTick(showSeconds));
  }

  function refreshAndSchedule({ instant = false } = {}) {
    const config = readConfig();
    if (sectionEl) sectionEl.dataset.clockStyle = config.clockStyle;
    document.documentElement.dataset.clockStyle = config.clockStyle;

    if (document.hidden) {
      clearScheduledUpdate();
      return;
    }
    update(config, { instant });
    scheduleUpdate(config.showSeconds);
  }

  document.addEventListener('visibilitychange', () => refreshAndSchedule({ instant: true }));
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) refreshAndSchedule({ instant: true });
  });
  window.addEventListener('pagehide', clearScheduledUpdate);
  preferences.subscribe((field) => {
    if (field === null || WATCHED_FIELDS.has(field)) refreshAndSchedule({ instant: true });
  });

  refreshAndSchedule({ instant: true });
  return { refreshAndSchedule };
}
