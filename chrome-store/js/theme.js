(() => {
  const STORAGE_KEY = 'theme';
  const DEFAULT_LIGHT_PALETTE = 'sky-aero';
  const DEFAULT_DARK_PALETTE = 'midnight-aero';
  const clockRenderers = window.__willowClockRenderers;
  const CLOCK_STYLES = clockRenderers?.CLOCK_STYLES
    || ['mono', 'serif', 'sans', 'stacked', 'analog', 'flip', 'swiss', 'dotmatrix', 'editorial'];
  const DEFAULT_CLOCK_STYLE = 'sans';
  const CLOCK_SIZES = clockRenderers?.CLOCK_SIZES || ['compact', 'normal', 'large'];
  const DEFAULT_CLOCK_SIZE = 'normal';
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

  function resolveStartupClockConfig(prefs = {}, library = {}) {
    const rawStyle = prefs?.clockStyle ?? library?.clockStyle;
    const clockStyle = CLOCK_STYLES.includes(rawStyle) ? rawStyle : DEFAULT_CLOCK_STYLE;
    const clockSize = normalizeClockSize(prefs?.clockSize ?? library?.clockSize);
    const clockFormat = prefs?.clockFormat === '12h' ? '12h' : '24h';
    const showSeconds = prefs?.showSeconds === true;
    return { clockStyle, clockSize, clockFormat, showSeconds };
  }

  function hydrateStartupClock(sectionEl, stageEl, config) {
    const timeEl = stageEl.querySelector('#time');
    if (!timeEl || !clockRenderers) return false;
    const parts = clockRenderers.formatClockParts(new Date(), config);
    sectionEl.dataset.clockStyle = config.clockStyle;
    html.dataset.clockStyle = config.clockStyle;
    setClockSize(config.clockSize);
    clockRenderers.renderClockInto(stageEl, parts, {
      clockStyle: config.clockStyle,
      showSeconds: config.showSeconds,
      instant: true,
    });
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
