import {
  closeAnimatedLayer,
  enableRadioKeyboard,
  focusWhenAvailable,
  openAnimatedLayer,
  prefersReducedMotion,
  setPageInert,
  syncContainerSegmentedIndicators,
  syncRadioOptions,
  syncSegmentedIndicator,
  trapFocus,
} from './modal.js';
import { initClockSettings } from './clock-settings.js';
import { getPaletteLabelKey, initThemePicker, migrateLegacyPalette } from './theme-picker.js';
import { clearToast, showToast } from './toast.js';
import { initWallpaperBing } from './wallpaper-bing.js';
import { initWallpaperGallery } from './wallpaper-gallery.js';
import { createWallpaperView } from './wallpaper-view.js';

const SETTINGS_CATEGORIES = ['appearance', 'wallpaper', 'clock', 'general'];

export function initSettingsPanel(searchApi, clockApi, onboardingApi) {
  const preferences = window.__willowPreferences;
  const wallpaperAssets = window.__wallpaperAssets;
  const themeApi = window.__theme;
  const t = (key, vars) => (window.__i18n ? window.__i18n.t(key, vars) : key);

  const isChromeStore = Boolean(preferences?.isChromeStore);
  const DEFAULTS = {
    bgMode: isChromeStore ? 'color' : 'wallpaper',
    lightPalette: themeApi?.defaultLightPalette || 'sky-aero',
    darkPalette: themeApi?.defaultDarkPalette || 'midnight-aero',
    searchGlassStyle: themeApi?.defaultSearchGlassStyle || 'minimal',
    wallpapers: [],
    activeWallpaperId: '',
    font: 'system',
    overlayStrength: themeApi?.defaultOverlayStrength ?? 5,
    readabilityStrength: themeApi?.defaultReadabilityStrength ?? 100,
    shadowStrength: themeApi?.defaultShadowStrength ?? 20,
    tabTitle: '',
    clockStyle: themeApi?.defaultClockStyle || 'sans',
    clockSize: themeApi?.defaultClockSize || 'normal',
    clockFormat: '24h',
    showSeconds: false,
    searchMottoMode: 'default',
    searchMottoText: '',
    schemaVersion: 2,
    wallpaperSource: isChromeStore ? 'local' : 'bing',
    bingEnabled: !isChromeStore,
    bingHasEverEnabled: !isChromeStore,
    bingSwitchMode: 'daily',
    bingRotationInterval: '1h',
    bingRotationOrder: 'sequence',
    bingAutoReplenish: false,
    bingLastRotationAt: 0,
    bingRandomQueue: [],
    bingDailyAppliedDate: '',
    bingManualOverrideDate: '',
    bingManualOverrideFromMigration: false,
    activeBingDateKey: '',
    bingLastSyncDate: '',
    showWallpaperAttribution: false,
    onlineWallpapers: [],
    localSwitchMode: 'fixed',
    localRotationInterval: '1h',
    localRotationOrder: 'sequence',
    localLastRotationAt: 0,
    localRandomQueue: [],
    bingSelectionVersion: 0,
  };

  const settings = { ...DEFAULTS };

  const panel = document.getElementById('settings-panel');
  const newtabStage = document.getElementById('newtab-stage');
  const closeBtn = document.getElementById('settings-close');
  const DESKTOP_SPLIT_MIN_WIDTH = 760;
  const settingsNav = document.getElementById('settings-nav');
  const modeToggle = document.getElementById('mode-toggle');
  const overlaySlider = document.getElementById('overlay-slider');
  const overlayValue = document.getElementById('overlay-value');
  const readabilitySlider = document.getElementById('readability-slider');
  const readabilityValue = document.getElementById('readability-value');
  const shadowSlider = document.getElementById('shadow-slider');
  const shadowValue = document.getElementById('shadow-value');
  const fontOptions = document.getElementById('font-options');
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
      showToast(t('error.settingsSaveFailed'), { isError: true });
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
        showToast(t('error.settingsSaveFailed'), { isError: true });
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
    Object.keys(settings).forEach((key) => { delete settings[key]; });
    Object.assign(settings, DEFAULTS, savedPreferences, wallpaperAssets.readStartupLibrary());
    if (!Object.hasOwn(savedPreferences, 'lightPalette')) {
      delete settings.lightPalette;
    }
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
    if (!themeApi?.clockStyles?.includes(settings.clockStyle)) {
      settings.clockStyle = themeApi?.defaultClockStyle || 'sans';
    }
    const validClockSizes = themeApi?.clockSizes || ['compact', 'normal', 'large'];
    if (!validClockSizes.includes(settings.clockSize)) {
      settings.clockSize = themeApi?.defaultClockSize || 'normal';
    }
    themeApi?.setClockSize?.(settings.clockSize);
    settings.clockFormat = settings.clockFormat === '12h' ? '12h' : '24h';
    settings.showSeconds = settings.showSeconds === true;
    if (!['default', 'custom', 'none'].includes(settings.searchMottoMode)) {
      settings.searchMottoMode = 'default';
    }
    settings.searchMottoText = String(settings.searchMottoText ?? '').trim().slice(0, 60);
    settings.overlayStrength = preferences.normalizeOverlayStrength(settings.overlayStrength);
    settings.readabilityStrength = preferences.normalizeReadabilityStrength(settings.readabilityStrength);
    settings.shadowStrength = preferences.normalizeShadowStrength(settings.shadowStrength);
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
      if (reportFailure) showToast(t('error.wallpaperStorageUnavailable'), { isError: true });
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
    const wasBingActive = settings.bgMode === 'wallpaper' && settings.wallpaperSource === 'bing' && settings.bingEnabled;
    const isNextBingActive = state.bgMode === 'wallpaper' && state.wallpaperSource === 'bing' && state.bingEnabled;
    const shouldAbortBingPick = !state.bingEnabled
      || (wasBingActive && !isNextBingActive)
      || (settings.bgMode !== state.bgMode && state.bgMode === 'color')
      || (settings.wallpaperSource !== state.wallpaperSource && state.wallpaperSource === 'local')
      || settings.bingSwitchMode !== state.bingSwitchMode;
    const { revision, ...snapshot } = state;
    libraryRevision = revision;
    Object.assign(settings, snapshot);
    gallery?.reconcileState();
    if (!wallpaperBing?.canAutoNetwork?.(settings)) {
      wallpaperBing?.abortAutoSync?.();
    }
    wallpaperBing?.cancelSupersededPick(state.bingSelectionVersion);
    if (shouldAbortBingPick) {
      wallpaperBing?.abortPickDownloads?.();
    }
    if (!render) return;
    if (backgroundChanged || (settings.bgMode === 'wallpaper' && active && !wallpaperView.hasActiveWallpaperData())) {
      wallpaperView.applyBackground();
    } else if (attributionChanged) {
      // A newly visible or longer credit needs its own backdrop sample, even in another tab.
      wallpaperView.updateWallpaperPresentation();
    }
    if (!panel.hidden && activeCategory === 'appearance' && backgroundChanged) themePicker.syncThemePickerUI();
    if (!panel.hidden && activeCategory === 'wallpaper') {
      gallery.renderWallpaperGallery();
      gallery.syncWallpaperControls();
      wallpaperBing.syncUI();
    }
    wallpaperView.scheduleWallpaperRotation();
  }

  async function refreshLibrary() {
    await ensureLibrary();
    applyLibrary(await wallpaperAssets.getLibrary());
  }

  function applyFont() {
    if (themeApi?.setFont) {
      themeApi.setFont(settings.font);
      return;
    }
    const resolved = themeApi?.fontStacks?.[settings.font] ? settings.font : 'system';
    const stack = themeApi?.fontStacks?.[resolved];
    document.documentElement.dataset.font = resolved;
    if (stack) document.documentElement.style.setProperty('--font-body', stack);
  }

  function applyTabTitle() {
    document.title = settings.tabTitle || 'WillowTab';
  }

  function syncUISuggestions() {
    if (!suggestionsToggle || !searchApi) return;
    const enabled = searchApi.suggestionsEnabled;
    document.body.dataset.suggestionsEnabled = String(enabled);
    suggestionsToggle.dataset.enabled = String(enabled);
    suggestionsToggle.checked = enabled;
  }

  const themePicker = initThemePicker({
    settings,
    saveSetting,
    onAppearanceChange() {
      if (settings.bgMode !== 'wallpaper') wallpaperView.applyBackground();
      if (!panel.hidden) syncUI();
    },
    onOpenWallpapers() {
      setSettingsCategory('wallpaper', false);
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
      if (view === 'bing') wallpaperBing?.syncUI();
    },
    onLocalSourceActivated() {
      wallpaperBing?.abortAutoSync(true);
      wallpaperBing?.abortPickDownloads?.();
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
    onClockSizeChange() {
      themeApi?.setClockSize?.(settings.clockSize);
      notifyClockPresentationChange();
    },
    t,
  });

  function syncSliderProgress(slider) {
    if (!slider) return;
    const min = Number(slider.min || 0);
    const max = Number(slider.max || 100);
    const value = Number(slider.value || 0);
    const pct = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;
    slider.style.setProperty('--range-progress', `${pct.toFixed(2)}%`);
  }

  function syncUI() {
    themePicker.syncThemePickerUI();
    gallery.renderWallpaperGallery();
    gallery.syncWallpaperControls();
    wallpaperBing.syncUI();
    clockSettings.syncClockSettingsUI();
    clockSettings.syncClockSize?.();

    settings.shadowStrength = preferences.normalizeShadowStrength(settings.shadowStrength);
    shadowSlider.value = settings.shadowStrength;
    shadowSlider.setAttribute('aria-valuetext', String(settings.shadowStrength));
    shadowValue.textContent = settings.shadowStrength;
    syncSliderProgress(shadowSlider);

    settings.overlayStrength = preferences.normalizeOverlayStrength(settings.overlayStrength);
    overlaySlider.value = settings.overlayStrength;
    overlaySlider.setAttribute('aria-valuetext', `${settings.overlayStrength}%`);
    overlayValue.textContent = `${settings.overlayStrength}%`;
    syncSliderProgress(overlaySlider);

    if (readabilitySlider && readabilityValue) {
      settings.readabilityStrength = preferences.normalizeReadabilityStrength(settings.readabilityStrength);
      readabilitySlider.value = settings.readabilityStrength;
      readabilitySlider.setAttribute('aria-valuetext', `${settings.readabilityStrength}%`);
      readabilityValue.textContent = `${settings.readabilityStrength}%`;
      syncSliderProgress(readabilitySlider);
    }

    syncRadioOptions(fontOptions, '.font-option', 'font', settings.font);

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
    overlayStrength: () => wallpaperView.updateWallpaperPresentation(),
    readabilityStrength: () => wallpaperView.updateWallpaperPresentation(),
    shadowStrength: () => wallpaperView.applyShadowStrength(),
    tabTitle: applyTabTitle,
    clockStyle() {
      themeApi?.setClockStyle?.(settings.clockStyle);
      notifyClockPresentationChange();
    },
    clockSize() {
      themeApi?.setClockSize?.(settings.clockSize);
      notifyClockPresentationChange();
    },
    clockFormat: notifyClockPresentationChange,
    showSeconds: notifyClockPresentationChange,
    searchMottoMode() {},
    searchMottoText() {},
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

  const paneEnterCleanup = new WeakMap();

  function clearPaneEnterAnimation(pane) {
    if (!pane) return;
    const onEnd = paneEnterCleanup.get(pane);
    if (onEnd) {
      pane.removeEventListener('animationend', onEnd);
      pane.removeEventListener('animationcancel', onEnd);
      paneEnterCleanup.delete(pane);
    }
    pane.classList.remove('is-pane-entering');
  }

  function triggerPaneEnterAnimation(pane) {
    if (!pane || panel.hidden || prefersReducedMotion()) return;
    clearPaneEnterAnimation(pane);
    void pane.offsetWidth;
    const onEnd = (event) => {
      if (event.target !== pane) return;
      clearPaneEnterAnimation(pane);
    };
    paneEnterCleanup.set(pane, onEnd);
    pane.addEventListener('animationend', onEnd);
    pane.addEventListener('animationcancel', onEnd);
    pane.classList.add('is-pane-entering');
  }

  function setSettingsCategory(category, focusTab = false) {
    const nextCategory = SETTINGS_CATEGORIES.includes(category) ? category : 'appearance';
    const categoryChanged = activeCategory !== nextCategory;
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
      syncSegmentedIndicator(settingsNav);
    }

    let currentPane = null;
    for (const key of SETTINGS_CATEGORIES) {
      const pane = document.getElementById(`settings-pane-${key}`);
      if (!pane) continue;
      const isCurrent = key === nextCategory;
      clearPaneEnterAnimation(pane);
      pane.hidden = !isCurrent;
      if (isCurrent) {
        currentPane = pane;
        if (categoryChanged) pane.closest('.settings-panes')?.scrollTo(0, 0);
      }
    }

    if (nextCategory === 'wallpaper') {
      if (categoryChanged || panel.hidden) {
        const useLocal = settings.bgMode === 'wallpaper' && settings.wallpaperSource === 'local' && settings.wallpapers.length > 0;
        gallery.setWallpaperSubView(useLocal ? 'library' : 'bing');
        if (useLocal) wallpaperBing.syncUI();
      }
    } else if (nextCategory === 'clock') {
      clockSettings.syncClockSettingsUI();
      clockSettings.syncClockSize?.();
    }

    if (currentPane) {
      syncContainerSegmentedIndicators(currentPane, { instant: true });
      if (categoryChanged) {
        triggerPaneEnterAnimation(currentPane);
      }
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
    const sidebarWidth = vw >= 1120 ? 448 : (vw >= 900 ? 390 : 340);
    const sidebarOuter = sidebarWidth + 14;
    const padX = Math.max(24, Math.round(vw * 0.03));
    const padY = Math.max(32, Math.round(vh * 0.05));
    const availW = Math.max(240, vw - sidebarOuter - padX * 2);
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
    if (onboardingApi?.isSettingsEntryLocked?.()) return;
    onboardingApi?.completeBySettingsOpen?.();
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
      syncContainerSegmentedIndicators(panel, { instant: true });
      closeBtn.focus();
    });
    syncContainerSegmentedIndicators(panel, { instant: true });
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
      if (settings.bgMode === 'wallpaper' && wallpaperView.hasActiveWallpaperData()) {
        wallpaperView.updateWallpaperPresentation();
      }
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
      if (settings.bgMode === 'wallpaper' && wallpaperView.hasActiveWallpaperData()) {
        wallpaperView.updateWallpaperPresentation();
      }
    }
  }

  function applyAll() {
    gallery.reconcileState();
    themeApi?.setSearchGlassStyle?.(settings.searchGlassStyle);
    themeApi?.setClockSize?.(settings.clockSize);
    wallpaperView.applyBackground();
    applyFont();
    wallpaperView.applyShadowStrength();
    applyTabTitle();
    syncUISuggestions();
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

  modeToggle.addEventListener('click', async (e) => {
    const opt = e.target.closest('.mode-option');
    if (!opt) return;
    const nextMode = opt.dataset.mode;
    if (nextMode === 'color') {
      wallpaperBing.abortAutoSync(true);
      wallpaperBing.abortPickDownloads?.();
    }
    await updateLibrary(() => wallpaperAssets.setMode(nextMode));
    if (nextMode === 'wallpaper' && wallpaperBing.canAutoNetwork(settings)) {
      wallpaperBing.maybeAutoSyncOnStartup({ userInitiated: settings.bingSwitchMode === 'daily' });
    }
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
    settings.shadowStrength = preferences.normalizeShadowStrength(shadowSlider.valueAsNumber);
    shadowSlider.value = settings.shadowStrength;
    shadowSlider.setAttribute('aria-valuetext', String(settings.shadowStrength));
    shadowValue.textContent = settings.shadowStrength;
    syncSliderProgress(shadowSlider);
    wallpaperView.applyShadowStrength();
    saveSetting('shadowStrength');
  });

  overlaySlider.addEventListener('input', () => {
    settings.overlayStrength = preferences.normalizeOverlayStrength(overlaySlider.valueAsNumber);
    overlaySlider.value = settings.overlayStrength;
    overlaySlider.setAttribute('aria-valuetext', `${settings.overlayStrength}%`);
    overlayValue.textContent = `${settings.overlayStrength}%`;
    syncSliderProgress(overlaySlider);
    wallpaperView.updateWallpaperPresentation();
    saveSetting('overlayStrength');
  });

  if (readabilitySlider && readabilityValue) {
    readabilitySlider.addEventListener('input', () => {
      settings.readabilityStrength = preferences.normalizeReadabilityStrength(readabilitySlider.valueAsNumber);
      readabilitySlider.setAttribute('aria-valuetext', `${settings.readabilityStrength}%`);
      readabilityValue.textContent = `${settings.readabilityStrength}%`;
      syncSliderProgress(readabilitySlider);
      wallpaperView.updateWallpaperPresentation();
      saveSetting('readabilityStrength');
    });
  }

  tabTitleInput.addEventListener('input', () => {
    settings.tabTitle = tabTitleInput.value.trim();
    applyTabTitle();
    saveSetting('tabTitle');
  });
  tabTitleInput.addEventListener('blur', () => {
    tabTitleInput.value = settings.tabTitle || '';
  });

  if (suggestionsToggle && searchApi) {
    suggestionsToggle.addEventListener('change', async () => {
      suggestionsToggle.disabled = true;
      try {
        await searchApi.toggleSuggestions();
      } finally {
        suggestionsToggle.disabled = false;
        syncUISuggestions();
      }
    });
  }

  fontOptions.addEventListener('click', (e) => {
    const opt = e.target.closest('.font-option');
    if (!opt) return;
    settings.font = opt.dataset.font;
    saveSetting('font');
    applyFont();
    syncUI();
  });

  enableRadioKeyboard(fontOptions, '.font-option');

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
      if (onboardingApi?.isSettingsEntryLocked?.()) {
        e.preventDefault();
        return;
      }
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
  async function runForegroundWallpaperChecks() {
    try {
      await refreshLibrary();
      await wallpaperBing.refreshAvailability();
      if (document.hidden) return;
      await wallpaperView.rotateWallpaperIfDue();
      wallpaperView.scheduleWallpaperRotation();
      await wallpaperBing.maybeAutoSyncOnStartup();
      if (!panel.hidden) syncUI();
    } catch (_) {}
  }

  const refreshFromStorage = () => refreshLibrary().catch(() => {});
  wallpaperAssets.subscribe(refreshFromStorage);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      wallpaperView.pauseRotationTimer();
      wallpaperBing.abortAutoSync();
    } else {
      runForegroundWallpaperChecks();
    }
  });

  window.addEventListener('pagehide', (event) => {
    if (saveTimer) flushSettings();
    clearToast();
    wallpaperView.clearTimersAndObservers(event.persisted);
  });

  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    wallpaperView.observeEngineIcon();
    runForegroundWallpaperChecks();
  });

  const api = { open: openPanel };
  window.__settingsPanel = api;

  settingsReady.finally(async () => {
    applyAll();
    try {
      await wallpaperBing.refreshAvailability();
      if (!document.hidden) {
        await wallpaperView.rotateWallpaperIfDue();
        wallpaperView.scheduleWallpaperRotation();
        await wallpaperBing.maybeAutoSyncOnStartup();
      }
    } catch (_) {}
  });

  return api;
}
