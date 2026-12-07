export const CLOCK_STYLES = ['mono', 'serif', 'sans', 'stacked', 'analog', 'flip', 'swiss', 'dotmatrix', 'editorial'];

const SVG_NS = 'http://www.w3.org/2000/svg';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const DOT_GLYPHS = {
  0: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  3: ['01110', '10001', '00001', '00110', '00001', '10001', '01110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '10000', '11110', '00001', '10001', '01110'],
  6: ['01110', '10001', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '10001', '01110'],
};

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
  delete timeEl.dataset?.hasSeconds;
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
  delete timeEl.dataset?.hasSeconds;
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
  delete timeEl.dataset?.hasSeconds;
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
  delete timeEl.dataset?.hasSeconds;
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

function createSwissDisplay(stageEl, timeEl, showSeconds) {
  delete timeEl.dataset?.hasSeconds;
  timeEl.className = 'time-display visually-hidden';

  const wrapper = document.createElement('div');
  wrapper.className = 'clock-swiss';
  wrapper.setAttribute('aria-hidden', 'true');

  const svg = createSvgNode('svg', {
    class: 'clock-swiss-svg',
    viewBox: '0 0 200 200',
  });

  svg.appendChild(createSvgNode('circle', {
    class: 'clock-swiss-halo',
    cx: 100,
    cy: 100,
    r: 95,
  }));

  for (let i = 0; i < 60; i += 1) {
    const isQuarter = i % 15 === 0;
    const isHour = i % 5 === 0;
    const cls = isQuarter
      ? 'clock-swiss-tick clock-swiss-tick--quarter'
      : isHour
        ? 'clock-swiss-tick clock-swiss-tick--hour'
        : 'clock-swiss-tick clock-swiss-tick--minute';
    svg.appendChild(createSvgNode('line', {
      class: cls,
      x1: 100,
      y1: 7,
      x2: 100,
      y2: isQuarter ? 16 : isHour ? 14.5 : 11.5,
      transform: `rotate(${i * 6} 100 100)`,
    }));
  }

  for (let h = 1; h <= 12; h += 1) {
    const angle = (h * 30 - 90) * (Math.PI / 180);
    const isQuarter = h % 3 === 0;
    const label = createSvgNode('text', {
      class: isQuarter ? 'clock-swiss-num clock-swiss-num--quarter' : 'clock-swiss-num',
      x: (100 + 70 * Math.cos(angle)).toFixed(2),
      y: (100 + 70 * Math.sin(angle)).toFixed(2),
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
    });
    label.textContent = String(h);
    svg.appendChild(label);
  }

  const hourHand = createSvgNode('line', {
    class: 'clock-swiss-hand clock-swiss-hand--hour',
    x1: 100,
    y1: 116,
    x2: 100,
    y2: 54,
  });
  const minuteHand = createSvgNode('line', {
    class: 'clock-swiss-hand clock-swiss-hand--minute',
    x1: 100,
    y1: 120,
    x2: 100,
    y2: 39,
  });
  svg.append(hourHand, minuteHand);

  let secondHand = null;
  if (showSeconds) {
    secondHand = createSvgNode('g', {
      class: 'clock-swiss-second-group',
    });
    secondHand.append(
      createSvgNode('line', {
        class: 'clock-swiss-hand--second',
        x1: 100,
        y1: 122,
        x2: 100,
        y2: 44,
      }),
      createSvgNode('circle', {
        class: 'clock-swiss-second-tip',
        cx: 100,
        cy: 44,
        r: 4.0,
      }),
    );
    svg.appendChild(secondHand);
  }

  svg.appendChild(createSvgNode('circle', {
    class: 'clock-swiss-pivot',
    cx: 100,
    cy: 100,
    r: 4.2,
  }));

  const periodEl = document.createElement('span');
  periodEl.className = 'clock-period clock-period--swiss';
  periodEl.hidden = true;

  wrapper.append(svg, periodEl);
  stageEl.appendChild(wrapper);
  return { kind: 'swiss', hourHand, minuteHand, secondHand, periodEl };
}

function buildDotDigitGroup(parent, offsetX) {
  const g = createSvgNode('g', { class: 'clock-dotmatrix-digit' });
  const cells = [];
  for (let r = 0; r < 7; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      const dot = createSvgNode('circle', {
        class: 'clock-dot',
        cx: (offsetX + 3.2 + c * 8.4).toFixed(1),
        cy: (4.8 + r * 8.4).toFixed(1),
        r: '3.15',
      });
      g.appendChild(dot);
      cells.push(dot);
    }
  }
  parent.appendChild(g);
  return cells;
}

function paintDotDigit(cells, digitChar) {
  const glyph = DOT_GLYPHS[digitChar] || DOT_GLYPHS[0];
  let idx = 0;
  for (let r = 0; r < 7; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      const on = glyph[r][c] === '1';
      cells[idx].setAttribute('class', on ? 'clock-dot is-on' : 'clock-dot');
      idx += 1;
    }
  }
}

