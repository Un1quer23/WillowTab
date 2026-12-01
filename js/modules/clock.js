import { CLOCK_STYLES, formatClockDate, formatClockParts, renderClockInto } from './clock-renderers.js';

const SUBTITLE_MODES = ['none', 'greeting', 'date', 'custom'];
const MAX_SUBTITLE_LENGTH = 80;
const LAST_GREETING_STORAGE_KEY = 'willowtab-last-greeting';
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

export function getGreetingSlot(date = new Date()) {
  const hours = date.getHours();
  const day = date.getDay();
  let slot = { listKey: 'greetings.lateNight', fallbackKey: 'greeting.深夜' };
  if (hours < 6) {
    slot = { listKey: 'greetings.dawn', fallbackKey: 'greeting.深夜' };
  } else if (hours < 9) {
    slot = { listKey: 'greetings.morning', fallbackKey: 'greeting.早上好' };
  } else if (hours < 12) {
    slot = { listKey: 'greetings.forenoon', fallbackKey: 'greeting.上午好' };
  } else if (hours < 14) {
    slot = { listKey: 'greetings.noon', fallbackKey: 'greeting.中午好' };
  } else if (hours < 18) {
    slot = { listKey: 'greetings.afternoon', fallbackKey: 'greeting.下午好' };
  } else if (hours < 22) {
    slot = { listKey: 'greetings.evening', fallbackKey: 'greeting.晚上好' };
  }

  let bonusKey = '';
  if (day === 5 && hours >= 14 && hours < 22) {
    bonusKey = 'greetings.fridayBonus';
  } else if ((day === 0 || day === 6) && hours >= 6 && hours < 22) {
    bonusKey = 'greetings.weekendBonus';
  }

  return {
    cacheId: `${slot.listKey}${bonusKey ? `:${bonusKey}` : ''}`,
    listKey: slot.listKey,
    bonusKey,
    fallbackKey: slot.fallbackKey,
  };
}

export function initClock() {
  const sectionEl = document.getElementById('clock-section');
  const stageEl = document.getElementById('clock-stage') || document.getElementById('time');
  const greetingEl = document.getElementById('greeting');
  const preferences = window.__willowPreferences;
  if (!stageEl || !greetingEl || !preferences) return null;

  let updateTimer = null;
  let activeSlotId = '';
  let activeGreetingText = '';

  function readLastGreeting() {
    try {
      return localStorage.getItem(LAST_GREETING_STORAGE_KEY) || '';
    } catch (_) {
      return '';
    }
  }

  function writeLastGreeting(text) {
    try {
      if (text) localStorage.setItem(LAST_GREETING_STORAGE_KEY, text);
    } catch (_) {}
  }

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

  function collectGreetingPool(slot) {
    const i18n = window.__i18n;
    if (typeof i18n?.list !== 'function') return [];
    const base = i18n.list(slot.listKey);
    const bonus = slot.bonusKey ? i18n.list(slot.bonusKey) : [];
    return [...base, ...bonus].filter((item) => typeof item === 'string' && item.trim().length > 0);
  }

  function pickGreetingFromPool(pool, excludeText) {
    if (!pool.length) return '';
    if (pool.length === 1) return pool[0];
    const filtered = excludeText ? pool.filter((item) => item !== excludeText) : pool;
    const source = filtered.length ? filtered : pool;
    return source[Math.floor(Math.random() * source.length)];
  }

  function getGreeting(now, { forceRotate = false } = {}) {
    const i18n = window.__i18n;
    const t = i18n ? i18n.t : (k) => k;
    const lang = i18n?.lang || 'zh-CN';
    const slot = getGreetingSlot(now);
    const slotId = `${lang}:${slot.cacheId}`;
    const pool = collectGreetingPool(slot);

    if (!pool.length) {
      activeSlotId = slotId;
      activeGreetingText = t(slot.fallbackKey);
      return activeGreetingText;
    }

    if (!forceRotate && activeSlotId === slotId && activeGreetingText && pool.includes(activeGreetingText)) {
      return activeGreetingText;
    }

    const exclude = forceRotate ? activeGreetingText : readLastGreeting();
    const chosen = pickGreetingFromPool(pool, exclude);
    activeSlotId = slotId;
    activeGreetingText = chosen;
    writeLastGreeting(chosen);
    return chosen;
  }

  function setGreetingInteractivity(interactive) {
    const t = window.__i18n ? window.__i18n.t : (k) => k;
    if (interactive) {
      greetingEl.dataset.interactive = 'true';
      if (typeof greetingEl.setAttribute === 'function') {
        greetingEl.setAttribute('title', t('greeting.refreshHint'));
      } else {
        greetingEl.title = t('greeting.refreshHint');
      }
    } else {
      delete greetingEl.dataset?.interactive;
      if (typeof greetingEl.removeAttribute === 'function') {
        greetingEl.removeAttribute('title');
      } else {
        greetingEl.title = '';
      }
    }
  }

  function updateSubtitle(now, { subtitleMode, subtitleText }) {
    if (document.documentElement?.dataset) {
      delete document.documentElement.dataset.clockSubtitlePending;
    }
    if (subtitleMode === 'none') {
      greetingEl.textContent = '';
      greetingEl.hidden = true;
      setGreetingInteractivity(false);
      return;
    }
    if (subtitleMode === 'date') {
      const lang = window.__i18n?.lang || document.documentElement.lang || 'zh-CN';
      const dateText = formatClockDate(now, lang);
      greetingEl.textContent = dateText;
      greetingEl.hidden = !dateText;
      setGreetingInteractivity(false);
      return;
    }
    if (subtitleMode === 'custom') {
      greetingEl.textContent = subtitleText;
      greetingEl.hidden = subtitleText.length === 0;
      setGreetingInteractivity(false);
      return;
    }
    greetingEl.textContent = getGreeting(now);
    greetingEl.hidden = false;
    setGreetingInteractivity(true);
  }

  greetingEl.addEventListener('click', () => {
    const config = readConfig();
    if (config.subtitleMode !== 'greeting') return;
    greetingEl.textContent = getGreeting(new Date(), { forceRotate: true });
    greetingEl.hidden = false;
    setGreetingInteractivity(true);
  });

  function update(config = readConfig()) {
    const now = new Date();
    const parts = formatClockParts(now, config);
    if (sectionEl) sectionEl.dataset.clockStyle = config.clockStyle;
    if (document.documentElement?.dataset) {
      document.documentElement.dataset.clockStyle = config.clockStyle;
      delete document.documentElement.dataset.clockPending;
    }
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
