export const CLOCK_STYLES = ['mono', 'serif', 'sans', 'stacked', 'analog', 'flip'];

const SVG_NS = 'http://www.w3.org/2000/svg';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function pad2(value) {
  return String(value).padStart(2, '0');
}

function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

export function formatClockParts(date, { clockFormat = '24h', showSeconds = false } = {}) {
  const hours24 = date.getHours();
  const minutes = date.getMinutes();
  const seconds = date.getSeconds();
  const is12h = clockFormat === '12h';
  const displayHour = is12h ? (hours24 % 12 || 12) : hours24;
  const period = is12h ? (hours24 >= 12 ? 'PM' : 'AM') : '';
  const hoursStr = pad2(displayHour);
  const minutesStr = pad2(minutes);
  const secondsStr = pad2(seconds);

  const text = showSeconds
    ? `${hoursStr}:${minutesStr}:${secondsStr}`
    : `${hoursStr}:${minutesStr}`;
  const dateTime = showSeconds
    ? `${pad2(hours24)}:${minutesStr}:${secondsStr}`
    : `${pad2(hours24)}:${minutesStr}`;

  return {
    hours24,
    minutes,
    seconds,
    hoursStr,
    minutesStr,
    secondsStr,
    period,
    text,
    dateTime,
  };
}

export function formatClockDate(date, lang = 'zh-CN') {
  const isEnglish = String(lang || '').toLowerCase().startsWith('en');
  if (isEnglish) {
    return new Intl.DateTimeFormat('en', {
      month: 'long',
      day: 'numeric',
      weekday: 'long',
    }).format(date);
  }
  const monthDay = new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
  }).format(date);
  const weekday = new Intl.DateTimeFormat('zh-CN', {
    weekday: 'long',
  }).format(date);
  return `${monthDay} ${weekday}`;
}

function ensureTimeElement(stageEl) {
  let timeEl = stageEl.querySelector('#time');
  if (!timeEl) {
    timeEl = document.createElement('time');
    timeEl.id = 'time';
    stageEl.prepend(timeEl);
  }
  return timeEl;
}

function clearNonTimeChildren(stageEl, timeEl) {
  Array.from(stageEl.children).forEach((child) => {
    if (child !== timeEl) child.remove();
  });
}

function createTextDisplay(timeEl, style) {
  timeEl.className = `time-display time-display--${style}`;
  timeEl.textContent = '';

  const mainEl = document.createElement('span');
  mainEl.className = 'clock-main';
  const periodEl = document.createElement('span');
  periodEl.className = 'clock-period';
  periodEl.hidden = true;

  timeEl.append(mainEl, periodEl);
  return { kind: 'text', mainEl, periodEl };
}

function createStackedDisplay(timeEl, showSeconds) {
  timeEl.className = 'time-display time-display--stacked';
  timeEl.textContent = '';

  const hoursEl = document.createElement('span');
  hoursEl.className = 'clock-stacked-hours';
  const minutesRowEl = document.createElement('span');
  minutesRowEl.className = 'clock-stacked-bottom';

  const minutesEl = document.createElement('span');
  minutesEl.className = 'clock-stacked-minutes';
  minutesRowEl.appendChild(minutesEl);

  let secondsEl = null;
  if (showSeconds) {
    secondsEl = document.createElement('span');
    secondsEl.className = 'clock-stacked-seconds';
    minutesRowEl.appendChild(secondsEl);
  }

  const periodEl = document.createElement('span');
  periodEl.className = 'clock-period clock-period--stacked';
  periodEl.hidden = true;

  timeEl.append(hoursEl, minutesRowEl, periodEl);
  return { kind: 'stacked', hoursEl, minutesEl, secondsEl, periodEl };
}

function createSvgNode(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([key, val]) => node.setAttribute(key, String(val)));
  return node;
}

