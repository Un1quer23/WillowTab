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
import { getPaletteLabelKey, initThemePicker, migrateLegacyPalette } from './theme-picker.js';
import { clearToast, showToast } from './toast.js';
import { initWallpaperGallery } from './wallpaper-gallery.js';
import { createWallpaperView } from './wallpaper-view.js';

const FONT_STACKS = {
  serif: "Georgia, 'Times New Roman', 'Songti SC', 'SimSun', serif",
  system: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft YaHei', 'PingFang SC', sans-serif",
  mono: "'Cascadia Code', 'Fira Code', 'JetBrains Mono', 'Consolas', 'Courier New', 'Microsoft YaHei', monospace",
};

export function initSettingsPanel(searchApi) {
  const preferences = window.__willowPreferences;
  const wallpaperAssets = window.__wallpaperAssets;
  const themeApi = window.__theme;
  const t = (key, vars) => (window.__i18n ? window.__i18n.t(key, vars) : key);

  const DEFAULTS = {
    bgMode: 'color',
    lightPalette: themeApi?.defaultLightPalette || 'sage',
    darkPalette: themeApi?.defaultDarkPalette || 'warm-charcoal',
    wallpapers: [],
    activeWallpaperId: '',
    font: 'serif',
    radius: themeApi?.defaultRadius || '28px',
    overlayStrength: 25,
    shadowStrength: 25,
    settingsBtnPosition: 'footer',
    tabTitle: '',
    showGreeting: true,
    wallpaperReadability: true,
    wallpaperSurfaceMode: 'light',
    wallpaperRotation: 'off',
    wallpaperRotationMode: 'sequence',
    lastWallpaperRotationAt: 0,
  };

  const settings = { ...DEFAULTS };

  const settingsBtn = document.getElementById('settings-btn');
  const panel = document.getElementById('settings-panel');
  const closeBtn = document.getElementById('settings-close');
  const backBtn = document.getElementById('settings-back');
  const panelTitle = document.getElementById('settings-panel-title');
  const mainSettingsView = document.getElementById('settings-main-view');
  const wallpaperSettingsView = document.getElementById('wallpaper-settings-view');
  const modeToggle = document.getElementById('mode-toggle');
  const wallpaperSection = document.getElementById('wallpaper-section');
  const wallpaperOpenBtn = document.getElementById('wallpaper-open-btn');
  const overlaySlider = document.getElementById('overlay-slider');
  const overlayValue = document.getElementById('overlay-value');
  const shadowSlider = document.getElementById('shadow-slider');
  const shadowValue = document.getElementById('shadow-value');
  const fontOptions = document.getElementById('font-options');
  const radiusOptions = document.getElementById('radius-options');
  const btnPosOptions = document.getElementById('settings-btn-position-options');
  const tabTitleInput = document.getElementById('tab-title-input');
  const greetingToggle = document.getElementById('greeting-toggle');
  const suggestionsToggle = document.getElementById('suggestions-toggle');
  const aboutBtn = document.getElementById('about-btn');
  const aboutPanel = document.getElementById('about-panel');
  const aboutClose = document.getElementById('about-close');
  const aboutOverlay = document.getElementById('about-overlay');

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
  let aboutReturnFocus = null;
  let settingsPanelView = 'main';
  let paletteMigrationNotice = '';

  function writeImmediatePreference(field) {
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
    Object.keys(settings).forEach((key) => { delete settings[key]; });
    Object.assign(settings, DEFAULTS, savedPreferences, wallpaperAssets.readStartupLibrary());
    if (!Object.hasOwn(savedPreferences, 'lightPalette')) {
      delete settings.lightPalette;
    }
    if (!['auto', 'light', 'dark'].includes(settings.wallpaperSurfaceMode)) settings.wallpaperSurfaceMode = 'light';
    if (themeApi?.darkPalettes && !themeApi.darkPalettes.includes(settings.darkPalette)) {
      settings.darkPalette = themeApi.defaultDarkPalette;
    }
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
    const previous = settings.wallpapers.find((item) => item.id === settings.activeWallpaperId);
    const active = state.wallpapers.find((item) => item.id === state.activeWallpaperId);
    const backgroundChanged = settings.bgMode !== state.bgMode
      || previous?.id !== active?.id
      || previous?.brightness !== active?.brightness
      || previous?.complexity !== active?.complexity;
    const { revision, ...snapshot } = state;
    libraryRevision = revision;
    Object.assign(settings, snapshot);
    gallery?.reconcileState();
    if (!render) return;
    if (backgroundChanged || (settings.bgMode === 'wallpaper' && active && !wallpaperView.hasActiveWallpaperData())) {
      wallpaperView.applyBackground();
    }
    if (!panel.hidden) syncUI();
    wallpaperView.scheduleWallpaperRotation();
  }

  async function refreshLibrary() {
    await ensureLibrary();
    applyLibrary(await wallpaperAssets.getLibrary());
  }

  function applyFont() {
    const stack = FONT_STACKS[settings.font] || FONT_STACKS.serif;
    document.documentElement.style.setProperty('--font-body', stack);
  }

  function applyRadius() {
    document.documentElement.style.setProperty('--radius-ui', settings.radius);
  }

  function applySettingsBtnPosition() {
    themeApi?.setSettingsButtonPosition(settings.settingsBtnPosition);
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
    panel,
    closeBtn,
    backBtn,
    wallpaperSection,
    wallpaperOpenBtn,
  });

  function syncUI() {
    themePicker.syncThemePickerUI();
    gallery.renderWallpaperGallery();
    gallery.syncWallpaperControls();

    shadowSlider.value = settings.shadowStrength;
    shadowSlider.setAttribute('aria-valuetext', String(settings.shadowStrength));
    shadowValue.textContent = settings.shadowStrength;

    overlaySlider.value = settings.overlayStrength;
    overlaySlider.setAttribute('aria-valuetext', `${settings.overlayStrength}%`);
    overlayValue.textContent = `${settings.overlayStrength}%`;

    syncRadioOptions(fontOptions, '.font-option', 'font', settings.font);
    syncRadioOptions(radiusOptions, '.theme-option', 'radius', settings.radius);

    if (btnPosOptions) {
      syncRadioOptions(btnPosOptions, '.theme-option', 'position', settings.settingsBtnPosition);
    }

    if (document.activeElement !== tabTitleInput) tabTitleInput.value = settings.tabTitle || '';
    greetingToggle.checked = settings.showGreeting !== false;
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
    font: applyFont,
    radius: applyRadius,
    overlayStrength: () => wallpaperView.updateWallpaperPresentation(),
    shadowStrength: () => wallpaperView.applyShadowStrength(),
    settingsBtnPosition: applySettingsBtnPosition,
    tabTitle: applyTabTitle,
    showGreeting: () => wallpaperView.updateWallpaperPresentation(),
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

  function setSettingsView(view) {
    settingsPanelView = view === 'wallpaper' ? 'wallpaper' : 'main';
    panel.scrollTop = 0;
    const isWallpaperView = settingsPanelView === 'wallpaper';
    if (!isWallpaperView) {
      gallery.setWallpaperSelectionMode(false);
      gallery.closeWallpaperAddMenu(false);
    }
    if (mainSettingsView) mainSettingsView.hidden = isWallpaperView;
    if (wallpaperSettingsView) wallpaperSettingsView.hidden = !isWallpaperView;
    if (backBtn) backBtn.hidden = !isWallpaperView;
    if (panelTitle) {
      panelTitle.textContent = isWallpaperView ? t('settings.wallpaperSettings') : t('settings.title');
    }
    if (isWallpaperView) {
      gallery.setWallpaperSubView('library');
      syncUI();
    }
    const activeView = isWallpaperView ? wallpaperSettingsView : mainSettingsView;
    if (activeView) activeView.scrollTop = 0;
  }

  function openPanel(returnFocus = document.activeElement) {
    lastFocusedBeforePanel = returnFocus;
    setPageInert(true);
    setSettingsView('main');
    syncUI();
    openAnimatedLayer(panel, settingsOverlay, () => {
      closeBtn.focus();
    });
  }

  function closePanel() {
    gallery.setWallpaperSelectionMode(false);
    gallery.closeWallpaperAddMenu(false);
    const timeout = prefersReducedMotion() ? 170 : 270;
    closeAnimatedLayer(panel, settingsOverlay, timeout, () => {
      setSettingsView('main');
      setPageInert(false);
      focusWhenAvailable(lastFocusedBeforePanel, settingsBtn);
    });
  }

  function openAbout() {
    aboutReturnFocus = document.activeElement;
    panel.inert = true;
    openAnimatedLayer(aboutPanel, aboutOverlay, () => {
      aboutClose.focus();
    });
  }

  function closeAbout() {
    const timeout = prefersReducedMotion() ? 170 : 230;
    closeAnimatedLayer(aboutPanel, aboutOverlay, timeout, () => {
      panel.inert = false;
      focusWhenAvailable(aboutReturnFocus, aboutBtn);
    });
  }

  function applyAll() {
    gallery.reconcileState();
    wallpaperView.applyBackground();
    applyFont();
    applyRadius();
    wallpaperView.applyShadowStrength();
    applySettingsBtnPosition();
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

  if (wallpaperOpenBtn) {
    wallpaperOpenBtn.addEventListener('click', () => {
      setSettingsView('wallpaper');
      if (backBtn) backBtn.focus();
    });
  }

  if (backBtn) {
    backBtn.addEventListener('click', () => {
      setSettingsView('main');
      if (wallpaperOpenBtn && !wallpaperSection.hidden) wallpaperOpenBtn.focus();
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

  greetingToggle.addEventListener('change', () => {
    try {
      preferences.write('showGreeting', greetingToggle.checked);
    } catch (error) {
      greetingToggle.checked = settings.showGreeting !== false;
      console.error('Preference update failed', error);
      showToast(t('error.settingsSaveFailed'));
    }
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

  if (btnPosOptions) {
    btnPosOptions.addEventListener('click', (e) => {
      const opt = e.target.closest('.theme-option');
      if (!opt) return;
      settings.settingsBtnPosition = opt.dataset.position;
      saveSetting('settingsBtnPosition');
      applySettingsBtnPosition();
      syncUI();
    });
  }

  [
    [fontOptions, '.font-option'],
    [radiusOptions, '.theme-option'],
    [btnPosOptions, '.theme-option'],
  ].forEach(([container, selector]) => enableRadioKeyboard(container, selector));

  settingsOverlay.addEventListener('click', closePanel);
  settingsBtn.addEventListener('click', () => openPanel(settingsBtn));
  closeBtn.addEventListener('click', closePanel);
  aboutBtn.addEventListener('click', openAbout);
  aboutClose.addEventListener('click', closeAbout);
  if (aboutOverlay) aboutOverlay.addEventListener('click', closeAbout);

  document.addEventListener('keydown', (e) => {
    if (gallery.isConfirmOpen()) {
      trapFocus(e, gallery.confirmDialog);
    } else if (!aboutPanel.hasAttribute('hidden')) {
      trapFocus(e, aboutPanel);
    } else if (!panel.hasAttribute('hidden')) {
      trapFocus(e, panel);
    }
    if (e.key === 'Escape') {
      if (gallery.handleEscape()) return;
      if (!aboutPanel.hasAttribute('hidden')) {
        closeAbout();
      } else if (!panel.hasAttribute('hidden') && settingsPanelView === 'wallpaper') {
        setSettingsView('main');
        if (wallpaperOpenBtn && !wallpaperSection.hidden) wallpaperOpenBtn.focus();
      } else if (!panel.hasAttribute('hidden')) {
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
  });

  return api;
}
