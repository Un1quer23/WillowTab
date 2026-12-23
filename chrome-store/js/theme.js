(() => {
  const STORAGE_KEY = 'theme';
  const DEFAULT_LIGHT_PALETTE = 'sky-aero';
  const DEFAULT_DARK_PALETTE = 'midnight-aero';
  const CLOCK_STYLES = ['mono', 'serif', 'sans', 'stacked', 'analog', 'flip', 'swiss', 'dotmatrix', 'editorial'];
  const DEFAULT_CLOCK_STYLE = 'sans';
  const CLOCK_SIZES = ['compact', 'normal', 'large'];
  const DEFAULT_CLOCK_SIZE = 'normal';
  const CLOCK_RENDER_SCHEMA_VERSION = 2;
  const DEFAULT_OVERLAY_STRENGTH = window.__willowPreferences?.defaultOverlayStrength ?? 5;
  const defaultReadabilityStrength = window.__willowPreferences?.defaultReadabilityStrength ?? 100;
  const DEFAULT_SHADOW_STRENGTH = window.__willowPreferences?.defaultShadowStrength ?? 20;
  const normalizeReadabilityStrength = window.__willowPreferences?.normalizeReadabilityStrength
    || ((value) => {
      if (value == null || value === '') return defaultReadabilityStrength;
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return defaultReadabilityStrength;
      return Math.round(Math.min(100, Math.max(0, numeric)) / 5) * 5;
    });
  const normalizeOverlayStrength = window.__willowPreferences?.normalizeOverlayStrength
    || ((value) => {
      if (value == null || value === '') return DEFAULT_OVERLAY_STRENGTH;
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return DEFAULT_OVERLAY_STRENGTH;
      return Math.round(Math.min(50, Math.max(0, numeric)) / 5) * 5;
    });
  const normalizeShadowStrength = window.__willowPreferences?.normalizeShadowStrength
    || ((value) => {
      if (value == null || value === '') return DEFAULT_SHADOW_STRENGTH;
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return DEFAULT_SHADOW_STRENGTH;
      return Math.round(Math.min(50, Math.max(0, numeric)) / 5) * 5;
    });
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
  const SEARCH_GLASS_STYLES = ['crystal', 'classic', 'minimal'];
  const DEFAULT_SEARCH_GLASS_STYLE = 'minimal';
  const FONT_STACKS = {
    system: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI Variable', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', 'Noto Sans SC', 'Source Han Sans SC', 'Source Han Sans CN', 'HarmonyOS Sans SC', 'MiSans', 'Microsoft YaHei', system-ui, sans-serif",
    serif: "'Charter', 'Iowan Old Style', Georgia, 'Times New Roman', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', 'Noto Sans SC', 'Source Han Sans SC', 'Source Han Sans CN', 'HarmonyOS Sans SC', 'MiSans', 'Microsoft YaHei', serif",
    mono: "'SF Mono', 'Cascadia Mono', 'JetBrains Mono', 'Fira Code', 'Menlo', 'Consolas', 'Courier New', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', 'Noto Sans SC', 'Source Han Sans SC', 'Source Han Sans CN', 'HarmonyOS Sans SC', 'MiSans', 'Microsoft YaHei', monospace",
  };
  const LIGHT_PALETTE_IDS = ['sky-aero', 'aqua-mint', 'meadow-breeze', 'morning-pearl', 'iris-mist', 'sunlit-peach'];
  const DARK_PALETTE_IDS = ['midnight-aero', 'aurora-teal', 'twilight-iris', 'obsidian-glass'];
  const LEGACY_LIGHT_MAP = {
    sage: 'meadow-breeze',
    'warm-oat': 'morning-pearl',
    'mist-pine': 'aqua-mint',
    'mist-blue': 'sky-aero',
    'soft-lavender': 'iris-mist',
    'soft-clay': 'sunlit-peach',
  };
  const LEGACY_DARK_MAP = {
    'warm-charcoal': 'obsidian-glass',
    'deep-pine': 'aurora-teal',
    'night-slate': 'midnight-aero',
    'dusk-plum': 'twilight-iris',
  };
  const LEGACY_HEX_TO_PALETTE = {
    '#cfdce8': 'sky-aero',
    '#cbe0de': 'aqua-mint',
    '#d3e0d3': 'meadow-breeze',
    '#dde3ea': 'morning-pearl',
    '#d8dae9': 'iris-mist',
    '#e8dcd3': 'sunlit-peach',
    '#b8e2fb': 'sky-aero',
    '#b0ebe6': 'aqua-mint',
    '#c2eab8': 'meadow-breeze',
    '#d9e7f5': 'morning-pearl',
    '#cfd6f7': 'iris-mist',
    '#fbdac4': 'sunlit-peach',
    '#bfbb98': 'meadow-breeze',
    '#e7e1d3': 'morning-pearl',
    '#c9d5cf': 'aqua-mint',
    '#c8d4e3': 'sky-aero',
    '#d7cedc': 'iris-mist',
    '#ddbfb2': 'sunlit-peach',
  };

  const html = document.documentElement;
  const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

  function getTheme() {
    try {
      const storedTheme = localStorage.getItem(STORAGE_KEY);
      return storedTheme === 'light' || storedTheme === 'dark' ? storedTheme : 'auto';
    } catch (_) {
      return 'auto';
    }
  }

  function resolveColorScheme(theme) {
    return theme === 'auto' ? (mediaQuery.matches ? 'dark' : 'light') : theme;
  }

  function syncThemeAttributes(theme) {
    if (theme === 'light' || theme === 'dark') {
      html.setAttribute('data-theme', theme);
    } else {
      html.removeAttribute('data-theme');
    }
    html.setAttribute('data-color-scheme', resolveColorScheme(theme));
  }

  function resolvePalette(colorScheme, prefs) {
    if (colorScheme === 'dark') {
      if (DARK_PALETTE_IDS.includes(prefs?.darkPalette)) return prefs.darkPalette;
      if (LEGACY_DARK_MAP[prefs?.darkPalette]) return LEGACY_DARK_MAP[prefs.darkPalette];
      return DEFAULT_DARK_PALETTE;
    }
    if (LIGHT_PALETTE_IDS.includes(prefs?.lightPalette)) return prefs.lightPalette;
    if (LEGACY_LIGHT_MAP[prefs?.lightPalette]) return LEGACY_LIGHT_MAP[prefs.lightPalette];
    if (typeof prefs?.bgColor === 'string') {
      const mapped = LEGACY_HEX_TO_PALETTE[prefs.bgColor.trim().toLowerCase()];
      if (mapped) return mapped;
    }
    return DEFAULT_LIGHT_PALETTE;
  }

  function syncPalette(prefs = window.__willowPreferences?.read()) {
    const scheme = html.getAttribute('data-color-scheme') || resolveColorScheme(getTheme());
    const palette = resolvePalette(scheme, prefs);
    html.setAttribute('data-palette', palette);
    return palette;
  }

  function applyTheme(theme) {
    const normalizedTheme = theme === 'light' || theme === 'dark' ? theme : 'auto';
    try {
      localStorage.setItem(STORAGE_KEY, normalizedTheme);
    } catch (_) {}
    syncThemeAttributes(normalizedTheme);
    syncPalette();
  }

  function setClockStyle(style) {
    html.dataset.clockStyle = CLOCK_STYLES.includes(style) ? style : DEFAULT_CLOCK_STYLE;
  }

  function normalizeClockSize(size) {
    return CLOCK_SIZES.includes(size) ? size : DEFAULT_CLOCK_SIZE;
  }

  function setClockSize(size) {
    html.dataset.clockSize = normalizeClockSize(size);
  }

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function resolveStartupClockConfig(prefs = {}, library = {}) {
    const rawStyle = prefs?.clockStyle ?? library?.clockStyle;
    const clockStyle = CLOCK_STYLES.includes(rawStyle) ? rawStyle : DEFAULT_CLOCK_STYLE;
    const clockSize = normalizeClockSize(prefs?.clockSize ?? library?.clockSize);
    const clockFormat = prefs?.clockFormat === '12h' ? '12h' : '24h';
    const showSeconds = prefs?.showSeconds === true;
    return { clockStyle, clockSize, clockFormat, showSeconds };
  }

  function formatStartupClockParts(date, { clockFormat, showSeconds }) {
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
    return { hours24, minutes, seconds, hoursStr, minutesStr, secondsStr, period, text, dateTime };
  }

  function createSvgNode(tag, attrs = {}) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs).forEach(([key, val]) => node.setAttribute(key, String(val)));
    return node;
  }

  function setStartupSecondHandRotation(handEl, deg) {
    if (!handEl) return;
    if (handEl.style?.setProperty) {
      handEl.style.setProperty('--sec-deg', `${deg}deg`);
      handEl.style.transformOrigin = '100px 100px';
      handEl.style.transform = `rotate(${deg}deg)`;
    } else {
      handEl.setAttribute('transform', `rotate(${deg} 100 100)`);
    }
  }

  function hydrateStartupClock(sectionEl, stageEl, config) {
    const timeEl = stageEl.querySelector('#time');
    if (!timeEl) return false;

    const style = config.clockStyle;
    const showSeconds = config.showSeconds;
    const nowDate = new Date();
    const nowTs = nowDate.getTime();
    const parts = formatStartupClockParts(nowDate, config);
    sectionEl.dataset.clockStyle = style;
    html.dataset.clockStyle = style;
    setClockSize(config.clockSize);

    Array.from(stageEl.children).forEach((child) => {
      if (child !== timeEl) child.remove();
    });

    if (style === 'stacked') {
      timeEl.className = 'time-display time-display--stacked';
      timeEl.dataset.hasSeconds = showSeconds ? 'true' : 'false';
      timeEl.dataset.hasPeriod = parts.period ? 'true' : 'false';
      timeEl.textContent = '';
      timeEl.dateTime = parts.dateTime;

      const hoursEl = document.createElement('span');
      hoursEl.className = 'clock-stacked-hours';
      hoursEl.textContent = parts.hoursStr;

      const minutesRowEl = document.createElement('span');
      minutesRowEl.className = 'clock-stacked-bottom';
      const minutesEl = document.createElement('span');
      minutesEl.className = 'clock-stacked-minutes';
      minutesEl.textContent = parts.minutesStr;
      minutesRowEl.appendChild(minutesEl);

      let secondsEl = null;
      if (showSeconds) {
        secondsEl = document.createElement('span');
        secondsEl.className = 'clock-stacked-seconds';
        secondsEl.textContent = parts.secondsStr;
        minutesRowEl.appendChild(secondsEl);
      }

      const periodEl = document.createElement('span');
      periodEl.className = 'clock-period clock-period--stacked';
      periodEl.textContent = parts.period || '';
      periodEl.hidden = !parts.period;

      timeEl.append(hoursEl, minutesRowEl, periodEl);
      stageEl._clockRenderState = {
        schemaVersion: CLOCK_RENDER_SCHEMA_VERSION,
        style,
        showSeconds,
        refs: { kind: 'stacked', hoursEl, minutesEl, secondsEl, periodEl },
      };
    } else if (style === 'analog') {
      delete timeEl.dataset.hasSeconds;
      delete timeEl.dataset.hasPeriod;
      timeEl.className = 'time-display visually-hidden';
      timeEl.dateTime = parts.dateTime;
      timeEl.textContent = parts.period ? `${parts.text} ${parts.period}` : parts.text;

      const wrapper = document.createElement('div');
      wrapper.className = 'clock-analog';
      wrapper.setAttribute('aria-hidden', 'true');
      const svg = createSvgNode('svg', { class: 'clock-analog-svg', viewBox: '0 0 200 200' });
      svg.appendChild(createSvgNode('circle', { class: 'clock-analog-face', cx: 100, cy: 100, r: 98.5 }));
      const numeralsGroup = createSvgNode('g', { class: 'clock-analog-numerals' });
      ANALOG_NUMERAL_SPECS.forEach(({ hour, shapes }) => {
        const numGroup = createSvgNode('g', { class: 'clock-analog-num', 'data-hour': hour });
        shapes.forEach(([tag, attrs]) => {
          numGroup.appendChild(createSvgNode(tag, attrs));
        });
        numeralsGroup.appendChild(numGroup);
      });
      svg.appendChild(numeralsGroup);
      const secondDeg = parts.seconds * 6;
      const minuteDeg = parts.minutes * 6 + (showSeconds ? parts.seconds * 0.1 : 0);
      const hourDeg = (parts.hours24 % 12) * 30 + parts.minutes * 0.5;
      const hourHand = createSvgNode('g', {
        class: 'clock-analog-hand-group clock-analog-hand-group--hour',
        transform: `rotate(${hourDeg} 100 100)`,
      });
      hourHand.append(
        createSvgNode('line', { class: 'clock-analog-hand-halo clock-analog-hand-halo--hour', x1: 100, y1: 113, x2: 100, y2: 62 }),
        createSvgNode('line', { class: 'clock-analog-hand clock-analog-hand--hour', x1: 100, y1: 113, x2: 100, y2: 62 }),
      );
      const minuteHand = createSvgNode('path', {
        class: 'clock-analog-hand clock-analog-hand--minute',
        d: 'M 97.4 114 L 98.7 28 A 1.3 1.3 0 0 1 101.3 28 L 102.6 114 Z',
        transform: `rotate(${minuteDeg} 100 100)`,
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
        setStartupSecondHandRotation(secondHand, secondDeg);
        svg.appendChild(secondHand);
      }
      svg.appendChild(createSvgNode('circle', { class: 'clock-analog-pivot', cx: 100, cy: 100, r: 3.9 }));

      const periodEl = document.createElement('span');
      periodEl.className = 'clock-period clock-period--analog';
      periodEl.textContent = parts.period || '';
      periodEl.hidden = !parts.period;
      wrapper.append(svg, periodEl);
      stageEl.appendChild(wrapper);
      stageEl._clockRenderState = {
        schemaVersion: CLOCK_RENDER_SCHEMA_VERSION,
        style,
        showSeconds,
        refs: {
          kind: 'analog',
          hourHand,
          minuteHand,
          secondHand,
          periodEl,
          cumulativeSecondDeg: showSeconds ? secondDeg : null,
          lastSecond: showSeconds ? parts.seconds : null,
          lastUpdateTs: showSeconds ? nowTs : null,
        },
      };
    } else if (style === 'flip') {
      delete timeEl.dataset.hasSeconds;
      delete timeEl.dataset.hasPeriod;
      timeEl.className = 'time-display visually-hidden';
      timeEl.dateTime = parts.dateTime;
      timeEl.textContent = parts.period ? `${parts.text} ${parts.period}` : parts.text;

      const wrapper = document.createElement('div');
      wrapper.className = 'clock-flip';
      wrapper.dataset.hasSeconds = showSeconds ? 'true' : 'false';
      wrapper.setAttribute('aria-hidden', 'true');
      const digits = (showSeconds
        ? `${parts.hoursStr}${parts.minutesStr}${parts.secondsStr}`
        : `${parts.hoursStr}${parts.minutesStr}`).split('');
      const cards = [];
      const units = showSeconds ? ['hours', 'minutes', 'seconds'] : ['hours', 'minutes'];
      for (let g = 0; g < units.length; g += 1) {
        if (g > 0) {
          const sep = document.createElement('span');
          sep.className = g === 2 ? 'clock-flip-sep clock-flip-sep--seconds' : 'clock-flip-sep';
          sep.textContent = ':';
          wrapper.appendChild(sep);
        }
        const groupEl = document.createElement('span');
        groupEl.className = g === 2 ? 'clock-flip-group clock-flip-group--seconds' : 'clock-flip-group';
        groupEl.dataset.unit = units[g];
        for (let d = 0; d < 2; d += 1) {
          const digit = digits[cards.length] || '0';
          const card = document.createElement('span');
          card.className = 'clock-flip-card';
          const top = document.createElement('span');
          top.className = 'clock-flip-top';
          top.textContent = digit;
          const bottom = document.createElement('span');
          bottom.className = 'clock-flip-bottom';
          bottom.textContent = digit;
          const flapTop = document.createElement('span');
          flapTop.className = 'clock-flip-flap-top';
          flapTop.setAttribute('aria-hidden', 'true');
          flapTop.textContent = digit;
          flapTop.hidden = true;
          const flapBottom = document.createElement('span');
          flapBottom.className = 'clock-flip-flap-bottom';
          flapBottom.setAttribute('aria-hidden', 'true');
          flapBottom.textContent = digit;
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
            currentDigit: digit,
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
          cards.push(slot);
          groupEl.appendChild(card);
        }
        wrapper.appendChild(groupEl);
      }

      const periodEl = document.createElement('span');
      periodEl.className = 'clock-period clock-period--flip';
      periodEl.textContent = parts.period || '';
      periodEl.hidden = !parts.period;
      wrapper.appendChild(periodEl);
      stageEl.appendChild(wrapper);
      stageEl._clockRenderState = {
        schemaVersion: CLOCK_RENDER_SCHEMA_VERSION,
        style,
        showSeconds,
        refs: { kind: 'flip', cards, periodEl, prevDigits: digits },
      };
    } else if (style === 'swiss') {
      delete timeEl.dataset.hasSeconds;
      delete timeEl.dataset.hasPeriod;
      timeEl.className = 'time-display visually-hidden';
      timeEl.dateTime = parts.dateTime;
      timeEl.textContent = parts.period ? `${parts.text} ${parts.period}` : parts.text;

      const wrapper = document.createElement('div');
      wrapper.className = 'clock-swiss';
      wrapper.setAttribute('aria-hidden', 'true');

      const svg = createSvgNode('svg', { class: 'clock-swiss-svg', viewBox: '0 0 200 200' });
      svg.appendChild(createSvgNode('circle', { class: 'clock-swiss-face', cx: 100, cy: 100, r: 98.5 }));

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

      const secondDeg = parts.seconds * 6;
      const minuteDeg = parts.minutes * 6 + (showSeconds ? parts.seconds * 0.1 : 0);
      const hourDeg = (parts.hours24 % 12) * 30 + parts.minutes * 0.5;
      const hourHand = createSvgNode('g', {
        class: 'clock-swiss-hand-group clock-swiss-hand-group--hour',
        transform: `rotate(${hourDeg} 100 100)`,
      });
      hourHand.append(
        createSvgNode('line', { class: 'clock-swiss-hand-halo clock-swiss-hand-halo--hour', x1: 100, y1: 113, x2: 100, y2: 60 }),
        createSvgNode('line', { class: 'clock-swiss-hand clock-swiss-hand--hour', x1: 100, y1: 113, x2: 100, y2: 60 }),
      );
      const minuteHand = createSvgNode('g', {
        class: 'clock-swiss-hand-group clock-swiss-hand-group--minute',
        transform: `rotate(${minuteDeg} 100 100)`,
      });
      minuteHand.append(
        createSvgNode('line', { class: 'clock-swiss-hand-halo clock-swiss-hand-halo--minute', x1: 100, y1: 116, x2: 100, y2: 30 }),
        createSvgNode('line', { class: 'clock-swiss-hand clock-swiss-hand--minute', x1: 100, y1: 116, x2: 100, y2: 30 }),
      );
      svg.append(hourHand, minuteHand);

      let secondHand = null;
      if (showSeconds) {
        secondHand = createSvgNode('g', {
          class: 'clock-swiss-second-group',
        });
        secondHand.append(
          createSvgNode('line', { class: 'clock-swiss-hand--second', x1: 100, y1: 118, x2: 100, y2: 24 }),
          createSvgNode('circle', { class: 'clock-swiss-second-tip', cx: 100, cy: 28, r: 3.4 }),
        );
        setStartupSecondHandRotation(secondHand, secondDeg);
        svg.appendChild(secondHand);
      }

      svg.appendChild(createSvgNode('circle', { class: 'clock-swiss-pivot', cx: 100, cy: 100, r: 4.3 }));
      svg.appendChild(createSvgNode('circle', { class: 'clock-swiss-pivot-core', cx: 100, cy: 100, r: 1.4 }));

      const periodEl = document.createElement('span');
      periodEl.className = 'clock-period clock-period--swiss';
      periodEl.textContent = parts.period || '';
      periodEl.hidden = !parts.period;

      wrapper.append(svg, periodEl);
      stageEl.appendChild(wrapper);
      stageEl._clockRenderState = {
        schemaVersion: CLOCK_RENDER_SCHEMA_VERSION,
        style,
        showSeconds,
        refs: {
          kind: 'swiss',
          hourHand,
          minuteHand,
          secondHand,
          periodEl,
          cumulativeSecondDeg: showSeconds ? secondDeg : null,
          lastSecond: showSeconds ? parts.seconds : null,
          lastUpdateTs: showSeconds ? nowTs : null,
        },
      };
    } else if (style === 'dotmatrix') {
      delete timeEl.dataset.hasSeconds;
      delete timeEl.dataset.hasPeriod;
      timeEl.className = 'time-display visually-hidden';
      timeEl.dateTime = parts.dateTime;
      timeEl.textContent = parts.period ? `${parts.text} ${parts.period}` : parts.text;

      const wrapper = document.createElement('div');
      wrapper.className = 'clock-dotmatrix';
      wrapper.dataset.hasSeconds = showSeconds ? 'true' : 'false';
      wrapper.setAttribute('aria-hidden', 'true');

      const svgWidth = showSeconds ? 278 : 202;
      const svg = createSvgNode('svg', {
        class: 'clock-dotmatrix-svg',
        viewBox: `0 0 ${svgWidth} 60`,
      });

      const digitValues = (showSeconds
        ? `${parts.hoursStr}${parts.minutesStr}${parts.secondsStr}`
        : `${parts.hoursStr}${parts.minutesStr}`).split('');
      const digitCells = [];

      const buildDigitGroup = (parent, offsetX, digitChar) => {
        const glyph = DOT_GLYPHS[digitChar] || DOT_GLYPHS[0];
        const g = createSvgNode('g', { class: 'clock-dotmatrix-digit' });
        const cells = [];
        for (let r = 0; r < 7; r += 1) {
          for (let c = 0; c < 5; c += 1) {
            const on = glyph[r][c] === '1';
            const dot = createSvgNode('circle', {
              class: on ? 'clock-dot is-on' : 'clock-dot',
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
      };

      [0, 50, 112, 162].forEach((offsetX, idx) => {
        digitCells.push(buildDigitGroup(svg, offsetX, digitValues[idx]));
      });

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
        [0, 50].forEach((offsetX, idx) => {
          digitCells.push(buildDigitGroup(secGroup, offsetX, digitValues[4 + idx]));
        });
        svg.appendChild(secGroup);
      }

      const periodEl = document.createElement('span');
      periodEl.className = 'clock-period clock-period--dotmatrix';
      periodEl.textContent = parts.period || '';
      periodEl.hidden = !parts.period;

      wrapper.append(svg, periodEl);
      stageEl.appendChild(wrapper);
      stageEl._clockRenderState = {
        schemaVersion: CLOCK_RENDER_SCHEMA_VERSION,
        style,
        showSeconds,
        refs: { kind: 'dotmatrix', digitCells, periodEl, prevDigits: digitValues },
      };
    } else if (style === 'editorial') {
      timeEl.className = 'time-display time-display--editorial';
      timeEl.dataset.hasSeconds = showSeconds ? 'true' : 'false';
      timeEl.dataset.hasPeriod = parts.period ? 'true' : 'false';
      timeEl.textContent = '';
      timeEl.dateTime = parts.dateTime;

      const hoursEl = document.createElement('span');
      hoursEl.className = 'clock-editorial-hours';
      hoursEl.textContent = parts.hoursStr;

      const dividerEl = document.createElement('span');
      dividerEl.className = 'clock-editorial-divider';
      dividerEl.textContent = ':';

      const minutesEl = document.createElement('span');
      minutesEl.className = 'clock-editorial-minutes';
      minutesEl.textContent = parts.minutesStr;

      const children = [hoursEl, dividerEl, minutesEl];
      let secondsEl = null;
      if (showSeconds) {
        const secSepEl = document.createElement('span');
        secSepEl.className = 'clock-editorial-sec-sep';
        secSepEl.textContent = ':';
        secondsEl = document.createElement('span');
        secondsEl.className = 'clock-editorial-seconds';
        secondsEl.textContent = parts.secondsStr;
        children.push(secSepEl, secondsEl);
      }

      const periodEl = document.createElement('span');
      periodEl.className = 'clock-period clock-period--editorial';
      periodEl.textContent = parts.period ? ` ${parts.period}` : '';
      periodEl.hidden = !parts.period;
      children.push(periodEl);

      timeEl.append(...children);
      stageEl._clockRenderState = {
        schemaVersion: CLOCK_RENDER_SCHEMA_VERSION,
        style,
        showSeconds,
        refs: { kind: 'editorial', hoursEl, minutesEl, secondsEl, periodEl },
      };
    } else {
      timeEl.className = `time-display time-display--${style}`;
      timeEl.dataset.hasSeconds = showSeconds ? 'true' : 'false';
      timeEl.dataset.hasPeriod = parts.period ? 'true' : 'false';
      timeEl.textContent = '';
      timeEl.dateTime = parts.dateTime;
      timeEl.setAttribute('aria-label', parts.period ? `${parts.text} ${parts.period}` : parts.text);

      const mainEl = document.createElement('span');
      mainEl.className = 'clock-main';
      mainEl.setAttribute('aria-hidden', 'true');

      const hoursEl = document.createElement('span');
      hoursEl.className = 'clock-hours';
      hoursEl.textContent = parts.hoursStr;

      const sepEl = document.createElement('span');
      sepEl.className = 'clock-sep';
      sepEl.textContent = ':';

      const minutesEl = document.createElement('span');
      minutesEl.className = 'clock-minutes';
      minutesEl.textContent = parts.minutesStr;

      mainEl.append(hoursEl, sepEl, minutesEl);

      const metaEl = document.createElement('span');
      metaEl.className = 'clock-meta';
      metaEl.setAttribute('aria-hidden', 'true');
      metaEl.hidden = !showSeconds && !parts.period;

      const secondsWrapEl = document.createElement('span');
      secondsWrapEl.className = 'clock-seconds-wrap';
      secondsWrapEl.hidden = !showSeconds;

      const secSepEl = document.createElement('span');
      secSepEl.className = 'clock-sec-sep';
      secSepEl.textContent = showSeconds ? ':' : '';

      const secondsEl = document.createElement('span');
      secondsEl.className = 'clock-seconds';
      secondsEl.textContent = showSeconds ? parts.secondsStr : '';

      secondsWrapEl.append(secSepEl, secondsEl);

      const periodEl = document.createElement('span');
      periodEl.className = 'clock-period';
      periodEl.textContent = parts.period ? ` ${parts.period}` : '';
      periodEl.hidden = !parts.period;

      metaEl.append(secondsWrapEl, periodEl);
      timeEl.append(mainEl, metaEl);
      stageEl._clockRenderState = {
        schemaVersion: CLOCK_RENDER_SCHEMA_VERSION,
        style,
        showSeconds,
        refs: {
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
        },
      };
    }

    delete html.dataset.clockPending;
    return true;
  }

  function scheduleStartupClockHydration(config) {
    html.dataset.clockPending = 'true';
    if (typeof document.getElementById !== 'function') return;

    let hydrated = false;
    const tryHydrate = () => {
      if (hydrated) return true;
      const sectionEl = document.getElementById('clock-section');
      const stageEl = document.getElementById('clock-stage');
      if (!sectionEl || !stageEl) return false;
      if (stageEl._clockRenderState) {
        hydrated = true;
        delete html.dataset.clockPending;
        return true;
      }
      hydrated = hydrateStartupClock(sectionEl, stageEl, config);
      return hydrated;
    };

    if (tryHydrate()) return;

    let observer = null;
    if (typeof MutationObserver === 'function') {
      observer = new MutationObserver(() => {
        if (tryHydrate()) {
          observer.disconnect();
          observer = null;
        }
      });
      observer.observe(html, { childList: true, subtree: true });
    }

    if (typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => {
        if (!tryHydrate()) {
          delete html.dataset.clockPending;
        }
        if (observer) {
          observer.disconnect();
          observer = null;
        }
      }, { once: true });
    }
  }

  function setSearchGlassStyle(style) {
    html.dataset.searchGlass = SEARCH_GLASS_STYLES.includes(style) ? style : DEFAULT_SEARCH_GLASS_STYLE;
  }

  function setFont(font) {
    const resolved = Object.hasOwn(FONT_STACKS, font) ? font : 'system';
    html.dataset.font = resolved;
    html.style.setProperty('--font-body', FONT_STACKS[resolved]);
  }

  function isLightWallpaperSurface(brightness, effective) {
    return effective >= 0.78 || (brightness >= 0.86 && effective >= 0.74);
  }

  // Use the same slider and cached wallpaper tone before and after image decode.
  function applyWallpaperClockShadow(strength = DEFAULT_SHADOW_STRENGTH) {
    const scale = normalizeShadowStrength(strength) / 25;
    const isDarkTime = html.dataset.startupWallpaperTimeTone === 'dark'
      || document.body?.dataset?.wallpaperTimeTone === 'dark';
    const rgb = html.style.getPropertyValue('--wallpaper-protection-rgb').trim()
      || (isDarkTime ? '255,255,255' : '16,20,24');
    const white = rgb === '255,255,255';
    const alpha = (factor, limit) => Math.min(limit, factor * scale).toFixed(3);
    const key = white ? `0 0 18px rgba(255,255,255,${alpha(0.78, 0.92)})`
      : `0 2px 12px rgba(${rgb},${alpha(0.56, 0.75)})`;
    const halo = white ? `0 1px 6px rgba(255,255,255,${alpha(0.62, 0.85)})`
      : `0 0 22px rgba(${rgb},${alpha(0.32, 0.45)})`;
    html.style.setProperty('--text-shadow-time', scale ? `${key}, ${halo}` : 'none');
    html.style.setProperty('--text-shadow-clock-subtle', scale ? halo : 'none');
    html.style.setProperty('--wallpaper-clock-filter', scale ? `drop-shadow(${key}) drop-shadow(${halo})` : 'none');
  }

  function prepareStartupBackground() {
    const prefs = window.__willowPreferences?.read() || {};
    const library = window.__wallpaperAssets?.readStartupLibrary() || {};
    const settings = { ...prefs, ...library };

    syncPalette(prefs);
    const clockConfig = resolveStartupClockConfig(prefs, library);
    setClockStyle(clockConfig.clockStyle);
    setClockSize(clockConfig.clockSize);
    scheduleStartupClockHydration(clockConfig);
    setSearchGlassStyle(settings.searchGlassStyle);
    setFont(settings.font);
    html.dataset.startupBackground = 'theme';
    html.style.backgroundColor = 'var(--startup-background-color, var(--bg-primary))';

    const wallpapers = Array.isArray(settings.wallpapers) ? settings.wallpapers : [];
    const activeId = settings.activeStartupId || settings.activeWallpaperId;
    const active = settings.bgMode === 'wallpaper' && activeId
      ? (wallpapers.find((item) => item?.id === activeId) || wallpapers[0])
      : null;
    const legacyWallpaper = typeof settings.wallpaper === 'string' && settings.wallpaper;
    if (active || legacyWallpaper) {
      html.dataset.startupBackground = 'wallpaper';
      html.style.setProperty('--startup-background-color', 'var(--wallpaper-background-color, #131e2c)');
      const preview = window.__wallpaperAssets?.getStartupPreview(active?.id);
      if (preview) {
        html.style.setProperty('--startup-wallpaper', `url("${preview}")`);
        if (typeof Image === 'function') {
          const predecode = new Image();
          predecode.decoding = 'sync';
          predecode.src = preview;
        }
      }
      if (active?.id) window.__wallpaperAssets?.preload?.(active.id);
      const overlayStrength = normalizeOverlayStrength(settings.overlayStrength);
      html.style.setProperty('--startup-overlay-strength', overlayStrength / 100);
      const readabilityStrength = normalizeReadabilityStrength(settings.readabilityStrength);
      const readabilityScale = readabilityStrength / 100;
      const readabilityActive = readabilityStrength > 0;
      html.style.setProperty('--wallpaper-readability-scale', readabilityScale.toFixed(2));
      html.style.setProperty('--wallpaper-vignette-alpha', (0.08 * readabilityScale).toFixed(3));
      const assets = window.__wallpaperAssets;
      const appearanceOptions = { id: active?.id, overlayStrength, surfaceMode: 'unified-v1' };
      const appearanceKey = assets?.getStartupAppearanceKey?.({ ...appearanceOptions, readabilityStrength });
      const colorScheme = html.dataset.colorScheme;
      let appearance = appearanceKey ? assets.getStartupAppearance?.(appearanceKey, colorScheme) : null;
      // Older snapshots used the boolean "on" key for full protection only.
      if (!appearance && appearanceKey && readabilityStrength === 100) {
        const legacyKey = assets.getStartupAppearanceKey({ ...appearanceOptions, readability: true });
        appearance = assets.getStartupAppearance?.(legacyKey, colorScheme);
      }
      if (appearance) {
        if (/^#[0-9a-f]{6}$/i.test(appearance.bgColor || '')) {
          html.style.setProperty('--startup-background-color', appearance.bgColor);
        }
        if (readabilityActive) html.dataset.startupWallpaperReadable = 'true';
        else delete html.dataset.startupWallpaperReadable;
        const unifiedTone = appearance.timeTone === 'dark' ? 'dark' : 'light';
        html.dataset.startupWallpaperTimeTone = unifiedTone;
        html.dataset.startupWallpaperSearchTone = unifiedTone;
        for (const [prop, val] of Object.entries(appearance.vars || {})) {
          if (typeof prop === 'string' && (prop.startsWith('--wallpaper-') || prop === '--input-shadow') && typeof val === 'string' && val) {
            html.style.setProperty(prop, val);
          }
        }
        html.style.setProperty('--startup-wallpaper-text-color', appearance.vars?.['--wallpaper-time-color'] || (unifiedTone === 'dark' ? '#132336' : '#f4f8fc'));
      } else {
        const brightness = active?.brightness;
        const effective = Number.isFinite(brightness) ? brightness * (1 - overlayStrength / 100) : 0;
        const lightSurface = Number.isFinite(brightness) && isLightWallpaperSurface(brightness, effective);
        const unifiedTone = lightSurface ? 'dark' : 'light';
        if (readabilityActive) html.dataset.startupWallpaperReadable = 'true';
        else delete html.dataset.startupWallpaperReadable;
        html.dataset.startupWallpaperTimeTone = unifiedTone;
        html.dataset.startupWallpaperSearchTone = unifiedTone;
        html.style.setProperty('--startup-wallpaper-text-color', lightSurface ? '#132336' : '#f4f8fc');
      }
      applyWallpaperClockShadow(settings.shadowStrength);
    }
  }

  function finishStartupBackground() {
    if (!html.hasAttribute('data-startup-background')) return;
    delete html.dataset.startupBackground;
    delete html.dataset.startupWallpaperSurface;
    delete html.dataset.startupWallpaperReadable;
    delete html.dataset.startupWallpaperTimeTone;
    delete html.dataset.startupWallpaperSearchTone;
    html.style.removeProperty('background-color');
    html.style.removeProperty('--startup-background-color');
    html.style.removeProperty('--startup-wallpaper');
    html.style.removeProperty('--startup-overlay-strength');
    html.style.removeProperty('--startup-wallpaper-text-color');
  }

  window.__theme = {
    get: getTheme,
    set: applyTheme,
    resolveColorScheme,
    syncPalette,
    defaultLightPalette: DEFAULT_LIGHT_PALETTE,
    defaultDarkPalette: DEFAULT_DARK_PALETTE,
    lightPalettes: LIGHT_PALETTE_IDS,
    darkPalettes: DARK_PALETTE_IDS,
    clockStyles: CLOCK_STYLES,
    defaultClockStyle: DEFAULT_CLOCK_STYLE,
    clockSizes: CLOCK_SIZES,
    defaultClockSize: DEFAULT_CLOCK_SIZE,
    defaultOverlayStrength: DEFAULT_OVERLAY_STRENGTH,
    defaultReadabilityStrength,
    defaultShadowStrength: DEFAULT_SHADOW_STRENGTH,
    applyWallpaperClockShadow,
    normalizeOverlayStrength,
    normalizeReadabilityStrength,
    normalizeShadowStrength,
    setClockStyle,
    setClockSize,
    searchGlassStyles: SEARCH_GLASS_STYLES,
    defaultSearchGlassStyle: DEFAULT_SEARCH_GLASS_STYLE,
    setSearchGlassStyle,
    fontStacks: FONT_STACKS,
    setFont,
    legacyLightPaletteMap: LEGACY_LIGHT_MAP,
    legacyDarkPaletteMap: LEGACY_DARK_MAP,
    isLightWallpaperSurface,
    finishStartupBackground,
  };

  syncThemeAttributes(getTheme());
  prepareStartupBackground();

  mediaQuery.addEventListener('change', () => {
    if (getTheme() === 'auto') {
      html.setAttribute('data-color-scheme', resolveColorScheme('auto'));
      syncPalette();
    }
  });

  window.addEventListener('storage', (event) => {
    if (event.storageArea !== localStorage) return;
    if (event.key === STORAGE_KEY || event.key === null) {
      syncThemeAttributes(getTheme());
      syncPalette();
    }
  });

  window.__willowPreferences?.subscribe((field) => {
    if (!field || field === 'lightPalette' || field === 'darkPalette' || field === 'bgColor') {
      syncPalette();
    }
    if (!field || field === 'clockStyle') {
      setClockStyle(window.__willowPreferences?.readEntry('clockStyle')?.value);
    }
    if (!field || field === 'clockSize') {
      setClockSize(window.__willowPreferences?.readEntry('clockSize')?.value);
    }
    if (!field || field === 'searchGlassStyle') {
      setSearchGlassStyle(window.__willowPreferences?.readEntry('searchGlassStyle')?.value);
    }
    if (!field || field === 'font') {
      setFont(window.__willowPreferences?.readEntry('font')?.value);
    }
  });
})();