function createAnalogDisplay(stageEl, timeEl, showSeconds) {
  timeEl.className = 'time-display visually-hidden';

  const wrapper = document.createElement('div');
  wrapper.className = 'clock-analog';
  wrapper.setAttribute('aria-hidden', 'true');

  const svg = createSvgNode('svg', {
    class: 'clock-analog-svg',
    viewBox: '0 0 200 200',
  });

  svg.appendChild(createSvgNode('circle', {
    class: 'clock-analog-ring',
    cx: 100,
    cy: 100,
    r: 90,
  }));

  for (let i = 0; i < 12; i += 1) {
    const isMajor = i % 3 === 0;
    svg.appendChild(createSvgNode('line', {
      class: isMajor ? 'clock-analog-tick clock-analog-tick--major' : 'clock-analog-tick',
      x1: 100,
      y1: isMajor ? 16 : 18,
      x2: 100,
      y2: isMajor ? 27 : 24,
      transform: `rotate(${i * 30} 100 100)`,
    }));
  }

  const hourHand = createSvgNode('line', {
    class: 'clock-analog-hand clock-analog-hand--hour',
    x1: 100,
    y1: 108,
    x2: 100,
    y2: 52,
  });
  const minuteHand = createSvgNode('line', {
    class: 'clock-analog-hand clock-analog-hand--minute',
    x1: 100,
    y1: 112,
    x2: 100,
    y2: 32,
  });
  svg.append(hourHand, minuteHand);

  let secondHand = null;
  if (showSeconds) {
    secondHand = createSvgNode('line', {
      class: 'clock-analog-hand clock-analog-hand--second',
      x1: 100,
      y1: 118,
      x2: 100,
      y2: 26,
    });
    svg.appendChild(secondHand);
  }

  svg.appendChild(createSvgNode('circle', {
    class: 'clock-analog-pivot',
    cx: 100,
    cy: 100,
    r: 4.5,
  }));

  const periodEl = document.createElement('span');
  periodEl.className = 'clock-period clock-period--analog';
  periodEl.hidden = true;

  wrapper.append(svg, periodEl);
  stageEl.appendChild(wrapper);
  return { kind: 'analog', hourHand, minuteHand, secondHand, periodEl };
}

function createFlipDigitCard() {
  const card = document.createElement('span');
  card.className = 'clock-flip-card';

  const top = document.createElement('span');
  top.className = 'clock-flip-top';
  const bottom = document.createElement('span');
  bottom.className = 'clock-flip-bottom';
  const hinge = document.createElement('span');
  hinge.className = 'clock-flip-hinge';
  hinge.setAttribute('aria-hidden', 'true');

  card.addEventListener('animationend', () => {
    card.classList.remove('is-flipping');
  });

  card.append(top, bottom, hinge);
  return { card, top, bottom };
}

function createFlipSeparator() {
  const sep = document.createElement('span');
  sep.className = 'clock-flip-sep';
  sep.textContent = ':';
  return sep;
}

function createFlipDisplay(stageEl, timeEl, showSeconds) {
  timeEl.className = 'time-display visually-hidden';

  const wrapper = document.createElement('div');
  wrapper.className = 'clock-flip';
  wrapper.dataset.hasSeconds = showSeconds ? 'true' : 'false';
  wrapper.setAttribute('aria-hidden', 'true');

  const cards = [];
  const groups = showSeconds ? 3 : 2;
  for (let g = 0; g < groups; g += 1) {
    if (g > 0) wrapper.appendChild(createFlipSeparator());
    const groupEl = document.createElement('span');
    groupEl.className = 'clock-flip-group';
    for (let d = 0; d < 2; d += 1) {
      const slot = createFlipDigitCard();
      cards.push(slot);
      groupEl.appendChild(slot.card);
    }
    wrapper.appendChild(groupEl);
  }

  const periodEl = document.createElement('span');
  periodEl.className = 'clock-period clock-period--flip';
  periodEl.hidden = true;
  wrapper.appendChild(periodEl);

  stageEl.appendChild(wrapper);
  return { kind: 'flip', cards, periodEl, prevDigits: null };
}

function updateAccessibleTime(timeEl, parts) {
  timeEl.dateTime = parts.dateTime;
  timeEl.textContent = parts.period ? `${parts.text} ${parts.period}` : parts.text;
}

