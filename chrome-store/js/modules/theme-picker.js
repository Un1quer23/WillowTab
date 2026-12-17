import { enableRadioKeyboard, syncRadioOptions } from './modal.js';

export function effectiveThemeIsDark() {
  const colorScheme = document.documentElement.getAttribute('data-color-scheme');
  if (colorScheme === 'dark') return true;
  if (colorScheme === 'light') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function migrateLegacyPalette(settings, saveField) {
  const themeApi = window.__theme;
  const colorApi = window.__willowColor;
  const lightPalettes = themeApi?.lightPalettes || [];
  const defaultLightPalette = themeApi?.defaultLightPalette || 'sky-aero';
  const legacyLightMap = colorApi?.LEGACY_LIGHT_PALETTE_MAP || themeApi?.legacyLightPaletteMap || {};

  if (lightPalettes.includes(settings.lightPalette)) {
    return '';
  }

  if (typeof settings.lightPalette === 'string' && legacyLightMap[settings.lightPalette]) {
    settings.lightPalette = legacyLightMap[settings.lightPalette];
    saveField?.('lightPalette');
    return '';
  }

  const hadInvalidLightPalette = settings.lightPalette !== undefined;
  if (settings.bgColor === undefined || settings.bgColor === '') {
    settings.lightPalette = defaultLightPalette;
    if (hadInvalidLightPalette || settings.bgColor === '') {
      saveField?.('lightPalette');
    }
    return '';
  }

  if (typeof settings.bgColor !== 'string') {
    settings.lightPalette = defaultLightPalette;
    saveField?.('lightPalette');
    return 'notice.paletteReset';
  }

  const matched = colorApi?.findNearestLightPalette?.(settings.bgColor);
  if (!matched) {
    settings.lightPalette = defaultLightPalette;
    saveField?.('lightPalette');
    return 'notice.paletteReset';
  }

  settings.lightPalette = matched.id;
  saveField?.('lightPalette');
  if (matched.exact) return '';
  return { key: 'notice.paletteMigrated', paletteId: matched.id };
}

export function getPaletteLabelKey(paletteId) {
  const colorApi = window.__willowColor;
  const presets = [
    ...(colorApi?.LIGHT_PRESETS || []),
    ...(colorApi?.DARK_PRESETS || []),
  ];
  return presets.find((preset) => preset.id === paletteId)?.labelKey || '';
}

export function initThemePicker({ settings, saveSetting, onAppearanceChange, onOpenWallpapers, t }) {
  const modeToggle = document.getElementById('mode-toggle');
  const colorSection = document.getElementById('color-section');
  const colorPresets = document.getElementById('color-presets');
  const paletteNameBadge = document.getElementById('palette-name-badge');
  const wallpaperSection = document.getElementById('wallpaper-section');
  const wallpaperModeHintRow = document.getElementById('wallpaper-mode-hint-row');
  const wallpaperModeHint = document.getElementById('wallpaper-mode-hint');
  const goToWallpaperBtn = document.getElementById('go-to-wallpaper-btn');
  const themeSection = document.getElementById('theme-section');
  const themeOptions = document.getElementById('theme-options');
  const searchGlassOptions = document.getElementById('search-glass-options');

  function renderPaletteSwatches(scheme) {
    if (!colorPresets) return;
    if (colorPresets.dataset.scheme === scheme && colorPresets.children.length > 0) return;

    const colorApi = window.__willowColor;
    const presets = scheme === 'dark'
      ? (colorApi?.DARK_PRESETS || [])
      : (colorApi?.LIGHT_PRESETS || []);

    colorPresets.innerHTML = '';
    colorPresets.dataset.scheme = scheme;

    presets.forEach((preset) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'color-swatch';
      btn.dataset.palette = preset.id;
      btn.dataset.scheme = scheme;
      const label = t(preset.labelKey);
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.setAttribute('role', 'radio');
      btn.style.backgroundColor = preset.swatch;
      colorPresets.appendChild(btn);
    });
  }

  function syncThemePickerUI() {
    const scheme = effectiveThemeIsDark() ? 'dark' : 'light';
    const hasBingSource = settings.wallpaperSource === 'bing' && settings.bingEnabled;
    const hasWallpapers = settings.wallpapers.length > 0 || hasBingSource;
    const wallpaperModeOption = modeToggle?.querySelector('[data-mode="wallpaper"]');
    const showEmptyHint = settings.bgMode === 'wallpaper' && !hasWallpapers;

    if (wallpaperModeHintRow) wallpaperModeHintRow.hidden = !showEmptyHint;
    else if (wallpaperModeHint) wallpaperModeHint.hidden = !showEmptyHint;
    if (wallpaperModeOption) {
      wallpaperModeOption.disabled = false;
      wallpaperModeOption.removeAttribute('aria-disabled');
      if (showEmptyHint) wallpaperModeOption.setAttribute('aria-describedby', 'wallpaper-mode-hint');
      else wallpaperModeOption.removeAttribute('aria-describedby');
    }

    syncRadioOptions(modeToggle, '.mode-option', 'mode', settings.bgMode);

    if (colorSection) {
      colorSection.hidden = settings.bgMode !== 'color';
    }
    if (wallpaperSection) {
      wallpaperSection.hidden = settings.bgMode !== 'wallpaper';
    }
    if (themeSection) {
      themeSection.hidden = false;
    }

    renderPaletteSwatches(scheme);
    const activePalette = scheme === 'dark' ? settings.darkPalette : settings.lightPalette;
    syncRadioOptions(colorPresets, '.color-swatch', 'palette', activePalette);
    if (paletteNameBadge) {
      const labelKey = getPaletteLabelKey(activePalette);
      paletteNameBadge.textContent = labelKey ? t(labelKey) : '';
    }

    const currentTheme = window.__theme ? window.__theme.get() : 'auto';
    syncRadioOptions(themeOptions, '.theme-option', 'theme', currentTheme);

    if (searchGlassOptions) {
      syncRadioOptions(searchGlassOptions, '.theme-option', 'searchGlass', settings.searchGlassStyle);
    }
  }

  if (goToWallpaperBtn) {
    goToWallpaperBtn.addEventListener('click', () => {
      onOpenWallpapers?.();
    });
  }

  if (colorPresets) {
    colorPresets.addEventListener('click', (event) => {
      const swatch = event.target.closest('.color-swatch');
      if (!swatch) return;
      const paletteId = swatch.dataset.palette;
      const isDark = effectiveThemeIsDark();
      const field = isDark ? 'darkPalette' : 'lightPalette';
      const validIds = isDark
        ? window.__theme?.darkPalettes
        : window.__theme?.lightPalettes;
      if (Array.isArray(validIds) && !validIds.includes(paletteId)) return;
      settings[field] = paletteId;
      saveSetting(field);
      window.__theme?.syncPalette(settings);
      onAppearanceChange();
    });
    enableRadioKeyboard(colorPresets, '.color-swatch');
  }

  if (themeOptions) {
    themeOptions.addEventListener('click', (event) => {
      const opt = event.target.closest('.theme-option');
      if (!opt) return;
      window.__theme?.set(opt.dataset.theme);
      onAppearanceChange();
    });
    enableRadioKeyboard(themeOptions, '.theme-option');
  }

  if (searchGlassOptions) {
    searchGlassOptions.addEventListener('click', (event) => {
      const opt = event.target.closest('.theme-option');
      const next = opt?.dataset.searchGlass;
      if (!opt || !window.__theme?.searchGlassStyles?.includes(next)) return;
      settings.searchGlassStyle = next;
      window.__theme.setSearchGlassStyle(next);
      saveSetting('searchGlassStyle');
      onAppearanceChange();
    });
    enableRadioKeyboard(searchGlassOptions, '.theme-option');
  }

  if (modeToggle) {
    enableRadioKeyboard(modeToggle, '.mode-option');
  }

  return { syncThemePickerUI };
}
