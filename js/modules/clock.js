import { CLOCK_STYLES, formatClockDate, formatClockParts, renderClockInto } from './clock-renderers.js';

const SUBTITLE_MODES = ['none', 'greeting', 'date', 'custom'];
const MAX_SUBTITLE_LENGTH = 80;
const WATCHED_FIELDS = new Set([
  'showGreeting',
  'clockStyle',
  'clockFormat',
  'showSeconds',
  'clockSubtitleMode',
  'clockSubtitleText',
]);

export function resolveClockSubtitleMode(prefs = {}) {
  if (SUBTITLE_MODES.includes(prefs.clockSubtitleMode)) {
    return prefs.clockSubtitleMode;
  }
  if (prefs.showGreeting === false) {
    return 'none';
  }
  return 'greeting';
}

export function initClock() {
  const sectionEl = document.getElementById('clock-section');
  const stageEl = document.getElementById('clock-stage') || document.getElementById('time');
  const greetingEl = document.getElementById('greeting');
  const preferences = window.__willowPreferences;
  if (!stageEl || !greetingEl || !preferences) return null;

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
    const clockStyle = CLOCK_STYLES.includes(rawStyle) ? rawStyle : 'mono';
    const clockFormat = readPref('clockFormat') === '12h' ? '12h' : '24h';
    const showSeconds = readPref('showSeconds') === true;
    const subtitleMode = resolveClockSubtitleMode({
      clockSubtitleMode: readPref('clockSubtitleMode'),
      showGreeting: readPref('showGreeting'),
    });
    const subtitleText = String(readPref('clockSubtitleText') ?? '')
      .trim()
      .slice(0, MAX_SUBTITLE_LENGTH);
    return { clockStyle, clockFormat, showSeconds, subtitleMode, subtitleText };
  }

  function getGreeting(hours) {
    const t = window.__i18n ? window.__i18n.t : (k) => k;
    if (hours < 6) return t('greeting.深夜');
    if (hours < 9) return t('greeting.早上好');
    if (hours < 12) return t('greeting.上午好');
    if (hours < 14) return t('greeting.中午好');
    if (hours < 18) return t('greeting.下午好');
    if (hours < 22) return t('greeting.晚上好');
    return t('greeting.深夜');
  }

  function updateSubtitle(now, { subtitleMode, subtitleText }) {
    if (subtitleMode === 'none') {
      greetingEl.textContent = '';
      greetingEl.hidden = true;
      return;
    }
    if (subtitleMode === 'date') {
      const lang = window.__i18n?.lang || document.documentElement.lang || 'zh-CN';
      const dateText = formatClockDate(now, lang);
      greetingEl.textContent = dateText;
      greetingEl.hidden = !dateText;
      return;
    }
    if (subtitleMode === 'custom') {
      greetingEl.textContent = subtitleText;
      greetingEl.hidden = subtitleText.length === 0;
      return;
    }
    greetingEl.textContent = getGreeting(now.getHours());
    greetingEl.hidden = false;
  }

  function update(config = readConfig()) {
    const now = new Date();
    const parts = formatClockParts(now, config);
    if (sectionEl) sectionEl.dataset.clockStyle = config.clockStyle;
    document.documentElement.dataset.clockStyle = config.clockStyle;
    renderClockInto(stageEl, parts, config);
    updateSubtitle(now, config);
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
      update(latest);
      scheduleUpdate(latest.showSeconds);
    }, millisecondsUntilNextTick(showSeconds));
  }

  function refreshAndSchedule() {
    const config = readConfig();
    if (sectionEl) sectionEl.dataset.clockStyle = config.clockStyle;
    document.documentElement.dataset.clockStyle = config.clockStyle;

    if (document.hidden) {
      clearScheduledUpdate();
      return;
    }
    update(config);
    scheduleUpdate(config.showSeconds);
  }

  document.addEventListener('visibilitychange', refreshAndSchedule);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) refreshAndSchedule();
  });
  window.addEventListener('pagehide', clearScheduledUpdate);
  preferences.subscribe((field) => {
    if (field === null || WATCHED_FIELDS.has(field)) refreshAndSchedule();
  });

  refreshAndSchedule();
  return { refreshAndSchedule };
}
