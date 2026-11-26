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

  function setSearchGlassStyle(style) {
    html.dataset.searchGlass = SEARCH_GLASS_STYLES.includes(style) ? style : DEFAULT_SEARCH_GLASS_STYLE;
  }

  function setFont(font) {
    const stack = FONT_STACKS[font] || FONT_STACKS.system;
    html.style.setProperty('--font-body', stack);
  }

  function isLightWallpaperSurface(brightness, effective) {
    return effective >= 0.68 || (brightness >= 0.78 && effective >= 0.62);
  }

  function prepareStartupBackground() {
    const prefs = window.__willowPreferences?.read() || {};
    const library = window.__wallpaperAssets?.readStartupLibrary() || {};
    const settings = { ...prefs, ...library };

    syncPalette(prefs);
    setClockStyle(settings.clockStyle);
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
