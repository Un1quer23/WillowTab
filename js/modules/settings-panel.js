import {
  closeAnimatedLayer,
  enableRadioKeyboard,
  focusWhenAvailable,
  openAnimatedLayer,
  prefersReducedMotion,
  setPageInert,
  syncRadioOptions,
  trapFocus,
} from './modal.js';
import { initClockSettings } from './clock-settings.js';
import { getPaletteLabelKey, initThemePicker, migrateLegacyPalette } from './theme-picker.js';
import { clearToast, showToast } from './toast.js';
import { initWallpaperBing } from './wallpaper-bing.js';
import { initWallpaperGallery } from './wallpaper-gallery.js';
import { createWallpaperView } from './wallpaper-view.js';

const FONT_STACKS = {
  system: "'Segoe UI Variable Text', 'Segoe UI Variable', 'Inter', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'HarmonyOS Sans SC', 'Noto Sans SC', 'Source Han Sans SC', 'Source Han Sans CN', 'MiSans', 'Hiragino Sans GB', 'Segoe UI', 'Microsoft YaHei', system-ui, sans-serif",
  serif: "Georgia, 'Noto Serif SC', 'Source Han Serif SC', 'Songti SC', serif",
  mono: "'Cascadia Code', 'Fira Code', 'JetBrains Mono', 'Consolas', 'Courier New', monospace",
};

const SETTINGS_CATEGORIES = ['appearance', 'wallpaper', 'clock', 'general', 'about'];