function createDotMatrixDisplay(stageEl, timeEl, showSeconds) {
  delete timeEl.dataset?.hasSeconds;
  timeEl.className = 'time-display visually-hidden';

  const wrapper = document.createElement('div');
  wrapper.className = 'clock-dotmatrix';
  wrapper.dataset.hasSeconds = showSeconds ? 'true' : 'false';
  wrapper.setAttribute('aria-hidden', 'true');

  const svgWidth = showSeconds ? 278 : 202;
  const svg = createSvgNode('svg', {
    class: 'clock-dotmatrix-svg',
    viewBox: `0 0 ${svgWidth} 60`,
  });

  const digitCells = [0, 50, 112, 162].map((offsetX) => buildDotDigitGroup(svg, offsetX));

  const colonGroup = createSvgNode('g', { class: 'clock-dotmatrix-colon' });
  colonGroup.append(
    createSvgNode('circle', { class: 'clock-dot is-on', cx: '101', cy: '21.6', r: '3.15' }),
    createSvgNode('circle', { class: 'clock-dot is-on', cx: '101', cy: '38.4', r: '3.15' }),
  );
  svg.appendChild(colonGroup);

  if (showSeconds) {
    const secGroup = createSvgNode('g', {
      class: 'clock-dotmatrix-seconds',
      transform: 'translate(216 19.2) scale(0.66)',
    });
    digitCells.push(
      buildDotDigitGroup(secGroup, 0),
      buildDotDigitGroup(secGroup, 50),
    );
    svg.appendChild(secGroup);
  }

  const periodEl = document.createElement('span');
  periodEl.className = 'clock-period clock-period--dotmatrix';
  periodEl.hidden = true;

  wrapper.append(svg, periodEl);
  stageEl.appendChild(wrapper);
  return { kind: 'dotmatrix', digitCells, periodEl, prevDigits: null };
}

function createEditorialDisplay(timeEl, showSeconds) {
  timeEl.className = 'time-display time-display--editorial';
  timeEl.dataset.hasSeconds = showSeconds ? 'true' : 'false';
  timeEl.textContent = '';

  const hoursEl = document.createElement('span');
  hoursEl.className = 'clock-editorial-hours';

  const dividerEl = document.createElement('span');
  dividerEl.className = 'clock-editorial-divider';
  dividerEl.textContent = ':';

  const minutesEl = document.createElement('span');
  minutesEl.className = 'clock-editorial-minutes';

  const children = [hoursEl, dividerEl, minutesEl];
  let secondsEl = null;
  if (showSeconds) {
    const secSepEl = document.createElement('span');
    secSepEl.className = 'clock-editorial-sec-sep';
    secSepEl.textContent = ':';
    secondsEl = document.createElement('span');
    secondsEl.className = 'clock-editorial-seconds';
    children.push(secSepEl, secondsEl);
  }

  const periodEl = document.createElement('span');
  periodEl.className = 'clock-period clock-period--editorial';
  periodEl.hidden = true;
  children.push(periodEl);

  timeEl.append(...children);
  return { kind: 'editorial', hoursEl, minutesEl, secondsEl, periodEl };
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
    } else if (style === 'swiss') {
      state = { style, showSeconds, refs: createSwissDisplay(stageEl, timeEl, showSeconds) };
    } else if (style === 'dotmatrix') {
      state = { style, showSeconds, refs: createDotMatrixDisplay(stageEl, timeEl, showSeconds) };
    } else if (style === 'editorial') {
      state = { style, showSeconds, refs: createEditorialDisplay(timeEl, showSeconds) };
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

  if (refs.kind === 'analog' || refs.kind === 'swiss') {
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

  if (refs.kind === 'dotmatrix') {
    updateAccessibleTime(timeEl, parts);
    const digits = (showSeconds
      ? `${parts.hoursStr}${parts.minutesStr}${parts.secondsStr}`
      : `${parts.hoursStr}${parts.minutesStr}`).split('');
    refs.digitCells.forEach((cells, idx) => {
      const nextDigit = digits[idx] || '0';
      if (!Array.isArray(refs.prevDigits) || refs.prevDigits[idx] !== nextDigit) {
        paintDotDigit(cells, nextDigit);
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
    return;
  }

  if (refs.kind === 'editorial') {
    timeEl.dateTime = parts.dateTime;
    refs.hoursEl.textContent = parts.hoursStr;
    refs.minutesEl.textContent = parts.minutesStr;
    if (refs.secondsEl) refs.secondsEl.textContent = parts.secondsStr;
    if (parts.period) {
      refs.periodEl.textContent = ` ${parts.period}`;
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