export function renderClockInto(stageEl, parts, { clockStyle = 'mono', showSeconds = false } = {}) {
  if (!stageEl) return;
  const style = CLOCK_STYLES.includes(clockStyle) ? clockStyle : 'mono';

  if (stageEl.id === 'time' && !stageEl.querySelector('#time')) {
    stageEl.dateTime = parts.dateTime;
    stageEl.textContent = parts.period ? `${parts.text} ${parts.period}` : parts.text;
    return;
  }

  const timeEl = ensureTimeElement(stageEl);
  let state = stageEl._clockRenderState;
  const needsRebuild = !state || state.style !== style || state.showSeconds !== showSeconds;

  if (needsRebuild) {
    clearNonTimeChildren(stageEl, timeEl);
    if (style === 'stacked') {
      state = { style, showSeconds, refs: createStackedDisplay(timeEl, showSeconds) };
    } else if (style === 'analog') {
      state = { style, showSeconds, refs: createAnalogDisplay(stageEl, timeEl, showSeconds) };
    } else if (style === 'flip') {
      state = { style, showSeconds, refs: createFlipDisplay(stageEl, timeEl, showSeconds) };
    } else {
      state = { style, showSeconds, refs: createTextDisplay(timeEl, style) };
    }
    stageEl._clockRenderState = state;
  }

  const { refs } = state;
  if (refs.kind === 'text') {
    timeEl.dateTime = parts.dateTime;
    refs.mainEl.textContent = parts.text;
    if (parts.period) {
      refs.periodEl.textContent = ` ${parts.period}`;
      refs.periodEl.hidden = false;
    } else {
      refs.periodEl.textContent = '';
      refs.periodEl.hidden = true;
    }
    return;
  }

  if (refs.kind === 'stacked') {
    timeEl.dateTime = parts.dateTime;
    refs.hoursEl.textContent = parts.hoursStr;
    refs.minutesEl.textContent = parts.minutesStr;
    if (refs.secondsEl) refs.secondsEl.textContent = parts.secondsStr;
    if (parts.period) {
      refs.periodEl.textContent = parts.period;
      refs.periodEl.hidden = false;
    } else {
      refs.periodEl.textContent = '';
      refs.periodEl.hidden = true;
    }
    return;
  }

  if (refs.kind === 'analog') {
    updateAccessibleTime(timeEl, parts);
    const secondDeg = parts.seconds * 6;
    const minuteDeg = parts.minutes * 6 + (showSeconds ? parts.seconds * 0.1 : 0);
    const hourDeg = (parts.hours24 % 12) * 30 + parts.minutes * 0.5;
    refs.hourHand.setAttribute('transform', `rotate(${hourDeg} 100 100)`);
    refs.minuteHand.setAttribute('transform', `rotate(${minuteDeg} 100 100)`);
    if (refs.secondHand) {
      refs.secondHand.setAttribute('transform', `rotate(${secondDeg} 100 100)`);
    }
    if (parts.period) {
      refs.periodEl.textContent = parts.period;
      refs.periodEl.hidden = false;
    } else {
      refs.periodEl.textContent = '';
      refs.periodEl.hidden = true;
    }
    return;
  }

  if (refs.kind === 'flip') {
    updateAccessibleTime(timeEl, parts);
    const digits = (showSeconds
      ? `${parts.hoursStr}${parts.minutesStr}${parts.secondsStr}`
      : `${parts.hoursStr}${parts.minutesStr}`).split('');
    const animateChanges = Array.isArray(refs.prevDigits) && !prefersReducedMotion();

    refs.cards.forEach((slot, idx) => {
      const nextDigit = digits[idx] || '0';
      const changed = animateChanges && refs.prevDigits[idx] !== nextDigit;
      slot.top.textContent = nextDigit;
      slot.bottom.textContent = nextDigit;
      if (changed) {
        slot.card.classList.remove('is-flipping');
        void slot.card.offsetWidth;
        slot.card.classList.add('is-flipping');
      }
    });
    refs.prevDigits = digits;

    if (parts.period) {
      refs.periodEl.textContent = parts.period;
      refs.periodEl.hidden = false;
    } else {
      refs.periodEl.textContent = '';
      refs.periodEl.hidden = true;
    }
  }
}
