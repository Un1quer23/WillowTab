(() => {
  const STORAGE_KEY = 'theme';
  const DEFAULT_LIGHT_PALETTE = 'sky-aero';
  const DEFAULT_DARK_PALETTE = 'midnight-aero';
  const CLOCK_STYLES = ['mono', 'serif', 'sans', 'stacked', 'analog', 'flip'];
  const DEFAULT_CLOCK_STYLE = 'mono';
  const SEARCH_GLASS_STYLES = ['crystal', 'classic', 'minimal'];
  const DEFAULT_SEARCH_GLASS_STYLE = 'minimal';
  const FONT_STACKS = {
    system: "'Segoe UI Variable Text', 'Segoe UI Variable', 'Inter', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'HarmonyOS Sans SC', 'Noto Sans SC', 'Source Han Sans SC', 'Source Han Sans CN', 'MiSans', 'Hiragino Sans GB', 'Segoe UI', 'Microsoft YaHei', system-ui, sans-serif",
    serif: "Georgia, 'Noto Serif SC', 'Source Han Serif SC', 'Source Han Serif CN', 'Songti SC', 'STSong', 'STZhongsong', 'SimSun', 'NSimSun', 'FangSong', serif",
    mono: "'Cascadia Code', 'Fira Code', 'JetBrains Mono', 'Sarasa Mono SC', 'LXGW WenKai Mono', 'Consolas', 'Courier New', 'NSimSun', 'SimSun', 'FangSong', monospace",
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

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function resolveStartupClockConfig(prefs = {}, library = {}) {
    const rawStyle = prefs?.clockStyle ?? library?.clockStyle;
    const clockStyle = CLOCK_STYLES.includes(rawStyle) ? rawStyle : DEFAULT_CLOCK_STYLE;
    const clockFormat = prefs?.clockFormat === '12h' ? '12h' : '24h';
    const showSeconds = prefs?.showSeconds === true;
    const rawSubtitleMode = prefs?.clockSubtitleMode;
    const subtitleMode = ['none', 'greeting', 'date', 'custom'].includes(rawSubtitleMode)
      ? rawSubtitleMode
      : (prefs?.showGreeting === true ? 'greeting' : 'none');
    const subtitleText = String(prefs?.clockSubtitleText ?? '').trim().slice(0, 80);
    return { clockStyle, clockFormat, showSeconds, subtitleMode, subtitleText };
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

  function hydrateStartupClock(sectionEl, stageEl, greetingEl, config) {
    const timeEl = stageEl.querySelector('#time');
    if (!timeEl) return false;

    const style = config.clockStyle;
    const showSeconds = config.showSeconds;
    const parts = formatStartupClockParts(new Date(), config);
    sectionEl.dataset.clockStyle = style;
    html.dataset.clockStyle = style;

    Array.from(stageEl.children).forEach((child) => {
      if (child !== timeEl) child.remove();
    });

    if (style === 'stacked') {
      timeEl.className = 'time-display time-display--stacked';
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
        style,
        showSeconds,
        refs: { kind: 'stacked', hoursEl, minutesEl, secondsEl, periodEl },
      };
    } else if (style === 'analog') {
      timeEl.className = 'time-display visually-hidden';
      timeEl.dateTime = parts.dateTime;
      timeEl.textContent = parts.period ? `${parts.text} ${parts.period}` : parts.text;

      const wrapper = document.createElement('div');
      wrapper.className = 'clock-analog';
      wrapper.setAttribute('aria-hidden', 'true');
      const svg = createSvgNode('svg', { class: 'clock-analog-svg', viewBox: '0 0 200 200' });
      svg.appendChild(createSvgNode('circle', { class: 'clock-analog-ring', cx: 100, cy: 100, r: 90 }));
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
      const secondDeg = parts.seconds * 6;
      const minuteDeg = parts.minutes * 6 + (showSeconds ? parts.seconds * 0.1 : 0);
      const hourDeg = (parts.hours24 % 12) * 30 + parts.minutes * 0.5;
      const hourHand = createSvgNode('line', {
        class: 'clock-analog-hand clock-analog-hand--hour',
        x1: 100,
        y1: 108,
        x2: 100,
        y2: 52,
        transform: `rotate(${hourDeg} 100 100)`,
      });
      const minuteHand = createSvgNode('line', {
        class: 'clock-analog-hand clock-analog-hand--minute',
        x1: 100,
        y1: 112,
        x2: 100,
        y2: 32,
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
          y2: 26,
          transform: `rotate(${secondDeg} 100 100)`,
        });
        svg.appendChild(secondHand);
      }
      svg.appendChild(createSvgNode('circle', { class: 'clock-analog-pivot', cx: 100, cy: 100, r: 4.5 }));

      const periodEl = document.createElement('span');
      periodEl.className = 'clock-period clock-period--analog';
      periodEl.textContent = parts.period || '';
      periodEl.hidden = !parts.period;
      wrapper.append(svg, periodEl);
      stageEl.appendChild(wrapper);
      stageEl._clockRenderState = {
        style,
        showSeconds,
        refs: { kind: 'analog', hourHand, minuteHand, secondHand, periodEl },
      };
    } else if (style === 'flip') {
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
      const groups = showSeconds ? 3 : 2;
      for (let g = 0; g < groups; g += 1) {
        if (g > 0) {
          const sep = document.createElement('span');
          sep.className = 'clock-flip-sep';
          sep.textContent = ':';
          wrapper.appendChild(sep);
        }
        const groupEl = document.createElement('span');
        groupEl.className = 'clock-flip-group';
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
          const hinge = document.createElement('span');
          hinge.className = 'clock-flip-hinge';
          hinge.setAttribute('aria-hidden', 'true');
          card.addEventListener('animationend', () => {
            card.classList.remove('is-flipping');
          });
          card.append(top, bottom, hinge);
          cards.push({ card, top, bottom });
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
        style,
        showSeconds,
        refs: { kind: 'flip', cards, periodEl, prevDigits: digits },
      };
    } else {
      timeEl.className = `time-display time-display--${style}`;
      timeEl.textContent = '';
      timeEl.dateTime = parts.dateTime;

      const mainEl = document.createElement('span');
      mainEl.className = 'clock-main';
      mainEl.textContent = parts.text;

      const periodEl = document.createElement('span');
      periodEl.className = 'clock-period';
      periodEl.textContent = parts.period ? ` ${parts.period}` : '';
      periodEl.hidden = !parts.period;

      timeEl.append(mainEl, periodEl);
      stageEl._clockRenderState = {
        style,
        showSeconds,
        refs: { kind: 'text', mainEl, periodEl },
      };
    }

    if (config.subtitleMode === 'custom' && config.subtitleText.length > 0) {
      greetingEl.textContent = config.subtitleText;
      greetingEl.hidden = false;
      delete html.dataset.clockSubtitlePending;
    }

    delete html.dataset.clockPending;
    return true;
  }

  function scheduleStartupClockHydration(config) {
    html.dataset.clockPending = 'true';
    if (
      config.subtitleMode === 'greeting'
      || config.subtitleMode === 'date'
      || (config.subtitleMode === 'custom' && config.subtitleText.length > 0)
    ) {
      html.dataset.clockSubtitlePending = 'true';
    } else {
      delete html.dataset.clockSubtitlePending;
    }
    if (typeof document.getElementById !== 'function') return;

    let hydrated = false;
    const tryHydrate = () => {
      if (hydrated) return true;
      const sectionEl = document.getElementById('clock-section');
      const stageEl = document.getElementById('clock-stage');
      const greetingEl = document.getElementById('greeting');
      if (!sectionEl || !stageEl || !greetingEl) return false;
      if (stageEl._clockRenderState) {
        hydrated = true;
        delete html.dataset.clockPending;
        return true;
      }
      hydrated = hydrateStartupClock(sectionEl, stageEl, greetingEl, config);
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
    return effective >= 0.68 || (brightness >= 0.78 && effective >= 0.62);
  }

  function prepareStartupBackground() {
    const prefs = window.__willowPreferences?.read() || {};
    const library = window.__wallpaperAssets?.readStartupLibrary() || {};
    const settings = { ...prefs, ...library };

    syncPalette(prefs);
    const clockConfig = resolveStartupClockConfig(prefs, library);
    setClockStyle(clockConfig.clockStyle);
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
      const rawOverlay = Number(settings.overlayStrength ?? 25);
      const overlayStrength = Number.isFinite(rawOverlay) ? Math.min(100, Math.max(0, rawOverlay)) : 25;
      html.style.setProperty('--startup-overlay-strength', overlayStrength / 100);
      const readability = settings.wallpaperReadability !== false;
      const surfaceMode = settings.wallpaperSurfaceMode || 'light';
      const appearanceKey = active?.id
        ? window.__wallpaperAssets?.getStartupAppearanceKey?.({
          id: active.id,
          overlayStrength,
          readability,
          surfaceMode,
        })
        : '';
      const appearance = appearanceKey ? window.__wallpaperAssets?.getStartupAppearance?.(appearanceKey) : null;
      if (appearance) {
        if (/^#[0-9a-f]{6}$/i.test(appearance.bgColor || '')) {
          html.style.setProperty('--startup-background-color', appearance.bgColor);
        }
        if (appearance.surface === 'dark') html.dataset.startupWallpaperSurface = 'dark';
        if (appearance.readable) html.dataset.startupWallpaperReadable = 'true';
        html.dataset.startupWallpaperTimeTone = appearance.timeTone === 'dark' ? 'dark' : 'light';
        html.dataset.startupWallpaperSearchTone = appearance.searchTone === 'dark' ? 'dark' : 'light';
        html.style.setProperty('--wallpaper-greeting-color', appearance.timeTone === 'dark' ? '#253b52' : '#e6f0fa');
        for (const [prop, val] of Object.entries(appearance.vars || {})) {
          if (typeof prop === 'string' && (prop.startsWith('--wallpaper-') || prop === '--input-shadow') && typeof val === 'string' && val) {
            html.style.setProperty(prop, val);
          }
        }
        html.style.setProperty('--startup-wallpaper-text-color', appearance.vars?.['--wallpaper-time-color'] || '#f4f8fc');
      } else {
        const brightness = active?.brightness;
        const effective = Number.isFinite(brightness) ? brightness * (1 - overlayStrength / 100) : 0;
        const lightSurface = Number.isFinite(brightness) && isLightWallpaperSurface(brightness, effective);
        const useDarkSurface = surfaceMode === 'dark'
          || (surfaceMode === 'auto' && readability && !lightSurface);
        if (useDarkSurface) html.dataset.startupWallpaperSurface = 'dark';
        if (readability) html.dataset.startupWallpaperReadable = 'true';
        html.dataset.startupWallpaperTimeTone = lightSurface && !useDarkSurface ? 'dark' : 'light';
        html.style.setProperty('--startup-wallpaper-text-color', lightSurface && !useDarkSurface ? '#132336' : '#f4f8fc');
      }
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
    setClockStyle,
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
    if (!field || field === 'searchGlassStyle') {
      setSearchGlassStyle(window.__willowPreferences?.readEntry('searchGlassStyle')?.value);
    }
    if (!field || field === 'font') {
      setFont(window.__willowPreferences?.readEntry('font')?.value);
    }
  });
})();