export function initSettingsPanel(searchApi, clockApi, onboardingApi) {
  const preferences = window.__willowPreferences;
  const wallpaperAssets = window.__wallpaperAssets;
  const themeApi = window.__theme;
  const t = (key, vars) => (window.__i18n ? window.__i18n.t(key, vars) : key);

  const DEFAULTS = {
    bgMode: 'color',
    lightPalette: themeApi?.defaultLightPalette || 'sky-aero',
    darkPalette: themeApi?.defaultDarkPalette || 'midnight-aero',
    searchGlassStyle: themeApi?.defaultSearchGlassStyle || 'minimal',
    wallpapers: [],
    activeWallpaperId: '',
    font: 'system',
    radius: themeApi?.defaultRadius || '28px',
    overlayStrength: 25,
    shadowStrength: 25,
    tabTitle: '',
    clockStyle: themeApi?.defaultClockStyle || 'mono',
    clockFormat: '24h',
    showSeconds: false,
    clockSubtitleMode: 'greeting',
    clockSubtitleText: '',
    searchMottoMode: 'default',
    searchMottoText: '',
    wallpaperReadability: true,
    wallpaperSurfaceMode: 'light',
    wallpaperRotation: 'off',
    wallpaperRotationMode: 'sequence',
    lastWallpaperRotationAt: 0,
    wallpaperSource: 'local',
    bingEnabled: false,
    bingAutoDaily: true,
    activeBingDateKey: '',
    bingLastSyncDate: '',
    showWallpaperAttribution: true,
    onlineWallpapers: [],
  };

  const settings = { ...DEFAULTS };

  const panel = document.getElementById('settings-panel');
  const newtabStage = document.getElementById('newtab-stage');
  const closeBtn = document.getElementById('settings-close');
  const DESKTOP_SPLIT_MIN_WIDTH = 900;
  const settingsNav = document.getElementById('settings-nav');
  const modeToggle = document.getElementById('mode-toggle');
  const overlaySlider = document.getElementById('overlay-slider');
  const overlayValue = document.getElementById('overlay-value');
  const shadowSlider = document.getElementById('shadow-slider');
  const shadowValue = document.getElementById('shadow-value');
  const fontOptions = document.getElementById('font-options');
  const radiusOptions = document.getElementById('radius-options');
  const tabTitleInput = document.getElementById('tab-title-input');
  const suggestionsToggle = document.getElementById('suggestions-toggle');
  const onboardingReplayBtn = document.getElementById('onboarding-replay-btn');

  const settingsOverlay = document.createElement('div');
  settingsOverlay.className = 'panel-overlay';
  settingsOverlay.setAttribute('aria-hidden', 'true');
  settingsOverlay.setAttribute('hidden', '');
  document.body.appendChild(settingsOverlay);

  const pendingSettings = new Map();
  let saveTimer = null;
  let libraryInitialization;
  let libraryRevision = 0;
  let lastFocusedBeforePanel = null;
  let activeCategory = 'appearance';
  let paletteMigrationNotice = '';

  function writeImmediatePreference(field) {
    pendingSettings.delete(field);
    try {
      preferences.write(field, settings[field]);
    } catch (error) {
      console.error('Preference update failed', error);
      showToast(t('error.settingsSaveFailed'));
    }
  }

  function flushSettings() {
    clearTimeout(saveTimer);
    saveTimer = null;
    const entries = Array.from(pendingSettings);
    pendingSettings.clear();
    for (const [field, value] of entries) {
      try {
        preferences.write(field, value);
      } catch (error) {
        console.error('Preference update failed', error);
        showToast(t('error.settingsSaveFailed'));
      }
    }
  }

  function saveSetting(field) {
    pendingSettings.set(field, settings[field]);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSettings, 150);
  }

  function loadSettings() {
    const savedPreferences = preferences.read();
    const hasExplicitSubtitleMode = Object.hasOwn(savedPreferences, 'clockSubtitleMode');
    Object.keys(settings).forEach((key) => { delete settings[key]; });
    Object.assign(settings, DEFAULTS, savedPreferences, wallpaperAssets.readStartupLibrary());
    if (!Object.hasOwn(savedPreferences, 'lightPalette')) {
      delete settings.lightPalette;
    }
    if (!['auto', 'light', 'dark'].includes(settings.wallpaperSurfaceMode)) settings.wallpaperSurfaceMode = 'light';
    if (themeApi?.legacyDarkPaletteMap?.[settings.darkPalette]) {
      settings.darkPalette = themeApi.legacyDarkPaletteMap[settings.darkPalette];
      writeImmediatePreference('darkPalette');
    } else if (themeApi?.darkPalettes && !themeApi.darkPalettes.includes(settings.darkPalette)) {
      settings.darkPalette = themeApi.defaultDarkPalette;
    }
    if (themeApi?.searchGlassStyles && !themeApi.searchGlassStyles.includes(settings.searchGlassStyle)) {
      settings.searchGlassStyle = themeApi.defaultSearchGlassStyle;
    }
    themeApi?.setSearchGlassStyle?.(settings.searchGlassStyle);
    if (!hasExplicitSubtitleMode) {
      if (savedPreferences.showGreeting === false) {
        settings.clockSubtitleMode = 'none';
        writeImmediatePreference('clockSubtitleMode');
      } else {
        settings.clockSubtitleMode = 'greeting';
      }
    } else if (!['none', 'greeting', 'date', 'custom'].includes(settings.clockSubtitleMode)) {
      settings.clockSubtitleMode = 'greeting';
    }
    if (!themeApi?.clockStyles?.includes(settings.clockStyle)) {
      settings.clockStyle = themeApi?.defaultClockStyle || 'mono';
    }
    settings.clockFormat = settings.clockFormat === '12h' ? '12h' : '24h';
    settings.showSeconds = settings.showSeconds === true;
    settings.clockSubtitleText = String(settings.clockSubtitleText ?? '').trim().slice(0, 80);
    if (!['default', 'custom', 'none'].includes(settings.searchMottoMode)) {
      settings.searchMottoMode = 'default';
    }
    settings.searchMottoText = String(settings.searchMottoText ?? '').trim().slice(0, 60);
    paletteMigrationNotice = migrateLegacyPalette(settings, writeImmediatePreference);
    themeApi?.syncPalette(settings);
  }

  function ensureLibrary() {
    if (!libraryInitialization) {
      libraryInitialization = wallpaperAssets.initialize(t('wallpaper.oldWallpaper')).catch((error) => {
        libraryInitialization = undefined;
        throw error;
      });
    }
    return libraryInitialization;
  }

  async function updateLibrary(action, reportFailure = true) {
    try {
      await ensureLibrary();
      const result = await action();
      applyLibrary(result.state);
      return result;
    } catch (error) {
      console.error('Wallpaper library update failed', error);
      if (reportFailure) showToast(t('error.wallpaperStorageUnavailable'));
      return null;
    }
  }

  let gallery = null;
  let wallpaperBing = null;

  function resolveActiveEntry(state) {
    if (!state || state.bgMode !== 'wallpaper') return null;
    if (state.wallpaperSource === 'bing' && state.bingEnabled) {
      const items = Array.isArray(state.onlineWallpapers) ? state.onlineWallpapers : [];
      return items.find((item) => item.dateKey === state.activeBingDateKey && item.hasData)
        || items.find((item) => item.hasData)
        || null;
    }
    return state.wallpapers?.find((item) => item.id === state.activeWallpaperId) || null;
  }

  const wallpaperView = createWallpaperView({
    settings,
    updateLibrary,
    onLibraryApplied(state, forceSync = false) {
      if (state) applyLibrary(state);
      else if (forceSync) syncUI();
    },
    isPanelVisible: () => !panel.hasAttribute('hidden'),
  });

  function applyLibrary(state, render = true) {
    if (!state || state.revision <= libraryRevision) return;
    const previous = resolveActiveEntry(settings);
    const active = resolveActiveEntry(state);
    const backgroundChanged = settings.bgMode !== state.bgMode
      || settings.wallpaperSource !== state.wallpaperSource
      || settings.bingEnabled !== state.bingEnabled
      || previous?.id !== active?.id
      || Boolean(previous?.hasData) !== Boolean(active?.hasData)
      || previous?.brightness !== active?.brightness
      || previous?.complexity !== active?.complexity;
    const attributionChanged = settings.showWallpaperAttribution !== state.showWallpaperAttribution
      || previous?.title !== active?.title
      || previous?.copyright !== active?.copyright;
    const { revision, ...snapshot } = state;
    libraryRevision = revision;
    Object.assign(settings, snapshot);
    gallery?.reconcileState();
    if (!render) return;
    if (backgroundChanged || (settings.bgMode === 'wallpaper' && active && !wallpaperView.hasActiveWallpaperData())) {
      wallpaperView.applyBackground();
    } else if (attributionChanged) {
      wallpaperView.syncAttribution();
    }
    if (!panel.hidden) syncUI();
    wallpaperView.scheduleWallpaperRotation();
  }

  async function refreshLibrary() {
    await ensureLibrary();
    applyLibrary(await wallpaperAssets.getLibrary());
  }

  function applyFont() {
    const stack = FONT_STACKS[settings.font] || FONT_STACKS.system;
    document.documentElement.style.setProperty('--font-body', stack);
  }

  function applyRadius() {
    document.documentElement.style.setProperty('--radius-ui', settings.radius);
  }

  function applyTabTitle() {
    document.title = settings.tabTitle || 'WillowTab';
  }

  function syncUISuggestions() {
    if (!suggestionsToggle || !searchApi) return;
    const enabled = searchApi.suggestionsEnabled;
    document.body.dataset.suggestionsEnabled = String(enabled);
    suggestionsToggle.dataset.enabled = String(enabled);
    suggestionsToggle.setAttribute('aria-pressed', String(enabled));
    suggestionsToggle.textContent = t(enabled ? 'settings.suggestionsOn' : 'settings.suggestionsOff');
  }

  const themePicker = initThemePicker({
    settings,
    saveSetting,
    onAppearanceChange() {
      if (settings.bgMode !== 'wallpaper') wallpaperView.applyBackground();
      if (!panel.hidden) syncUI();
    },
    t,
  });

  gallery = initWallpaperGallery({
    settings,
    t,
    saveSetting,
    ensureLibrary,
    applyLibrary,
    updateLibrary,
    wallpaperView,
    onSyncUI: () => syncUI(),
    onSubViewChange(view) {
      if (view === 'bing') wallpaperBing?.renderBingGallery();
    },
    panel,
    closeBtn,
  });

  wallpaperBing = initWallpaperBing({
    settings,
    t,
    ensureLibrary,
    applyLibrary,
    updateLibrary,
    onSyncUI: () => syncUI(),
    panel,
  });

  function notifyClockPresentationChange() {
    clockApi?.refreshAndSchedule();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => wallpaperView.updateWallpaperPresentation());
    } else {
      wallpaperView.updateWallpaperPresentation();
    }
  }

  const clockSettings = initClockSettings({
    settings,
    saveSetting,
    writeImmediatePreference,
    onClockChange: notifyClockPresentationChange,
    t,
  });

  function syncUI() {
    themePicker.syncThemePickerUI();
    gallery.renderWallpaperGallery();
    gallery.syncWallpaperControls();
    wallpaperBing.syncUI();
    clockSettings.syncClockSettingsUI();

    shadowSlider.value = settings.shadowStrength;
    shadowSlider.setAttribute('aria-valuetext', String(settings.shadowStrength));
    shadowValue.textContent = settings.shadowStrength;

    overlaySlider.value = settings.overlayStrength;
    overlaySlider.setAttribute('aria-valuetext', `${settings.overlayStrength}%`);
    overlayValue.textContent = `${settings.overlayStrength}%`;

    syncRadioOptions(fontOptions, '.font-option', 'font', settings.font);
    syncRadioOptions(radiusOptions, '.theme-option', 'radius', settings.radius);

    if (document.activeElement !== tabTitleInput) tabTitleInput.value = settings.tabTitle || '';
    syncUISuggestions();
  }

  const preferenceEffects = {
    lightPalette() {
      if (themeApi?.lightPalettes.includes(settings.lightPalette)) {
        themeApi.syncPalette(settings);
        wallpaperView.applyBackground();
      }
    },
    darkPalette() {
      if (themeApi?.darkPalettes.includes(settings.darkPalette)) {
        themeApi.syncPalette(settings);
        wallpaperView.applyBackground();
      }
    },
    searchGlassStyle() {
      themeApi?.setSearchGlassStyle?.(settings.searchGlassStyle);
    },
    font: applyFont,
    radius: applyRadius,
    overlayStrength: () => wallpaperView.updateWallpaperPresentation(),
    shadowStrength: () => wallpaperView.applyShadowStrength(),
    tabTitle: applyTabTitle,
    clockStyle() {
      themeApi?.setClockStyle?.(settings.clockStyle);
      notifyClockPresentationChange();
    },
    clockFormat: notifyClockPresentationChange,
    showSeconds: notifyClockPresentationChange,
    clockSubtitleMode: notifyClockPresentationChange,
    clockSubtitleText: notifyClockPresentationChange,
    searchMottoMode() {},
    searchMottoText() {},
    wallpaperReadability: () => wallpaperView.updateWallpaperPresentation(),
    wallpaperSurfaceMode: () => wallpaperView.updateWallpaperPresentation(),
  };

  function syncSavedPreferences(changedField) {
    if (changedField === 'enableSuggestions' || changedField === 'bgColor') return;
    const saved = preferences.read();
    const fields = changedField ? [changedField] : Object.keys(preferenceEffects);
    let changed = false;
    for (const field of fields) {
      if (!Object.hasOwn(preferenceEffects, field) || pendingSettings.has(field)) continue;
      const value = Object.hasOwn(saved, field) ? saved[field] : DEFAULTS[field];
      if (settings[field] === value) continue;
      settings[field] = value;
      preferenceEffects[field]();
      changed = true;
    }
    if (changed && !panel.hidden) syncUI();
  }

  function setSettingsCategory(category, focusTab = false) {
    const nextCategory = SETTINGS_CATEGORIES.includes(category) ? category : 'appearance';
    activeCategory = nextCategory;

    if (nextCategory !== 'wallpaper') {
      gallery.setWallpaperSelectionMode(false);
      gallery.closeWallpaperAddMenu(false);
    }

    if (settingsNav) {
      settingsNav.querySelectorAll('[role="tab"]').forEach((tab) => {
        const selected = tab.dataset.settingsTab === nextCategory;
        tab.classList.toggle('active', selected);
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
        if (selected && focusTab) tab.focus();
      });
    }

    for (const key of SETTINGS_CATEGORIES) {
      const pane = document.getElementById(`settings-pane-${key}`);
      if (!pane) continue;
      const isCurrent = key === nextCategory;
      pane.hidden = !isCurrent;
      if (isCurrent) pane.scrollTop = 0;
    }

    if (nextCategory === 'wallpaper') {
      gallery.renderWallpaperGallery();
      gallery.syncWallpaperControls();
      wallpaperBing.renderBingGallery();
    } else if (nextCategory === 'clock') {
      clockSettings.syncClockSettingsUI();
    }
  }

  function clearStagePreviewVars() {
    const rootStyle = document.documentElement.style;
    rootStyle.removeProperty('--stage-preview-scale');
    rootStyle.removeProperty('--stage-preview-tx');
    rootStyle.removeProperty('--stage-preview-ty');
  }

  function updateStagePreviewLayout() {
    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    const isSplit = Boolean(newtabStage) && vw >= DESKTOP_SPLIT_MIN_WIDTH;
    if (!isSplit) {
      clearStagePreviewVars();
      return false;
    }
    const sidebarWidth = vw >= 1120 ? 448 : 390;
    const sidebarOuter = sidebarWidth + 14;
    const padX = Math.max(24, Math.round(vw * 0.03));
    const padY = Math.max(32, Math.round(vh * 0.05));
    const availW = Math.max(320, vw - sidebarOuter - padX * 2);
    const availH = Math.max(220, vh - padY * 2);
    const scale = Math.max(0.36, Math.min(availW / vw, availH / vh, 0.72));
    const tx = Math.round(sidebarOuter / 2);
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--stage-preview-scale', scale.toFixed(4));
    rootStyle.setProperty('--stage-preview-tx', `${tx}px`);
    rootStyle.setProperty('--stage-preview-ty', '0px');
    return true;
  }

  function openPanel(returnFocus = document.activeElement, category = 'appearance') {
    onboardingApi?.close(false);
    if (!panel.hasAttribute('hidden') && !panel.classList.contains('is-closing')) {
      setSettingsCategory(category);
      syncUI();
      closeBtn.focus();
      return;
    }
    if (returnFocus && !panel.contains(returnFocus)) {
      lastFocusedBeforePanel = returnFocus;
    }
    const isSplit = updateStagePreviewLayout();
    setPageInert(!isSplit);
    document.body.classList.remove('settings-preview-closing');
    document.body.classList.add('settings-preview-open');
    setSettingsCategory(category);
    syncUI();
    openAnimatedLayer(panel, settingsOverlay, () => {
      closeBtn.focus();
    });
  }

  function closePanel(onClosed = null) {
    if (pendingSettings.size > 0) flushSettings();
    searchApi?.closePopups?.();
    gallery.setWallpaperSelectionMode(false);
    gallery.closeWallpaperAddMenu(false);
    document.body.classList.remove('settings-preview-open');
    document.body.classList.add('settings-preview-closing');
    const timeout = prefersReducedMotion() ? 170 : 250;
    const started = closeAnimatedLayer(panel, settingsOverlay, timeout, () => {
      document.body.classList.remove('settings-preview-closing');
      clearStagePreviewVars();
      setPageInert(false);
      if (typeof onClosed === 'function') {
        onClosed();
        return;
      }
      focusWhenAvailable(
        lastFocusedBeforePanel,
        document.getElementById('engine-toggle'),
        document.getElementById('search-input'),
      );
    });
    if (!started) {
      document.body.classList.remove('settings-preview-closing');
      clearStagePreviewVars();
      setPageInert(false);
    }
  }

  function applyAll() {
    gallery.reconcileState();
    themeApi?.setSearchGlassStyle?.(settings.searchGlassStyle);
    wallpaperView.applyBackground();
    applyFont();
    applyRadius();
    wallpaperView.applyShadowStrength();
    applyTabTitle();
    syncUISuggestions();
    wallpaperView.rotateWallpaperIfDue();
    wallpaperView.scheduleWallpaperRotation();
    if (paletteMigrationNotice) {
      if (typeof paletteMigrationNotice === 'string') {
        showToast(t(paletteMigrationNotice));
      } else if (paletteMigrationNotice.key === 'notice.paletteMigrated') {
        const labelKey = getPaletteLabelKey(paletteMigrationNotice.paletteId);
        showToast(t(paletteMigrationNotice.key, { name: labelKey ? t(labelKey) : paletteMigrationNotice.paletteId }));
      }
      paletteMigrationNotice = '';
    }
  }

  modeToggle.addEventListener('click', (e) => {
    const opt = e.target.closest('.mode-option');
    if (!opt) return;
    updateLibrary(() => wallpaperAssets.setMode(opt.dataset.mode));
  });

  if (settingsNav) {
    settingsNav.addEventListener('click', (event) => {
      const tab = event.target.closest('[role="tab"]');
      if (tab) setSettingsCategory(tab.dataset.settingsTab, false);
    });
    settingsNav.addEventListener('keydown', (event) => {
      const tabs = Array.from(settingsNav.querySelectorAll('[role="tab"]'));
      const currentIndex = tabs.indexOf(event.target.closest('[role="tab"]'));
      if (currentIndex < 0) return;
      let nextIndex = currentIndex;
      if (['ArrowDown', 'ArrowRight'].includes(event.key)) nextIndex = (currentIndex + 1) % tabs.length;
      else if (['ArrowUp', 'ArrowLeft'].includes(event.key)) nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = tabs.length - 1;
      else return;
      event.preventDefault();
      setSettingsCategory(tabs[nextIndex].dataset.settingsTab, true);
    });
  }

  shadowSlider.addEventListener('input', () => {
    settings.shadowStrength = parseInt(shadowSlider.value, 10);
    shadowSlider.setAttribute('aria-valuetext', String(settings.shadowStrength));
    shadowValue.textContent = settings.shadowStrength;
    wallpaperView.applyShadowStrength();
    saveSetting('shadowStrength');
  });

  overlaySlider.addEventListener('input', () => {
    settings.overlayStrength = parseInt(overlaySlider.value, 10);
    overlaySlider.setAttribute('aria-valuetext', `${settings.overlayStrength}%`);
    overlayValue.textContent = `${settings.overlayStrength}%`;
    wallpaperView.updateWallpaperPresentation();
    saveSetting('overlayStrength');
  });

  tabTitleInput.addEventListener('input', () => {
    settings.tabTitle = tabTitleInput.value.trim();
    applyTabTitle();
    saveSetting('tabTitle');
  });
  tabTitleInput.addEventListener('blur', () => {
    tabTitleInput.value = settings.tabTitle || '';
  });

  if (suggestionsToggle && searchApi) {
    suggestionsToggle.addEventListener('click', () => searchApi.toggleSuggestions());
  }

  fontOptions.addEventListener('click', (e) => {
    const opt = e.target.closest('.font-option');
    if (!opt) return;
    settings.font = opt.dataset.font;
    saveSetting('font');
    applyFont();
    syncUI();
  });

  radiusOptions.addEventListener('click', (e) => {
    const opt = e.target.closest('.theme-option');
    if (!opt) return;
    settings.radius = opt.dataset.radius;
    saveSetting('radius');
    applyRadius();
    syncUI();
  });

  [
    [fontOptions, '.font-option'],
    [radiusOptions, '.theme-option'],
  ].forEach(([container, selector]) => enableRadioKeyboard(container, selector));

  if (onboardingReplayBtn && onboardingApi) {
    onboardingReplayBtn.addEventListener('click', () => {
      closePanel(() => {
        onboardingApi.start();
      });
    });
  }

  settingsOverlay.addEventListener('click', () => closePanel());
  closeBtn.addEventListener('click', () => closePanel());

  window.addEventListener('resize', () => {
    if (!panel.hasAttribute('hidden') && !panel.classList.contains('is-closing')) {
      const isSplit = updateStagePreviewLayout();
      setPageInert(!isSplit && !gallery.isConfirmOpen());
    }
  });

  document.addEventListener('keydown', (e) => {
    const isPanelActive = !panel.hasAttribute('hidden') && !panel.classList.contains('is-closing');
    if (gallery.isConfirmOpen()) {
      trapFocus(e, gallery.confirmDialog);
    } else if (isPanelActive && (panel.contains(document.activeElement) || window.innerWidth < DESKTOP_SPLIT_MIN_WIDTH)) {
      trapFocus(e, panel);
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === ',' || e.code === 'Comma')) {
      if (gallery.isConfirmOpen()) return;
      e.preventDefault();
      if (!isPanelActive) openPanel(document.activeElement);
      else closePanel();
      return;
    }
    if (e.key === 'Escape') {
      if (gallery.handleEscape()) return;
      if (isPanelActive && searchApi?.hasOpenPopup?.()) {
        searchApi.closePopups();
        return;
      }
      if (isPanelActive) {
        closePanel();
      }
    }
  });

  loadSettings();
  const settingsReady = ensureLibrary()
    .then((state) => applyLibrary(state, false))
    .catch((error) => console.error('Failed to initialize wallpaper storage', error));
  preferences.subscribe(syncSavedPreferences);
  searchApi?.subscribe(syncUISuggestions);
  const refreshFromStorage = () => refreshLibrary().catch(() => {});
  wallpaperAssets.subscribe(refreshFromStorage);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshFromStorage();
  });

  window.addEventListener('pagehide', () => {
    if (saveTimer) flushSettings();
    clearToast();
    wallpaperView.clearTimersAndObservers();
  });

  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    wallpaperView.observeEngineIcon();
    refreshFromStorage();
    wallpaperView.rotateWallpaperIfDue();
    wallpaperView.scheduleWallpaperRotation();
  });

  const api = { open: openPanel };
  window.__settingsPanel = api;

  settingsReady.finally(() => {
    applyAll();
    wallpaperBing.refreshAvailability();
    wallpaperBing.maybeAutoSyncOnStartup();
  });

  return api;
}
