(() => {
  const STORAGE_KEY = 'theme';
  const DEFAULT_LIGHT_PALETTE = 'sky-aero';
  const DEFAULT_DARK_PALETTE = 'midnight-aero';
  const DEFAULT_RADIUS = '28px';
  const CLOCK_STYLES = ['mono', 'serif', 'sans', 'stacked', 'analog', 'flip'];
  const DEFAULT_CLOCK_STYLE = 'mono';
  const THEME_ATMOSPHERES = ['aurora', 'glow', 'minimal'];
  const DEFAULT_THEME_ATMOSPHERE = 'glow';
  const GLASS_STYLES = ['classic', 'balanced', 'light'];
  const DEFAULT_GLASS_STYLE = 'balanced';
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

  function setThemeAtmosphere(mode) {
    html.dataset.themeAtmosphere = THEME_ATMOSPHERES.includes(mode) ? mode : DEFAULT_THEME_ATMOSPHERE;
  }

  function setGlassStyle(style) {
    html.dataset.glassStyle = GLASS_STYLES.includes(style) ? style : DEFAULT_GLASS_STYLE;
  }

  function isLightWallpaperSurface(brightness, effective) {
    return brightness >= 0.62 || effective >= 0.5;
  }

  function prepareStartupBackground() {
    const prefs = window.__willowPreferences?.read() || {};
    const library = window.__wallpaperAssets?.readStartupLibrary() || {};
    const settings = { ...prefs, ...library };

    syncPalette(prefs);
    setClockStyle(settings.clockStyle);
    setThemeAtmosphere(settings.themeAtmosphere);
    setGlassStyle(settings.glassStyle);
    html.style.setProperty('--radius-ui', settings.radius === undefined ? DEFAULT_RADIUS : settings.radius);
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
      html.style.setProperty('--startup-background-color', 'var(--wallpaper-background-color, #111c29)');
      const preview = window.__wallpaperAssets?.getStartupPreview(active?.id);
      if (preview) html.style.setProperty('--startup-wallpaper', `url("${preview}")`);
      const rawOverlay = Number(settings.overlayStrength ?? 25);
      const overlayStrength = Number.isFinite(rawOverlay) ? Math.min(100, Math.max(0, rawOverlay)) : 25;
      html.style.setProperty('--startup-overlay-strength', overlayStrength / 100);
      const brightness = active?.brightness;
      const effective = Number.isFinite(brightness) ? brightness * (1 - overlayStrength / 100) : 0;
      const lightSurface = Number.isFinite(brightness) && isLightWallpaperSurface(brightness, effective);
      const useDarkSurface = settings.wallpaperSurfaceMode === 'dark'
        || (settings.wallpaperSurfaceMode === 'auto' && settings.wallpaperReadability !== false && !lightSurface);
      if (useDarkSurface) html.dataset.startupWallpaperSurface = 'dark';
      html.style.setProperty('--startup-wallpaper-text-color', lightSurface && !useDarkSurface ? '#0f2234' : '#f4f9ff');
    }
  }

  function finishStartupBackground() {
    if (!html.hasAttribute('data-startup-background')) return;
    delete html.dataset.startupBackground;
    delete html.dataset.startupWallpaperSurface;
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
    defaultRadius: DEFAULT_RADIUS,
    clockStyles: CLOCK_STYLES,
    defaultClockStyle: DEFAULT_CLOCK_STYLE,
    setClockStyle,
    themeAtmospheres: THEME_ATMOSPHERES,
    defaultThemeAtmosphere: DEFAULT_THEME_ATMOSPHERE,
    setThemeAtmosphere,
    glassStyles: GLASS_STYLES,
    defaultGlassStyle: DEFAULT_GLASS_STYLE,
    setGlassStyle,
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
    if (!field || field === 'themeAtmosphere') {
      setThemeAtmosphere(window.__willowPreferences?.readEntry('themeAtmosphere')?.value);
    }
    if (!field || field === 'glassStyle') {
      setGlassStyle(window.__willowPreferences?.readEntry('glassStyle')?.value);
    }
  });
})();
