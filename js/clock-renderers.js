(() => {
  const CLOCK_STYLES = ['mono', 'serif', 'sans', 'stacked', 'analog', 'flip', 'swiss', 'dotmatrix', 'editorial'];
  const CLOCK_SIZES = ['compact', 'normal', 'large'];
  const CLOCK_RENDER_SCHEMA_VERSION = 2;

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

  const ANALOG_NUMERAL_SPECS = [
    {
      hour: 12,
      shapes: [
        ['path', { d: 'M 70.5 19 H 85 V 56' }],
        ['path', { d: 'M 95.5 28.5 A 10.5 10.5 0 1 1 113.8 34 L 97 52.6 H 125', 'stroke-linejoin': 'bevel' }],
      ],
    },
    { hour: 1, shapes: [['path', { d: 'M 123.5 24 H 138 V 57.5' }]] },
    { hour: 2, shapes: [['path', { d: 'M 147 59.5 A 11 11 0 1 1 166.2 65.3 L 148.5 83.5 H 176.5', 'stroke-linejoin': 'bevel' }]] },
    {
      hour: 3,
      shapes: [
        ['path', { d: 'M 176.5 74.5 A 14.8 14 0 1 1 178 102.5 H 175.5' }],
        ['path', { d: 'M 178 102.5 A 15.4 14.5 0 1 1 174 131.5' }],
      ],
    },
    {
      hour: 4,
      shapes: [
        ['path', { d: 'M 167 107 L 140.5 138.5 H 184.5', 'stroke-linejoin': 'bevel' }],
        ['path', { d: 'M 165.5 121 V 163.5' }],
      ],
    },
    {
      hour: 5,
      shapes: [
        ['path', { d: 'M 127.5 136 V 161' }],
        ['path', { d: 'M 127.5 159.5 A 14.2 14.2 0 1 1 140 178.5' }],
      ],
    },
    {
      hour: 6,
      shapes: [
        ['circle', { cx: 100, cy: 171.5, r: 16.5 }],
        ['line', { x1: 86.5, y1: 161.5, x2: 106.8, y2: 134.5 }],
      ],
    },
    { hour: 7, shapes: [['path', { d: 'M 75.5 133 H 95.5 L 79 151', 'stroke-linejoin': 'bevel' }]] },
    {
      hour: 8,
      shapes: [
        ['circle', { cx: 57, cy: 136, r: 9 }],
        ['circle', { cx: 57, cy: 160.8, r: 15.8 }],
      ],
    },
    {
      hour: 9,
      shapes: [
        ['circle', { cx: 31.5, cy: 111.5, r: 16 }],
        ['line', { x1: 42.8, y1: 122.8, x2: 21, y2: 144.6 }],
      ],
    },
    {
      hour: 10,
      shapes: [
        ['path', { d: 'M 19 59.5 H 30 V 88' }],
        ['circle', { cx: 52.5, cy: 76.5, r: 13.5 }],
      ],
    },
    {
      hour: 11,
      shapes: [
        ['path', { d: 'M 34 39 H 45.5 V 55.5' }],
        ['path', { d: 'M 50 26.5 H 63 V 55.5' }],
      ],
    },
  ];

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function prefersReducedMotion() {
    return typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia(REDUCED_MOTION_QUERY).matches;
  }

  function formatClockParts(date, { clockFormat = '24h', showSeconds = false } = {}) {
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

  function applySecondHandRotation(handEl, deg, { instant = false } = {}) {
    if (!handEl) return;
    if (handEl.style?.setProperty) {
      if (instant && handEl.classList) {
        handEl.classList.add('is-instant');
      }
      handEl.style.transformOrigin = '100px 100px';
      handEl.style.transform = `rotate(${deg}deg)`;
      if (instant && handEl.classList) {
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              handEl.classList.remove('is-instant');
            });
          });
        } else {
          handEl.classList.remove('is-instant');
        }
      }
    } else {
      handEl.setAttribute('transform', `rotate(${deg} 100 100)`);
    }
  }

  function createTextDisplay(timeEl, style, showSeconds) {
    timeEl.className = `time-display time-display--${style}`;
    timeEl.dataset.hasSeconds = showSeconds ? 'true' : 'false';
    timeEl.dataset.hasPeriod = 'false';
    timeEl.textContent = '';

    const mainEl = document.createElement('span');
    mainEl.className = 'clock-main';
    mainEl.setAttribute('aria-hidden', 'true');

    const hoursEl = document.createElement('span');
    hoursEl.className = 'clock-hours';

    const sepEl = document.createElement('span');
    sepEl.className = 'clock-sep';
    sepEl.textContent = ':';

    const minutesEl = document.createElement('span');
    minutesEl.className = 'clock-minutes';

    mainEl.append(hoursEl, sepEl, minutesEl);

    const metaEl = document.createElement('span');
    metaEl.className = 'clock-meta';
    metaEl.setAttribute('aria-hidden', 'true');
    metaEl.hidden = !showSeconds;

    const secondsWrapEl = document.createElement('span');
    secondsWrapEl.className = 'clock-seconds-wrap';
    secondsWrapEl.hidden = !showSeconds;

    const secSepEl = document.createElement('span');
    secSepEl.className = 'clock-sec-sep';
    secSepEl.textContent = showSeconds ? ':' : '';

    const secondsEl = document.createElement('span');
    secondsEl.className = 'clock-seconds';
    secondsWrapEl.append(secSepEl, secondsEl);

    const periodEl = document.createElement('span');
    periodEl.className = 'clock-period';
    periodEl.hidden = true;

    metaEl.append(secondsWrapEl, periodEl);
    timeEl.append(mainEl, metaEl);
    return {
      kind: 'text',
      mainEl,
      hoursEl,
      sepEl,
      minutesEl,
      metaEl,
      secondsWrapEl,
      secSepEl,
      secondsEl,
      periodEl,
    };
  }

  function createStackedDisplay(timeEl, showSeconds) {
    timeEl.className = 'time-display time-display--stacked';
    timeEl.dataset.hasSeconds = showSeconds ? 'true' : 'false';
    timeEl.dataset.hasPeriod = 'false';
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
    delete timeEl.dataset?.hasPeriod;
    timeEl.className = 'time-display visually-hidden';

    const wrapper = document.createElement('div');
    wrapper.className = 'clock-analog';
    wrapper.setAttribute('aria-hidden', 'true');

    const svg = createSvgNode('svg', {
      class: 'clock-analog-svg',
      viewBox: '0 0 200 200',
    });

    svg.appendChild(createSvgNode('circle', {
      class: 'clock-analog-face',
      cx: 100,
      cy: 100,
      r: 98.5,
    }));

    const numeralsGroup = createSvgNode('g', {
      class: 'clock-analog-numerals',
    });
    ANALOG_NUMERAL_SPECS.forEach(({ hour, shapes }) => {
      const numGroup = createSvgNode('g', {
        class: 'clock-analog-num',
        'data-hour': hour,
      });
      shapes.forEach(([tag, attrs]) => {
        numGroup.appendChild(createSvgNode(tag, attrs));
      });
      numeralsGroup.appendChild(numGroup);
    });
    svg.appendChild(numeralsGroup);

    const hourHand = createSvgNode('g', {
      class: 'clock-analog-hand-group clock-analog-hand-group--hour',
    });
    hourHand.append(
      createSvgNode('line', {
        class: 'clock-analog-hand-halo clock-analog-hand-halo--hour',
        x1: 100,
        y1: 113,
        x2: 100,
        y2: 62,
      }),
      createSvgNode('line', {
        class: 'clock-analog-hand clock-analog-hand--hour',
        x1: 100,
        y1: 113,
        x2: 100,
        y2: 62,
      }),
    );

    const minuteHand = createSvgNode('path', {
      class: 'clock-analog-hand clock-analog-hand--minute',
      d: 'M 97.4 114 L 98.7 28 A 1.3 1.3 0 0 1 101.3 28 L 102.6 114 Z',
    });
    svg.append(hourHand, minuteHand);

    let secondHand = null;
    if (showSeconds) {
      secondHand = createSvgNode('line', {
        class: 'clock-analog-hand clock-analog-hand--second',
        x1: 100,
        y1: 118,
        x2: 100,
        y2: 16,
      });
      svg.appendChild(secondHand);
    }

    svg.appendChild(createSvgNode('circle', {
      class: 'clock-analog-pivot',
      cx: 100,
      cy: 100,
      r: 3.9,
    }));

    const periodEl = document.createElement('span');
    periodEl.className = 'clock-period clock-period--analog';
    periodEl.hidden = true;

    wrapper.append(svg, periodEl);
    stageEl.appendChild(wrapper);
    return {
      kind: 'analog',
      hourHand,
      minuteHand,
      secondHand,
      periodEl,
      cumulativeSecondDeg: null,
      lastSecond: null,
      lastUpdateTs: null,
    };
  }

  function createFlipDigitCard() {
    const card = document.createElement('span');
    card.className = 'clock-flip-card';

    const top = document.createElement('span');
    top.className = 'clock-flip-top';
    const bottom = document.createElement('span');
    bottom.className = 'clock-flip-bottom';
    const flapTop = document.createElement('span');
    flapTop.className = 'clock-flip-flap-top';
    flapTop.setAttribute('aria-hidden', 'true');
    flapTop.hidden = true;
    const flapBottom = document.createElement('span');
    flapBottom.className = 'clock-flip-flap-bottom';
    flapBottom.setAttribute('aria-hidden', 'true');
    flapBottom.hidden = true;
    const hinge = document.createElement('span');
    hinge.className = 'clock-flip-hinge';
    hinge.setAttribute('aria-hidden', 'true');

    const slot = {
      card,
      top,
      bottom,
      flapTop,
      flapBottom,
      currentDigit: '0',
      finishTimer: null,
      isFlipping: false,
    };

    const finishFlip = () => {
      if (slot.finishTimer) {
        clearTimeout(slot.finishTimer);
        slot.finishTimer = null;
      }
      slot.bottom.textContent = slot.currentDigit;
      slot.flapTop.textContent = slot.currentDigit;
      slot.flapBottom.textContent = slot.currentDigit;
      slot.flapTop.hidden = true;
      slot.flapBottom.hidden = true;
      if (slot.isFlipping) {
        slot.isFlipping = false;
        slot.card.classList.remove('is-flipping');
      }
    };
    slot.finishFlip = finishFlip;

    flapBottom.addEventListener('animationend', finishFlip);

    card.append(top, bottom, flapTop, flapBottom, hinge);
    return slot;
  }

  function createFlipSeparator(isSeconds = false) {
    const sep = document.createElement('span');
    sep.className = isSeconds ? 'clock-flip-sep clock-flip-sep--seconds' : 'clock-flip-sep';
    sep.textContent = ':';
    return sep;
  }

  function createFlipDisplay(stageEl, timeEl, showSeconds) {
    delete timeEl.dataset?.hasSeconds;
    delete timeEl.dataset?.hasPeriod;
    timeEl.className = 'time-display visually-hidden';

    const wrapper = document.createElement('div');
    wrapper.className = 'clock-flip';
    wrapper.dataset.hasSeconds = showSeconds ? 'true' : 'false';
    wrapper.setAttribute('aria-hidden', 'true');

    const cards = [];
    const units = showSeconds ? ['hours', 'minutes', 'seconds'] : ['hours', 'minutes'];
    for (let g = 0; g < units.length; g += 1) {
      if (g > 0) wrapper.appendChild(createFlipSeparator(g === 2));
      const groupEl = document.createElement('span');
      groupEl.className = g === 2 ? 'clock-flip-group clock-flip-group--seconds' : 'clock-flip-group';
      groupEl.dataset.unit = units[g];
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
    delete timeEl.dataset?.hasPeriod;
    timeEl.className = 'time-display visually-hidden';

    const wrapper = document.createElement('div');
    wrapper.className = 'clock-swiss';
    wrapper.setAttribute('aria-hidden', 'true');

    const svg = createSvgNode('svg', {
      class: 'clock-swiss-svg',
      viewBox: '0 0 200 200',
    });

    svg.appendChild(createSvgNode('circle', {
      class: 'clock-swiss-face',
      cx: 100,
      cy: 100,
      r: 98.5,
    }));

    for (let h = 1; h <= 12; h += 1) {
      const angle = (h * 30 - 90) * (Math.PI / 180);
      const isQuarter = h % 3 === 0;
      const isDouble = h >= 10;
      const radius = isDouble ? 79.5 : 81.5;
      const xOffset = h === 11 ? -3.2 : (h === 1 ? 1.8 : 0);
      const classes = ['clock-swiss-num'];
      if (isQuarter) classes.push('clock-swiss-num--quarter');
      if (isDouble) classes.push('clock-swiss-num--double');
      const label = createSvgNode('text', {
        class: classes.join(' '),
        x: (100 + radius * Math.cos(angle) + xOffset).toFixed(2),
        y: (100 + radius * Math.sin(angle)).toFixed(2),
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
      });
      label.textContent = String(h);
      svg.appendChild(label);
    }

    const hourHand = createSvgNode('g', {
      class: 'clock-swiss-hand-group clock-swiss-hand-group--hour',
    });
    hourHand.append(
      createSvgNode('line', {
        class: 'clock-swiss-hand-halo clock-swiss-hand-halo--hour',
        x1: 100,
        y1: 113,
        x2: 100,
        y2: 60,
      }),
      createSvgNode('line', {
        class: 'clock-swiss-hand clock-swiss-hand--hour',
        x1: 100,
        y1: 113,
        x2: 100,
        y2: 60,
      }),
    );

    const minuteHand = createSvgNode('g', {
      class: 'clock-swiss-hand-group clock-swiss-hand-group--minute',
    });
    minuteHand.append(
      createSvgNode('line', {
        class: 'clock-swiss-hand-halo clock-swiss-hand-halo--minute',
        x1: 100,
        y1: 116,
        x2: 100,
        y2: 30,
      }),
      createSvgNode('line', {
        class: 'clock-swiss-hand clock-swiss-hand--minute',
        x1: 100,
        y1: 116,
        x2: 100,
        y2: 30,
      }),
    );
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
          y1: 118,
          x2: 100,
          y2: 24,
        }),
        createSvgNode('circle', {
          class: 'clock-swiss-second-tip',
          cx: 100,
          cy: 28,
          r: 3.4,
        }),
      );
      svg.appendChild(secondHand);
    }

    svg.appendChild(createSvgNode('circle', {
      class: 'clock-swiss-pivot',
      cx: 100,
      cy: 100,
      r: 4.3,
    }));

    svg.appendChild(createSvgNode('circle', {
      class: 'clock-swiss-pivot-core',
      cx: 100,
      cy: 100,
      r: 1.4,
    }));

    const periodEl = document.createElement('span');
    periodEl.className = 'clock-period clock-period--swiss';
    periodEl.hidden = true;

    wrapper.append(svg, periodEl);
    stageEl.appendChild(wrapper);
    return {
      kind: 'swiss',
      hourHand,
      minuteHand,
      secondHand,
      periodEl,
      cumulativeSecondDeg: null,
      lastSecond: null,
      lastUpdateTs: null,
    };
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
          r: '3.35',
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
    delete timeEl.dataset?.hasPeriod;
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
      createSvgNode('circle', { class: 'clock-dot is-on', cx: '101', cy: '21.6', r: '3.35' }),
      createSvgNode('circle', { class: 'clock-dot is-on', cx: '101', cy: '38.4', r: '3.35' }),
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
    timeEl.dataset.hasPeriod = 'false';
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

  function renderClockInto(stageEl, parts, { clockStyle = 'sans', showSeconds = false, instant = false } = {}) {
    if (!stageEl) return;
    const style = CLOCK_STYLES.includes(clockStyle) ? clockStyle : 'sans';

    if (stageEl.id === 'time' && !stageEl.querySelector('#time')) {
      stageEl.dateTime = parts.dateTime;
      stageEl.textContent = parts.period ? `${parts.text} ${parts.period}` : parts.text;
      return;
    }

    const timeEl = ensureTimeElement(stageEl);
    let state = stageEl._clockRenderState;
    const needsRebuild = !state
      || state.schemaVersion !== CLOCK_RENDER_SCHEMA_VERSION
      || state.style !== style
      || state.showSeconds !== showSeconds;

    if (needsRebuild) {
      if (state?.refs?.kind === 'flip' && Array.isArray(state.refs.cards)) {
        state.refs.cards.forEach((slot) => {
          if (slot.finishTimer) clearTimeout(slot.finishTimer);
        });
      }
      clearNonTimeChildren(stageEl, timeEl);
      timeEl.removeAttribute('aria-label');
      if (style === 'stacked') {
        state = { schemaVersion: CLOCK_RENDER_SCHEMA_VERSION, style, showSeconds, refs: createStackedDisplay(timeEl, showSeconds) };
      } else if (style === 'analog') {
        state = { schemaVersion: CLOCK_RENDER_SCHEMA_VERSION, style, showSeconds, refs: createAnalogDisplay(stageEl, timeEl, showSeconds) };
      } else if (style === 'flip') {
        state = { schemaVersion: CLOCK_RENDER_SCHEMA_VERSION, style, showSeconds, refs: createFlipDisplay(stageEl, timeEl, showSeconds) };
      } else if (style === 'swiss') {
        state = { schemaVersion: CLOCK_RENDER_SCHEMA_VERSION, style, showSeconds, refs: createSwissDisplay(stageEl, timeEl, showSeconds) };
      } else if (style === 'dotmatrix') {
        state = { schemaVersion: CLOCK_RENDER_SCHEMA_VERSION, style, showSeconds, refs: createDotMatrixDisplay(stageEl, timeEl, showSeconds) };
      } else if (style === 'editorial') {
        state = { schemaVersion: CLOCK_RENDER_SCHEMA_VERSION, style, showSeconds, refs: createEditorialDisplay(timeEl, showSeconds) };
      } else {
        state = { schemaVersion: CLOCK_RENDER_SCHEMA_VERSION, style, showSeconds, refs: createTextDisplay(timeEl, style, showSeconds) };
      }
      stageEl._clockRenderState = state;
    }

    const { refs } = state;
    if (refs.kind === 'text') {
      timeEl.dateTime = parts.dateTime;
      timeEl.setAttribute('aria-label', parts.period ? `${parts.text} ${parts.period}` : parts.text);
      timeEl.dataset.hasSeconds = showSeconds ? 'true' : 'false';
      timeEl.dataset.hasPeriod = parts.period ? 'true' : 'false';
      refs.hoursEl.textContent = parts.hoursStr;
      refs.minutesEl.textContent = parts.minutesStr;
      refs.secSepEl.textContent = showSeconds ? ':' : '';
      refs.secondsEl.textContent = showSeconds ? parts.secondsStr : '';
      refs.secondsWrapEl.hidden = !showSeconds;
      if (parts.period) {
        refs.periodEl.textContent = ` ${parts.period}`;
        refs.periodEl.hidden = false;
      } else {
        refs.periodEl.textContent = '';
        refs.periodEl.hidden = true;
      }
      refs.metaEl.hidden = !showSeconds && !parts.period;
      return;
    }

    if (refs.kind === 'stacked') {
      timeEl.dateTime = parts.dateTime;
      timeEl.dataset.hasSeconds = showSeconds ? 'true' : 'false';
      timeEl.dataset.hasPeriod = parts.period ? 'true' : 'false';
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
      const minuteDeg = parts.minutes * 6 + (showSeconds ? parts.seconds * 0.1 : 0);
      const hourDeg = (parts.hours24 % 12) * 30 + parts.minutes * 0.5;
      refs.hourHand.setAttribute('transform', `rotate(${hourDeg} 100 100)`);
      refs.minuteHand.setAttribute('transform', `rotate(${minuteDeg} 100 100)`);
      if (refs.secondHand) {
        const nowTs = Date.now();
        const elapsedMs = refs.lastUpdateTs == null ? 0 : (nowTs - refs.lastUpdateTs);
        let deltaSec = refs.lastSecond == null ? 0 : (parts.seconds - refs.lastSecond);
        if (deltaSec < 0) deltaSec += 60;
        const shouldJump = instant || refs.lastSecond == null || elapsedMs > 2000 || deltaSec > 2;
        if (shouldJump) {
          refs.cumulativeSecondDeg = parts.seconds * 6;
          applySecondHandRotation(refs.secondHand, refs.cumulativeSecondDeg, { instant: true });
        } else if (deltaSec > 0) {
          refs.cumulativeSecondDeg += deltaSec * 6;
          applySecondHandRotation(refs.secondHand, refs.cumulativeSecondDeg, { instant: prefersReducedMotion() });
        }
        refs.lastSecond = parts.seconds;
        refs.lastUpdateTs = nowTs;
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
      timeEl.dataset.hasSeconds = showSeconds ? 'true' : 'false';
      timeEl.dataset.hasPeriod = parts.period ? 'true' : 'false';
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
      const animateChanges = !instant && Array.isArray(refs.prevDigits) && !prefersReducedMotion();
      const hasLiveCss = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function';

      refs.cards.forEach((slot, idx) => {
        const nextDigit = digits[idx] || '0';
        const prevDigit = Array.isArray(refs.prevDigits) ? refs.prevDigits[idx] : nextDigit;
        const changed = animateChanges && prevDigit !== nextDigit;
        slot.currentDigit = nextDigit;
        if (slot.finishTimer) {
          clearTimeout(slot.finishTimer);
          slot.finishTimer = null;
        }
        if (!changed) {
          slot.top.textContent = nextDigit;
          slot.bottom.textContent = nextDigit;
          slot.flapTop.textContent = nextDigit;
          slot.flapBottom.textContent = nextDigit;
          slot.flapTop.hidden = true;
          slot.flapBottom.hidden = true;
          if (slot.isFlipping) {
            slot.isFlipping = false;
            slot.card.classList.remove('is-flipping');
          }
        } else {
          if (slot.isFlipping) {
            slot.card.classList.remove('is-flipping');
          }
          slot.top.textContent = nextDigit;
          slot.bottom.textContent = prevDigit;
          slot.flapTop.textContent = prevDigit;
          slot.flapBottom.textContent = nextDigit;
          slot.flapTop.hidden = false;
          slot.flapBottom.hidden = false;
          void slot.card.offsetWidth;
          slot.isFlipping = true;
          slot.card.classList.add('is-flipping');
          if (hasLiveCss) {
            slot.finishTimer = setTimeout(() => {
              slot.finishFlip();
            }, 520);
          }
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

  const api = Object.freeze({
    CLOCK_STYLES: Object.freeze([...CLOCK_STYLES]),
    CLOCK_SIZES: Object.freeze([...CLOCK_SIZES]),
    CLOCK_RENDER_SCHEMA_VERSION,
    formatClockParts,
    renderClockInto,
  });

  window.__willowClockRenderers = api;
})();
