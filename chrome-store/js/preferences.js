(() => {
  const LEGACY_KEY = 'newtab-settings';
  const FIELD_PREFIX = 'newtab-setting:';
  const READABILITY_STEP = 5;
  const DEFAULT_READABILITY_STRENGTH = 100;
  const OVERLAY_STEP = 5;
  const DEFAULT_OVERLAY_STRENGTH = 5;
  const SHADOW_STEP = 5;
  const DEFAULT_SHADOW_STRENGTH = 20;
  const FIELDS = [
    'bgColor', 'lightPalette', 'darkPalette', 'searchGlassStyle',
    'font', 'overlayStrength', 'readabilityStrength', 'shadowStrength', 'tabTitle',
    'clockStyle', 'clockSize', 'clockFormat', 'showSeconds',
    'searchMottoMode', 'searchMottoText',
    'enableSuggestions', 'bingEnabled',
  ];
  const listeners = new Set();
  let legacyRaw;
  let legacySettings = {};

  function normalizeSteppedRange(value, { min, max, step, fallback }) {
    if (value == null || value === '') return fallback;
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return fallback;
    return Math.round(Math.min(max, Math.max(min, numeric)) / step) * step;
  }

  function normalizeReadabilityStrength(value) {
    return normalizeSteppedRange(value, {
      min: 0,
      max: 100,
      step: READABILITY_STEP,
      fallback: DEFAULT_READABILITY_STRENGTH,
    });
  }

  function normalizeOverlayStrength(value) {
    return normalizeSteppedRange(value, {
      min: 0,
      max: 50,
      step: OVERLAY_STEP,
      fallback: DEFAULT_OVERLAY_STRENGTH,
    });
  }

  function normalizeShadowStrength(value) {
    return normalizeSteppedRange(value, {
      min: 0,
      max: 50,
      step: SHADOW_STEP,
      fallback: DEFAULT_SHADOW_STRENGTH,
    });
  }

  function normalizeFieldValue(field, value) {
    if (field === 'readabilityStrength') return normalizeReadabilityStrength(value);
    if (field === 'overlayStrength') return normalizeOverlayStrength(value);
    if (field === 'shadowStrength') return normalizeShadowStrength(value);
    return value;
  }

  const CORRUPT_LEGACY_VERSION = '__corrupt_legacy__';
  const CORRUPT_FIELD_VERSION = '__corrupt_field__';

  function readLegacyState() {
    let raw;
    try {
      raw = localStorage.getItem(LEGACY_KEY);
    } catch (_) {
      return { data: {}, failed: true, storageError: true };
    }
    if (raw === null) {
      legacyRaw = null;
      legacySettings = {};
      return { data: legacySettings, failed: false, storageError: false };
    }
    if (raw === legacyRaw) {
      return { data: legacySettings, failed: false, storageError: false };
    }
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        legacySettings = parsed;
        legacyRaw = raw;
        return { data: legacySettings, failed: false, storageError: false };
      }
      return { data: {}, failed: true, storageError: false };
    } catch (_) {
      return { data: {}, failed: true, storageError: false };
    }
  }

  function readLegacy() {
    return readLegacyState().data;
  }

  function readEntry(field) {
    let entry = null;
    let fieldFailed = false;
    let fieldStorageError = false;
    let raw = null;
    try {
      raw = localStorage.getItem(FIELD_PREFIX + field);
    } catch (_) {
      fieldFailed = true;
      fieldStorageError = true;
    }
    if (!fieldStorageError && raw !== null) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.hasOwn(parsed, 'value')) {
          entry = { value: parsed.value, version: parsed.version ?? '', failed: false };
        } else {
          fieldFailed = true;
        }
      } catch (_) {
        fieldFailed = true;
      }
    }
    if (!entry) {
      const legacy = readLegacyState();
      const hasLegacyValue = Object.hasOwn(legacy.data, field);
      const failed = fieldFailed || legacy.failed;
      const storageError = fieldStorageError || legacy.storageError;
      let version = '';
      if (storageError) {
        version = null;
      } else if (fieldFailed) {
        version = CORRUPT_FIELD_VERSION;
      } else if (legacy.failed) {
        version = CORRUPT_LEGACY_VERSION;
      }
      entry = {
        value: hasLegacyValue ? legacy.data[field] : undefined,
        version,
        failed,
      };
    }
    if (entry.value !== undefined) {
      entry.value = normalizeFieldValue(field, entry.value);
    }
    return entry;
  }

  function read() {
    const settings = {};
    for (const field of FIELDS) {
      try {
        const { value } = readEntry(field);
        if (value !== undefined) settings[field] = value;
      } catch (_) {}
    }
    return settings;
  }

  function notify(field) {
    listeners.forEach((listener) => listener(field));
  }

  function write(field, value) {
    localStorage.setItem(FIELD_PREFIX + field, JSON.stringify({
      value: normalizeFieldValue(field, value),
      version: crypto.randomUUID(),
    }));
    notify(field);
  }

  function clearMigratedWallpaperData() {
    const legacy = readLegacy();
    if (!legacy.wallpaper && !legacy.wallpapers?.some?.((wallpaper) => wallpaper?.data)) return;
    const next = { ...legacy };
    delete next.wallpaper;
    delete next.wallpaperBrightness;
    delete next.wallpaperComplexity;
    if (Array.isArray(next.wallpapers)) {
      next.wallpapers = next.wallpapers.map((wallpaper) => {
        if (!wallpaper?.data) return wallpaper;
        const metadata = { ...wallpaper };
        delete metadata.data;
        return metadata;
      });
    }
    try {
      const serialized = JSON.stringify(next);
      localStorage.setItem(LEGACY_KEY, serialized);
      legacyRaw = serialized;
      legacySettings = next;
    } catch (_) {}
  }

  window.addEventListener('storage', (event) => {
    try {
      if (event.storageArea !== localStorage) return;
    } catch (_) {
      return;
    }
    if (event.key === null) notify(null);
    else if (event.key.startsWith(FIELD_PREFIX)) notify(event.key.slice(FIELD_PREFIX.length));
  });

  window.__willowPreferences = {
    defaultReadabilityStrength: DEFAULT_READABILITY_STRENGTH,
    defaultOverlayStrength: DEFAULT_OVERLAY_STRENGTH,
    defaultShadowStrength: DEFAULT_SHADOW_STRENGTH,
    normalizeReadabilityStrength,
    normalizeOverlayStrength,
    normalizeShadowStrength,
    readLegacyState,
    readLegacy,
    readEntry,
    read,
    write,
    clearMigratedWallpaperData,
    subscribe(listener) {
      listeners.add(listener);
    },
    isChromeStore: document.documentElement.dataset.variant === 'chrome-store',
  };
})();
