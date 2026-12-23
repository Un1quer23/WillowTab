(() => {
  const DB_NAME = 'willowtab-assets';
  const DB_VERSION = 3;
  const WALLPAPERS = 'wallpapers';
  const LIBRARY = 'library';
  const THUMBNAILS = 'thumbnails';
  const ONLINE_WALLPAPERS = 'onlineWallpapers';
  const LIBRARY_KEY = 'state';
  const STARTUP_LIBRARY_KEY = 'wallpaper-startup-library';
  const STARTUP_PREVIEW_KEY = 'wallpaper-startup-preview';
  const STARTUP_PREVIEW_META_KEY = 'wallpaper-startup-preview-meta';
  const STARTUP_PREVIEW_DATA_KEY = 'wallpaper-startup-preview-data';
  const STARTUP_APPEARANCE_KEY = 'wallpaper-startup-appearance';
  const STARTUP_PREVIEW_VERSION = 3;
  const STARTUP_PREVIEW_MAX_CHARS = 110000;
  const STARTUP_PREVIEW_MAX_RAW_EDGE = 1280;
  const STARTUP_PREVIEW_TIERS = [
    { maxEdge: 960, quality: 0.72 },
    { maxEdge: 768, quality: 0.68 },
    { maxEdge: 640, quality: 0.64 },
    { maxEdge: 384, quality: 0.60 },
  ];
  const PREVIEW_SIZE = 192;
  const THUMBNAIL_CACHE_LIMIT = 120;
  const ONLINE_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
  const ROTATION_INTERVALS = {
    off: 0,
    '30m': 30 * 60 * 1000,
    '1h': 60 * 60 * 1000,
    '2h': 2 * 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
  };

  let dbPromise;
  let preloadedRecord = null;
  const libraryUpdates = typeof BroadcastChannel === 'function' ? new BroadcastChannel(DB_NAME) : null;
  const libraryListeners = new Set();
  const pendingThumbnails = new Map();
  const thumbnailCache = new Map();

  const SAFE_IMAGE_MIME_RE = /^image\/(?:png|jpe?g|webp|gif|bmp|avif|svg\+xml)$/i;

  function normalizeDataUrl(value) {
    return typeof value === 'string' ? value.replace(/\s+/g, '') : '';
  }

  function isSafeImageDataUrl(value) {
    return typeof value === 'string'
      && /^data:image\/(?:png|jpe?g|webp|gif|bmp|avif|svg\+xml);base64,[a-z0-9+/=\s]+$/i.test(value.trim());
  }

  function isSafeImageBlob(value) {
    if (typeof Blob === 'undefined' || !(value instanceof Blob) || value.size <= 0) return false;
    const mime = String(value.type || '').split(';')[0].trim();
    return SAFE_IMAGE_MIME_RE.test(mime);
  }

  function isSafeImageAsset(value) {
    return isSafeImageBlob(value) || isSafeImageDataUrl(value);
  }

  function isSafeImageUrl(value) {
    return isSafeImageDataUrl(value) || (typeof value === 'string' && /^blob:/i.test(value.trim()));
  }

  function dataUrlToBlob(dataUrl) {
    if (typeof Blob === 'undefined' || typeof atob !== 'function' || !isSafeImageDataUrl(dataUrl)) return null;
    const normalized = normalizeDataUrl(dataUrl);
    const commaIndex = normalized.indexOf(',');
    if (commaIndex < 0) return null;
    const header = normalized.slice(0, commaIndex);
    const base64 = normalized.slice(commaIndex + 1);
    const mimeMatch = /^data:([^;]+);base64$/i.exec(header);
    if (!mimeMatch || !SAFE_IMAGE_MIME_RE.test(mimeMatch[1])) return null;
    try {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Blob([bytes], { type: mimeMatch[1].toLowerCase() });
    } catch (_) {
      return null;
    }
  }

  function toStorableBlob(value) {
    if (isSafeImageBlob(value)) return value;
    if (isSafeImageDataUrl(value)) {
      return dataUrlToBlob(value) || normalizeDataUrl(value);
    }
    return null;
  }

  async function decodeImageAsset(asset) {
    let tempUrl = '';
    try {
      let src = '';
      if (isSafeImageBlob(asset)) {
        if (typeof URL?.createObjectURL !== 'function') throw new Error('Object URL unavailable');
        tempUrl = URL.createObjectURL(asset);
        src = tempUrl;
      } else if (isSafeImageDataUrl(asset)) {
        src = normalizeDataUrl(asset);
      } else {
        throw new Error('Unsupported image asset');
      }
      const image = new Image();
      image.src = src;
      await image.decode();
      return image;
    } finally {
      if (tempUrl) {
        try { URL.revokeObjectURL(tempUrl); } catch (_) {}
      }
    }
  }

  function getCachedThumbnail(id) {
    if (!id || !thumbnailCache.has(id)) return '';
    const data = thumbnailCache.get(id);
    thumbnailCache.delete(id);
    thumbnailCache.set(id, data);
    return data;
  }

  function setCachedThumbnail(id, data) {
    if (!id || !isSafeImageAsset(data)) return;
    if (thumbnailCache.has(id)) thumbnailCache.delete(id);
    thumbnailCache.set(id, data);
    while (thumbnailCache.size > THUMBNAIL_CACHE_LIMIT) {
      thumbnailCache.delete(thumbnailCache.keys().next().value);
    }
  }

  function notifyLibrary() {
    libraryListeners.forEach((listener) => listener());
  }
  libraryUpdates?.addEventListener('message', notifyLibrary);

  function readCache(key) {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch (_) {
      return null;
    }
  }

  function readStartupLibrary() {
    const cached = readCache(STARTUP_LIBRARY_KEY);
    if (cached && Number.isInteger(cached.revision) && Array.isArray(cached.wallpapers)) return cached;
    const legacy = window.__willowPreferences.readLegacy();
    return {
      bgMode: legacy.wallpaper || legacy.bgMode === 'wallpaper' ? 'wallpaper' : 'color',
      wallpapers: Array.isArray(legacy.wallpapers) ? legacy.wallpapers.filter((item) => item?.id) : [],
      activeWallpaperId: legacy.activeWallpaperId || '',
      wallpaper: legacy.wallpaper,
    };
  }

  function clearStartupAppearance() {
    try {
      localStorage.removeItem(STARTUP_APPEARANCE_KEY);
    } catch (_) {}
  }

  function getStartupAppearanceKey({
    id,
    overlayStrength = 5,
    readability = true,
    readabilityStrength,
    surfaceMode = 'unified-v1',
  } = {}) {
    if (!id) return '';
    const hasExplicitStrength = readabilityStrength !== undefined && readabilityStrength !== null && readabilityStrength !== '';
    const numericStrength = Number(readabilityStrength);
    const readabilityToken = hasExplicitStrength && Number.isFinite(numericStrength)
      ? `r${window.__willowPreferences.normalizeReadabilityStrength(numericStrength)}`
      : (readability ? 1 : 0);
    const normalizedOverlay = window.__willowPreferences?.normalizeOverlayStrength
      ? window.__willowPreferences.normalizeOverlayStrength(overlayStrength)
      : (Number(overlayStrength) || 0);
    return `${id}|${normalizedOverlay}|${readabilityToken}|${surfaceMode || 'unified-v1'}`;
  }

  function getStartupAppearance(key, colorScheme) {
    if (!key) return null;
    const saved = readCache(STARTUP_APPEARANCE_KEY);
    if (!saved || saved.key !== key || saved.v !== STARTUP_PREVIEW_VERSION || !saved.vars || typeof saved.vars !== 'object') {
      return null;
    }
    if (!colorScheme || saved.colorScheme === colorScheme) return saved;
    // Old snapshots predate theme-dependent glass. Never paint their search colors.
    if (!['light', 'dark'].includes(saved.colorScheme) || !saved.alternateGlass) return null;
    // Only the wallpaper, clock and foreground tone are shared. The controls
    // need fresh pixel samples with the new saturation after the image decodes.
    const vars = {};
    for (const prop of [
      '--wallpaper-text-color', '--wallpaper-time-color', '--wallpaper-time-scrim',
      '--wallpaper-flip-bg', '--wallpaper-swiss-accent',
      '--wallpaper-protection-rgb', '--wallpaper-protection-bg', '--wallpaper-search-backdrop-brightness',
      '--wallpaper-surface-border', '--wallpaper-button-bg', '--wallpaper-button-hover-bg',
    ]) {
      if (saved.vars[prop]) vars[prop] = saved.vars[prop];
    }
    for (const prop of ['--wallpaper-input-bg', '--wallpaper-motto-text', '--wallpaper-search-backdrop-brightness', '--wallpaper-attribution-bg']) {
      if (saved.alternateGlass[prop]) vars[prop] = saved.alternateGlass[prop];
    }
    return { ...saved, colorScheme, vars };
  }

  function saveStartupAppearance(key, snapshot) {
    if (!key || !snapshot || !snapshot.vars) return false;
    try {
      localStorage.setItem(STARTUP_APPEARANCE_KEY, JSON.stringify({
        key,
        v: STARTUP_PREVIEW_VERSION,
        colorScheme: snapshot.colorScheme,
        alternateGlass: snapshot.alternateGlass,
        surface: snapshot.surface === 'dark' ? 'dark' : 'light',
        readable: snapshot.readable !== false,
        timeTone: snapshot.timeTone === 'dark' ? 'dark' : 'light',
        searchTone: snapshot.searchTone === 'dark' ? 'dark' : 'light',
        bgColor: /^#[0-9a-f]{6}$/i.test(snapshot.bgColor || '') ? snapshot.bgColor : '',
        vars: snapshot.vars,
      }));
      return true;
    } catch (_) {
      return false;
    }
  }

  function clearStartupPreview() {
    try {
      localStorage.removeItem(STARTUP_PREVIEW_META_KEY);
      localStorage.removeItem(STARTUP_PREVIEW_DATA_KEY);
      localStorage.removeItem(STARTUP_PREVIEW_KEY);
      localStorage.removeItem(STARTUP_APPEARANCE_KEY);
    } catch (_) {}
  }

  function getStartupPreview(id) {
    if (!id) return '';
    const meta = readCache(STARTUP_PREVIEW_META_KEY);
    if (meta?.id === id) {
      try {
        const raw = normalizeDataUrl(localStorage.getItem(STARTUP_PREVIEW_DATA_KEY) || '');
        if (isSafeImageDataUrl(raw)) return raw;
      } catch (_) {}
    }
    const legacy = readCache(STARTUP_PREVIEW_KEY);
    const legacyData = normalizeDataUrl(legacy?.data || '');
    return legacy?.id === id && isSafeImageDataUrl(legacyData)
      ? legacyData
      : '';
  }

  function hasCurrentStartupPreview(id) {
    if (!id) return false;
    const meta = readCache(STARTUP_PREVIEW_META_KEY);
    if (meta?.id !== id || meta?.v !== STARTUP_PREVIEW_VERSION) return false;
    try {
      return isSafeImageDataUrl(localStorage.getItem(STARTUP_PREVIEW_DATA_KEY) || '');
    } catch (_) {
      return false;
    }
  }

  function makeScaledImageDataUrl(image, maxEdge, quality = 0.8) {
    const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/webp', quality);
  }

  function makeThumbnail(image) {
    return makeScaledImageDataUrl(image, PREVIEW_SIZE, 0.8);
  }

  function tryWriteStartupPreview(meta, dataUrl) {
    if (!isSafeImageDataUrl(dataUrl)) return false;
    try {
      localStorage.setItem(STARTUP_PREVIEW_DATA_KEY, dataUrl);
      localStorage.setItem(STARTUP_PREVIEW_META_KEY, JSON.stringify(meta));
      return true;
    } catch (_) {
      return false;
    }
  }

  function makePreviewDataUrl(image, rawData = '') {
    try {
      const safeRaw = normalizeDataUrl(rawData);
      const rawMaxEdge = image ? Math.max(image.naturalWidth || 0, image.naturalHeight || 0) : 0;
      if (safeRaw.length > 0 && safeRaw.length <= STARTUP_PREVIEW_MAX_CHARS
        && (!image || rawMaxEdge <= STARTUP_PREVIEW_MAX_RAW_EDGE)
        && isSafeImageDataUrl(safeRaw)) {
        return safeRaw;
      }
      if (image && image.naturalWidth > 0 && image.naturalHeight > 0) {
        for (let i = 0; i < STARTUP_PREVIEW_TIERS.length; i += 1) {
          const { maxEdge, quality } = STARTUP_PREVIEW_TIERS[i];
          const encoded = normalizeDataUrl(makeScaledImageDataUrl(image, maxEdge, quality));
          const isLast = i === STARTUP_PREVIEW_TIERS.length - 1;
          if (isSafeImageDataUrl(encoded) && (encoded.length <= STARTUP_PREVIEW_MAX_CHARS || isLast)) {
            return encoded;
          }
        }
      }
    } catch (_) {}
    return '';
  }

  function saveStartupPreview(id, image, rawData = '') {
    let bestPreview = '';
    try {
      const cached = readCache(STARTUP_LIBRARY_KEY);
      const matchesActive = cached?.activeStartupId === id || cached?.activeWallpaperId === id;
      if (cached?.bgMode !== 'wallpaper' || !matchesActive) return '';

      // Remove legacy combined JSON entry before writing tiered v3 entries so quota checks reflect real headroom.
      localStorage.removeItem(STARTUP_PREVIEW_KEY);

      const safeRaw = normalizeDataUrl(rawData);
      const rawMaxEdge = image ? Math.max(image.naturalWidth || 0, image.naturalHeight || 0) : 0;
      if (safeRaw.length > 0 && safeRaw.length <= STARTUP_PREVIEW_MAX_CHARS
        && (!image || rawMaxEdge <= STARTUP_PREVIEW_MAX_RAW_EDGE)) {
        if (isSafeImageDataUrl(safeRaw)) bestPreview = safeRaw;
        if (tryWriteStartupPreview({ id, v: STARTUP_PREVIEW_VERSION, isFull: true, maxEdge: 0 }, safeRaw)) {
          return safeRaw;
        }
      }

      if (image) {
        for (let i = 0; i < STARTUP_PREVIEW_TIERS.length; i += 1) {
          const { maxEdge, quality } = STARTUP_PREVIEW_TIERS[i];
          const encoded = normalizeDataUrl(makeScaledImageDataUrl(image, maxEdge, quality));
          const isLast = i === STARTUP_PREVIEW_TIERS.length - 1;
          if (encoded.length <= STARTUP_PREVIEW_MAX_CHARS || isLast) {
            if (!bestPreview && isSafeImageDataUrl(encoded)) bestPreview = encoded;
            if (tryWriteStartupPreview({ id, v: STARTUP_PREVIEW_VERSION, isFull: false, maxEdge }, encoded)) {
              return encoded;
            }
          }
        }
      }

      clearStartupPreview();
      return bestPreview;
    } catch (_) {
      // The full image stays in IndexedDB if a preview cannot be stored.
      clearStartupPreview();
      return bestPreview;
    }
  }

  function openDB() {
    if (!dbPromise) {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      dbPromise = new Promise((resolve, reject) => {
        let blocked = false;
        request.onblocked = () => {
          // Keep this open request so reads fail promptly while the other tab releases it.
          blocked = true;
          reject(new Error('Wallpaper database upgrade is blocked by another open tab'));
        };
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(WALLPAPERS)) db.createObjectStore(WALLPAPERS, { keyPath: 'id' });
          if (!db.objectStoreNames.contains(LIBRARY)) db.createObjectStore(LIBRARY);
          if (!db.objectStoreNames.contains(THUMBNAILS)) db.createObjectStore(THUMBNAILS);
          if (!db.objectStoreNames.contains(ONLINE_WALLPAPERS)) {
            db.createObjectStore(ONLINE_WALLPAPERS, { keyPath: 'id' });
          }
        };
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => {
            db.close();
            dbPromise = undefined;
          };
          db.onclose = () => { dbPromise = undefined; };
          if (blocked) {
            dbPromise = Promise.resolve(db);
            notifyLibrary();
          } else {
            resolve(db);
          }
        };
        request.onerror = () => {
          dbPromise = undefined;
          reject(request.error);
        };
      });
    }
    return dbPromise;
  }

  function resultOf(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function transact(names, mode, run) {
    const db = await openDB();
    const tx = db.transaction(names, mode);
    const finished = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error('Wallpaper transaction aborted'));
    });
    finished.catch(() => {});
    try {
      const value = await run(tx);
      await finished;
      return value;
    } catch (error) {
      try { tx.abort(); } catch (_) {}
      await finished.catch(() => {});
      throw error;
    }
  }

  function isBingId(id) {
    return typeof id === 'string' && id.startsWith('bing:');
  }

  function parseDateKeyMs(dateKey) {
    const match = /^(\d{4})(\d{2})(\d{2})$/.exec(String(dateKey || ''));
    if (!match) return NaN;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
  }

  function metadata(record) {
    return {
      id: record.id,
      name: record.name || 'Wallpaper',
      sourcePath: record.sourcePath || '',
      brightness: record.brightness,
      complexity: record.complexity,
      createdAt: record.createdAt || Date.now(),
      hash: record.hash,
    };
  }

  function onlineMetadata(record) {
    return {
      id: record.id,
      provider: record.provider || 'bing',
      dateKey: String(record.dateKey || ''),
      title: record.title || '',
      copyright: record.copyright || '',
      copyrightLink: record.copyrightLink || '',
      imageUrl: record.imageUrl || '',
      uhdImageUrl: record.uhdImageUrl || '',
      brightness: record.brightness,
      complexity: record.complexity,
      fetchedAt: Number(record.fetchedAt) || Date.now(),
      hasData: Boolean(record.hasData || isSafeImageAsset(record.data)),
    };
  }

  function getReadyOnlineWallpapers(state) {
    if (!state?.bingEnabled || !Array.isArray(state.onlineWallpapers)) return [];
    return state.onlineWallpapers.filter((item) => item?.hasData);
  }

  function canUseRotationInLibrary(state) {
    if (!Object.hasOwn(ROTATION_INTERVALS, state.wallpaperRotation)) return false;
    if (state.wallpapers.length >= 2) return true;
    return Boolean(state.bingEnabled && state.onlineWallpapers.length >= 2);
  }

  function bumpSelectionVersion(state) {
    state.bingSelectionVersion = (Number.isInteger(state.bingSelectionVersion) && state.bingSelectionVersion >= 0
      ? state.bingSelectionVersion
      : 0) + 1;
  }

  function normalizeLibrary(state) {
    state.wallpaperSource = state.wallpaperSource === 'bing' ? 'bing' : 'local';
    state.bingEnabled = state.bingEnabled === true;
    state.bingAutoDaily = state.bingAutoDaily !== false;
    state.activeBingDateKey = typeof state.activeBingDateKey === 'string' ? state.activeBingDateKey : '';
    state.bingLastSyncDate = typeof state.bingLastSyncDate === 'string' ? state.bingLastSyncDate : '';
    state.showWallpaperAttribution = state.showWallpaperAttribution === true;
    state.bingSelectionVersion = Number.isInteger(state.bingSelectionVersion) && state.bingSelectionVersion >= 0
      ? state.bingSelectionVersion
      : 0;
    state.onlineWallpapers = Array.isArray(state.onlineWallpapers)
      ? state.onlineWallpapers.map(onlineMetadata).sort((a, b) => b.dateKey.localeCompare(a.dateKey))
      : [];
    if (!canUseRotationInLibrary(state)) {
      state.wallpaperRotation = 'off';
    }
    if (!state.wallpapers.some(({ id }) => id === state.activeWallpaperId)) {
      state.activeWallpaperId = state.wallpapers[0]?.id || '';
    }
    if (!state.bingEnabled && state.wallpaperSource === 'bing') {
      state.wallpaperSource = 'local';
    }
    if (state.onlineWallpapers.length > 0
      && !state.onlineWallpapers.some((item) => item.dateKey === state.activeBingDateKey)) {
      const preferred = state.onlineWallpapers.find((item) => item.hasData) || state.onlineWallpapers[0];
      state.activeBingDateKey = preferred.dateKey;
    }
  }

  function resolveStartupActive(state) {
    if (state.bgMode !== 'wallpaper') return null;
    if (state.wallpaperSource === 'bing' && state.bingEnabled) {
      const items = Array.isArray(state.onlineWallpapers) ? state.onlineWallpapers : [];
      const active = items.find((item) => item.dateKey === state.activeBingDateKey);
      if (active?.hasData) return active;
      return items.find((item) => item.hasData) || null;
    }
    return state.wallpapers.find(({ id }) => id === state.activeWallpaperId) || null;
  }

  function getLibrary() {
    return transact([LIBRARY], 'readonly', (tx) => resultOf(tx.objectStore(LIBRARY).get(LIBRARY_KEY)));
  }

  // A readwrite transaction orders the synchronous projection with library writes from other tabs.
  function refreshStartupLibrary() {
    return transact([LIBRARY], 'readwrite', async (tx) => {
      const state = await resultOf(tx.objectStore(LIBRARY).get(LIBRARY_KEY));
      if (!state) return;
      const active = resolveStartupActive(state);
      const projection = JSON.stringify({
        revision: state.revision,
        bgMode: state.bgMode,
        wallpaperSource: state.wallpaperSource,
        bingEnabled: state.bingEnabled,
        activeWallpaperId: state.activeWallpaperId,
        activeBingDateKey: state.activeBingDateKey,
        activeStartupId: active?.id || '',
        wallpapers: active ? [active] : [],
      });
      try {
        const previewId = readCache(STARTUP_PREVIEW_META_KEY)?.id || readCache(STARTUP_PREVIEW_KEY)?.id;
        const stillExists = state.wallpapers.some(({ id }) => id === previewId)
          || state.onlineWallpapers?.some(({ id }) => id === previewId);
        if (previewId && !stillExists) {
          clearStartupPreview();
        }
        if (localStorage.getItem(STARTUP_LIBRARY_KEY) !== projection) {
          localStorage.setItem(STARTUP_LIBRARY_KEY, projection);
        }
        window.__willowPreferences.clearMigratedWallpaperData();
      } catch (_) {
        // Preferences and preview storage cannot invalidate the committed library.
      }
    });
  }

  async function initialize(oldName) {
    const legacy = window.__willowPreferences.readLegacy();
    const state = await transact([LIBRARY, WALLPAPERS, ONLINE_WALLPAPERS], 'readwrite', async (tx) => {
      const library = tx.objectStore(LIBRARY);
      const current = await resultOf(library.get(LIBRARY_KEY));
      if (current) {
        const needsSchemaUpgrade = !Object.hasOwn(current, 'wallpaperSource')
          || !Array.isArray(current.onlineWallpapers);
        let onlinePruned = false;
        const onlineStore = tx.objectStore(ONLINE_WALLPAPERS);
        const now = Date.now();
        const existingOnline = await resultOf(onlineStore.getAll()) || [];
        const activeOnlineId = current.activeBingDateKey ? `bing:${current.activeBingDateKey}` : '';
        const metaIds = new Set((Array.isArray(current.onlineWallpapers) ? current.onlineWallpapers : []).map((w) => w?.id));
        const survivingOnline = [];
        for (const rec of existingOnline) {
          if (!rec?.id) continue;
          const ageByFetch = now - (Number(rec.fetchedAt) || now);
          const dateMs = parseDateKeyMs(rec.dateKey);
          const ageByDate = Number.isFinite(dateMs) ? (now - dateMs) : 0;
          const stale = (ageByFetch > ONLINE_CACHE_MAX_AGE_MS || ageByDate > ONLINE_CACHE_MAX_AGE_MS)
            && rec.id !== activeOnlineId;
          const orphan = !metaIds.has(rec.id) && ageByFetch > ONLINE_CACHE_MAX_AGE_MS && rec.id !== activeOnlineId;
          if (stale || orphan) {
            await resultOf(onlineStore.delete(rec.id));
            thumbnailCache.delete(rec.id);
            onlinePruned = true;
          } else {
            survivingOnline.push(onlineMetadata(rec));
          }
        }
        if (onlinePruned && survivingOnline.length !== (current.onlineWallpapers?.length || 0)) {
          current.onlineWallpapers = survivingOnline;
        }
        normalizeLibrary(current);
        if (needsSchemaUpgrade || onlinePruned) {
          await resultOf(library.put(current, LIBRARY_KEY));
        }
        return current;
      }

      const images = tx.objectStore(WALLPAPERS);
      const wallpapers = [];
      const seen = new Set();
      const isChromeStore = Boolean(window.__willowPreferences?.isChromeStore);
      const bingEntry = window.__willowPreferences?.readEntry?.('bingEnabled');
      const savedBingPref = (bingEntry?.failed || bingEntry?.version === null) ? false : bingEntry?.value;
      const hasLegacyLocal = Boolean(legacy.wallpaper) || (Array.isArray(legacy.wallpapers) && legacy.wallpapers.length > 0);
      const defaultBingOn = !isChromeStore
        && savedBingPref !== false
        && !hasLegacyLocal
        && legacy.bgMode !== 'color';
      const next = {
        revision: 1,
        wallpapers,
        bgMode: defaultBingOn ? 'wallpaper' : (legacy.bgMode === 'wallpaper' ? 'wallpaper' : 'color'),
        activeWallpaperId: legacy.activeWallpaperId || '',
        wallpaperRotation: legacy.wallpaperRotation || 'off',
        wallpaperRotationMode: legacy.wallpaperRotationMode === 'random' ? 'random' : 'sequence',
        lastWallpaperRotationAt: Number(legacy.lastWallpaperRotationAt) || 0,
        wallpaperSource: defaultBingOn ? 'bing' : 'local',
        bingEnabled: defaultBingOn,
        bingAutoDaily: true,
        activeBingDateKey: '',
        bingLastSyncDate: '',
        showWallpaperAttribution: false,
        onlineWallpapers: [],
      };
      const entries = Array.isArray(legacy.wallpapers) ? legacy.wallpapers : [];
      for (const entry of entries) {
        if (!entry || (seen.has(entry.id) && !entry.data)) continue;
        let id = entry.id || crypto.randomUUID();
        if (typeof entry.data === 'string' && entry.data) {
          let existing = await resultOf(images.get(id));
          if (existing && existing.data !== entry.data) {
            if (id === next.activeWallpaperId) next.activeWallpaperId = '';
            id = crypto.randomUUID();
            existing = undefined;
          }
          if (!existing) await resultOf(images.put({ ...metadata({ ...entry, id }), data: entry.data }));
          if (entry.id === legacy.activeWallpaperId) next.activeWallpaperId = id;
        } else if (!entry.id || !(await resultOf(images.getKey(id)))) {
          continue;
        }
        if (seen.has(id)) continue;
        seen.add(id);
        wallpapers.push(metadata({ ...entry, id }));
      }
      if (typeof legacy.wallpaper === 'string' && legacy.wallpaper) {
        const id = crypto.randomUUID();
        const old = metadata({
          id,
          name: oldName,
          brightness: legacy.wallpaperBrightness,
          complexity: legacy.wallpaperComplexity,
        });
        await resultOf(images.put({ ...old, data: legacy.wallpaper }));
        wallpapers.push(old);
        next.activeWallpaperId = id;
        next.bgMode = 'wallpaper';
      }
      normalizeLibrary(next);
      await resultOf(library.put(next, LIBRARY_KEY));
      return next;
    });
    await refreshStartupLibrary().catch(() => {});
    return state;
  }

  async function changeLibrary(stores, change) {
    const result = await transact([LIBRARY, ...stores], 'readwrite', async (tx) => {
      const library = tx.objectStore(LIBRARY);
      const state = await resultOf(library.get(LIBRARY_KEY));
      if (!state) throw new Error('Wallpaper library has not been initialized');
      const outcome = await change(state, tx);
      if (outcome.changed) {
        normalizeLibrary(state);
        state.revision += 1;
        await resultOf(library.put(state, LIBRARY_KEY));
      }
      return { ...outcome, state };
    });
    if (result.changed) {
      await refreshStartupLibrary().catch(() => {});
      libraryUpdates?.postMessage(result.state.revision);
    }
    return result;
  }

  function readRecord(id) {
    if (!id) return Promise.resolve(null);
    const storeName = isBingId(id) ? ONLINE_WALLPAPERS : WALLPAPERS;
    return transact([storeName], 'readonly', (tx) => resultOf(tx.objectStore(storeName).get(id)));
  }

  function preload(id) {
    if (!id || typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (preloadedRecord && preloadedRecord.id === id) return preloadedRecord.promise;
    const promise = readRecord(id).catch(() => null);
    preloadedRecord = { id, promise };
    return promise;
  }

  function get(id) {
    if (!id) return Promise.resolve(null);
    if (preloadedRecord && preloadedRecord.id === id) {
      const { promise } = preloadedRecord;
      preloadedRecord = null;
      return promise.then((record) => record || readRecord(id));
    }
    return readRecord(id);
  }

  function getOnlineWallpaper(id) {
    if (!isBingId(id)) return Promise.resolve(null);
    return transact([ONLINE_WALLPAPERS], 'readonly', (tx) => resultOf(tx.objectStore(ONLINE_WALLPAPERS).get(id)));
  }

  async function imageHash(data) {
    if (typeof crypto === 'undefined' || !crypto.subtle?.digest) return null;
    let bytes = null;
    if (isSafeImageBlob(data)) {
      bytes = await data.arrayBuffer();
    } else if (typeof data === 'string' && data.startsWith('data:')) {
      const blob = dataUrlToBlob(data);
      bytes = blob ? await blob.arrayBuffer() : await (await fetch(data)).arrayBuffer();
    } else {
      return null;
    }
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  async function addWallpaper(record, thumbnail, activate) {
    const policy = window.__willowWallpaperPolicy;
    const identity = policy.getFileIdentity(record);
    const storedData = toStorableBlob(record.data) || record.data;
    const storedThumb = thumbnail ? (toStorableBlob(thumbnail) || thumbnail) : null;
    const hash = await imageHash(storedData);
    const hashes = new Map();
    for (;;) {
      const result = await changeLibrary([WALLPAPERS, THUMBNAILS], async (state, tx) => {
        const candidates = state.wallpapers.filter((item) => policy.getFileIdentity(item) === identity);
        const missing = candidates.filter((item) => !item.hash && !hashes.has(item.id));
        if (missing.length) return { changed: false, missing };

        let changed = false;
        for (const item of candidates) {
          if (!item.hash && hashes.get(item.id)) {
            item.hash = hashes.get(item.id);
            changed = true;
          }
        }
        if (hash && candidates.some((item) => item.hash === hash)) return { changed, duplicate: true };

        const saved = { ...metadata({ ...record, hash }), data: storedData };
        await resultOf(tx.objectStore(WALLPAPERS).add(saved));
        if (storedThumb) await resultOf(tx.objectStore(THUMBNAILS).put(storedThumb, saved.id));
        const first = state.wallpapers.length === 0;
        const shouldActivate = Boolean(activate) || (first && state.wallpaperSource !== 'bing');
        state.wallpapers.push(metadata(saved));
        if (shouldActivate) {
          state.wallpaperSource = 'local';
          state.bgMode = 'wallpaper';
          state.activeWallpaperId = saved.id;
          state.lastWallpaperRotationAt = Date.now();
          bumpSelectionVersion(state);
        }
        return { changed: true, added: saved.id };
      });
      if (!result.missing) {
        if (result.added && storedThumb) setCachedThumbnail(result.added, storedThumb);
        return result;
      }
      for (const item of result.missing) {
        const saved = await get(item.id);
        hashes.set(item.id, await imageHash(saved?.data).catch(() => null));
      }
    }
  }

  async function removeWallpapers(ids) {
    const requested = new Set(ids);
    const result = await changeLibrary([WALLPAPERS, THUMBNAILS], async (state, tx) => {
      const removed = state.wallpapers.filter(({ id }) => requested.has(id));
      if (!removed.length) return { changed: false, deletedCount: 0 };
      const activeIndex = state.wallpapers.findIndex(({ id }) => id === state.activeWallpaperId);
      if (requested.has(state.activeWallpaperId)) {
        const next = state.wallpapers.slice(activeIndex + 1).find(({ id }) => !requested.has(id));
        const previous = state.wallpapers.slice(0, activeIndex).reverse().find(({ id }) => !requested.has(id));
        state.activeWallpaperId = (next || previous)?.id || '';
      }
      for (const { id } of removed) {
        await resultOf(tx.objectStore(WALLPAPERS).delete(id));
        await resultOf(tx.objectStore(THUMBNAILS).delete(id));
      }
      state.wallpapers = state.wallpapers.filter(({ id }) => !requested.has(id));
      if (!state.wallpapers.length) state.lastWallpaperRotationAt = Date.now();
      return { changed: true, deletedCount: removed.length };
    });
    if (result.changed) {
      requested.forEach((id) => thumbnailCache.delete(id));
    }
    return result;
  }

  function setMode(mode) {
    return changeLibrary([], (state) => {
      if (state.bgMode === mode) return { changed: false };
      state.bgMode = mode;
      bumpSelectionVersion(state);
      if (mode === 'wallpaper') state.lastWallpaperRotationAt = Date.now();
      return { changed: true };
    });
  }

  function activate(id) {
    return changeLibrary([], (state) => {
      if (!state.wallpapers.some((item) => item.id === id)) return { changed: false };
      state.wallpaperSource = 'local';
      state.activeWallpaperId = id;
      state.bgMode = 'wallpaper';
      state.lastWallpaperRotationAt = Date.now();
      bumpSelectionVersion(state);
      return { changed: true };
    });
  }

  function reorder(id, neighborId, after) {
    return changeLibrary([], (state) => {
      const from = state.wallpapers.findIndex((item) => item.id === id);
      if (from < 0 || neighborId === id || !state.wallpapers.some((item) => item.id === neighborId)) {
        return { changed: false };
      }
      const [item] = state.wallpapers.splice(from, 1);
      const neighbor = state.wallpapers.findIndex((other) => other.id === neighborId);
      const target = neighbor + (after ? 1 : 0);
      state.wallpapers.splice(target, 0, item);
      return { changed: from !== target };
    });
  }

  function setRotation(patch) {
    return changeLibrary([], (state) => {
      Object.assign(state, patch, { lastWallpaperRotationAt: Date.now() });
      return { changed: true };
    });
  }

  function rotateIfDue(now) {
    return changeLibrary([], (state) => {
      const interval = ROTATION_INTERVALS[state.wallpaperRotation];
      if (!interval || state.bgMode !== 'wallpaper') {
        return { changed: false };
      }

      if (state.wallpaperSource === 'bing') {
        const readyPool = getReadyOnlineWallpapers(state);
        if (!state.bingEnabled || readyPool.length < 2 || !state.activeBingDateKey) {
          return { changed: false };
        }
        if (state.lastWallpaperRotationAt) {
          if (now - state.lastWallpaperRotationAt < interval) return { changed: false };
          const candidates = readyPool.filter((item) => item.dateKey !== state.activeBingDateKey);
          if (!candidates.length) return { changed: false };
          const index = readyPool.findIndex((item) => item.dateKey === state.activeBingDateKey);
          const next = state.wallpaperRotationMode === 'random'
            ? candidates[Math.floor(Math.random() * candidates.length)]
            : readyPool[(index >= 0 ? index + 1 : 0) % readyPool.length];
          state.activeBingDateKey = next.dateKey;
          bumpSelectionVersion(state);
        }
        state.lastWallpaperRotationAt = now;
        return { changed: true };
      }

      if (state.wallpapers.length < 2 || !state.activeWallpaperId) {
        return { changed: false };
      }
      if (state.lastWallpaperRotationAt) {
        if (now - state.lastWallpaperRotationAt < interval) return { changed: false };
        const index = state.wallpapers.findIndex(({ id }) => id === state.activeWallpaperId);
        const next = state.wallpaperRotationMode === 'random'
          ? state.wallpapers.filter(({ id }) => id !== state.activeWallpaperId)[Math.floor(Math.random() * (state.wallpapers.length - 1))]
          : state.wallpapers[(index + 1) % state.wallpapers.length];
        state.activeWallpaperId = next.id;
      }
      state.lastWallpaperRotationAt = now;
      return { changed: true };
    });
  }

  function updateAnalysis(id, brightness, complexity) {
    if (isBingId(id)) {
      return changeLibrary([ONLINE_WALLPAPERS], async (state, tx) => {
        const item = state.onlineWallpapers?.find((wallpaper) => wallpaper.id === id);
        if (!item || (item.brightness === brightness && item.complexity === complexity)) {
          return { changed: false };
        }
        Object.assign(item, { brightness, complexity });
        const store = tx.objectStore(ONLINE_WALLPAPERS);
        const existing = await resultOf(store.get(id));
        if (existing) {
          existing.brightness = brightness;
          existing.complexity = complexity;
          await resultOf(store.put(existing));
        }
        return { changed: true };
      });
    }
    return changeLibrary([], (state) => {
      const item = state.wallpapers.find((wallpaper) => wallpaper.id === id);
      if (!item || (item.brightness === brightness && item.complexity === complexity)) return { changed: false };
      Object.assign(item, { brightness, complexity });
      return { changed: true };
    });
  }

  async function upsertOnlineWallpapers(items, {
    syncDate,
    activateDateKey,
    activateSource,
    activateTodayIfViewingBing = false,
    todayDateKey = '',
    manual = false,
    expectedSelectionVersion,
    expectedActiveBingDateKey,
  } = {}) {
    const incomingList = Array.isArray(items) ? items : [];
    const now = Date.now();
    return changeLibrary([ONLINE_WALLPAPERS], async (state, tx) => {
      const store = tx.objectStore(ONLINE_WALLPAPERS);
      const existingRecords = await resultOf(store.getAll()) || [];
      const prevSorted = existingRecords
        .filter((rec) => rec?.dateKey)
        .sort((a, b) => b.dateKey.localeCompare(a.dateKey));
      const prevLatestDateKey = prevSorted[0]?.dateKey || '';
      const prevActiveRec = state.activeBingDateKey
        ? existingRecords.find((rec) => rec?.dateKey === state.activeBingDateKey)
        : null;
      const byId = new Map();
      for (const rec of existingRecords) {
        if (rec?.id) byId.set(rec.id, rec);
      }

      for (const entry of incomingList) {
        if (!entry?.id || !entry?.dateKey) continue;
        const prev = byId.get(entry.id);
        const merged = {
          ...(prev || {}),
          id: entry.id,
          provider: entry.provider || 'bing',
          dateKey: String(entry.dateKey),
          title: entry.title || prev?.title || '',
          copyright: entry.copyright || prev?.copyright || '',
          copyrightLink: entry.copyrightLink || prev?.copyrightLink || '',
          imageUrl: entry.imageUrl || prev?.imageUrl || '',
          uhdImageUrl: entry.uhdImageUrl || prev?.uhdImageUrl || '',
          fetchedAt: prev?.fetchedAt || now,
        };
        byId.set(merged.id, merged);
      }

      const sortedAll = Array.from(byId.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey));
      const currentSelectionVersion = Number.isInteger(state.bingSelectionVersion) ? state.bingSelectionVersion : 0;
      const selectionChanged = (expectedSelectionVersion !== undefined && currentSelectionVersion !== expectedSelectionVersion)
        || (expectedActiveBingDateKey !== undefined && state.activeBingDateKey !== expectedActiveBingDateKey);
      const allowAutoAdvance = Boolean(manual) || state.bingAutoDaily !== false;

      let nextActiveDateKey = state.activeBingDateKey;
      const effectiveTodayKey = (todayDateKey && sortedAll.some((item) => item.dateKey === todayDateKey))
        ? todayDateKey
        : (sortedAll[0]?.dateKey || '');
      if (activateDateKey && sortedAll.some((item) => item.dateKey === activateDateKey)) {
        nextActiveDateKey = activateDateKey;
      } else if (
        activateTodayIfViewingBing
        && allowAutoAdvance
        && !selectionChanged
        && effectiveTodayKey
        && state.bgMode === 'wallpaper'
        && state.wallpaperSource === 'bing'
        && state.bingEnabled !== false
      ) {
        const shouldAdvanceToToday = !state.activeBingDateKey
          || !prevActiveRec
          || (prevLatestDateKey && state.activeBingDateKey === prevLatestDateKey);
        if (shouldAdvanceToToday) {
          nextActiveDateKey = effectiveTodayKey;
        }
      }
      if (!nextActiveDateKey || !sortedAll.some((item) => item.dateKey === nextActiveDateKey)) {
        const preferred = sortedAll.find((item) => isSafeImageAsset(item.data)) || sortedAll[0];
        nextActiveDateKey = preferred?.dateKey || '';
      }

      const surviving = [];
      for (const rec of sortedAll) {
        const ageByFetch = now - (Number(rec.fetchedAt) || now);
        const dateMs = parseDateKeyMs(rec.dateKey);
        const ageByDate = Number.isFinite(dateMs) ? (now - dateMs) : 0;
        const stale = (ageByFetch > ONLINE_CACHE_MAX_AGE_MS || ageByDate > ONLINE_CACHE_MAX_AGE_MS)
          && rec.dateKey !== nextActiveDateKey;
        if (stale) {
          await resultOf(store.delete(rec.id));
          thumbnailCache.delete(rec.id);
        } else {
          await resultOf(store.put(rec));
          surviving.push(onlineMetadata(rec));
        }
      }

      const prevActiveDateKey = state.activeBingDateKey;
      const prevSource = state.wallpaperSource;
      state.onlineWallpapers = surviving.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
      state.activeBingDateKey = nextActiveDateKey;
      if (typeof syncDate === 'string' && syncDate) {
        state.bingLastSyncDate = syncDate;
      }
      if (activateSource) {
        state.bingEnabled = true;
        state.wallpaperSource = 'bing';
        state.bgMode = 'wallpaper';
      }
      if (state.activeBingDateKey !== prevActiveDateKey || (activateSource && prevSource !== 'bing')) {
        state.lastWallpaperRotationAt = now;
      }
      return {
        changed: true,
        activeId: state.activeBingDateKey ? `bing:${state.activeBingDateKey}` : '',
      };
    });
  }

  async function setOnlineWallpaperAsset(id, { data, thumbnail, brightness, complexity }) {
    if (!isBingId(id) || !isSafeImageAsset(data)) return { changed: false };
    const storedData = toStorableBlob(data);
    if (!storedData) return { changed: false };
    const storedThumb = isSafeImageAsset(thumbnail) ? toStorableBlob(thumbnail) : null;
    const result = await changeLibrary([ONLINE_WALLPAPERS], async (state, tx) => {
      const store = tx.objectStore(ONLINE_WALLPAPERS);
      const existing = await resultOf(store.get(id));
      const meta = state.onlineWallpapers?.find((item) => item.id === id);
      if (!existing && !meta) return { changed: false };
      const updated = {
        ...(meta || {}),
        ...(existing || {}),
        id,
        data: storedData,
        thumbnail: storedThumb || (isSafeImageAsset(existing?.thumbnail) ? existing.thumbnail : ''),
        brightness,
        complexity,
        hasData: true,
        fetchedAt: existing?.fetchedAt || meta?.fetchedAt || Date.now(),
      };
      await resultOf(store.put(updated));
      if (!Array.isArray(state.onlineWallpapers)) state.onlineWallpapers = [];
      const index = state.onlineWallpapers.findIndex((item) => item.id === id);
      const summary = onlineMetadata(updated);
      if (index >= 0) state.onlineWallpapers[index] = summary;
      else state.onlineWallpapers.push(summary);
      return { changed: true };
    });
    if (result.changed && storedThumb) {
      setCachedThumbnail(id, storedThumb);
    }
    return result;
  }

  function setBingConfig(patch = {}) {
    const allowed = [
      'bingEnabled',
      'bingAutoDaily',
      'wallpaperSource',
      'activeBingDateKey',
      'bingLastSyncDate',
      'showWallpaperAttribution',
      'bgMode',
    ];
    return changeLibrary([], (state) => {
      let changed = false;
      const prevActiveDateKey = state.activeBingDateKey;
      const prevSource = state.wallpaperSource;
      const prevMode = state.bgMode;
      const prevEnabled = state.bingEnabled;
      for (const key of allowed) {
        if (!Object.hasOwn(patch, key)) continue;
        if (state[key] !== patch[key]) {
          state[key] = patch[key];
          changed = true;
        }
      }
      if (!changed) return { changed: false };
      if (
        state.activeBingDateKey !== prevActiveDateKey
        || state.wallpaperSource !== prevSource
        || state.bgMode !== prevMode
        || state.bingEnabled !== prevEnabled
      ) {
        bumpSelectionVersion(state);
      }
      if (
        state.activeBingDateKey !== prevActiveDateKey
        || (state.wallpaperSource === 'bing' && prevSource !== 'bing')
        || (state.wallpaperSource === 'bing' && state.bgMode === 'wallpaper' && prevMode !== 'wallpaper')
      ) {
        state.lastWallpaperRotationAt = Date.now();
      }
      return { changed: true };
    });
  }

  async function saveOnlineToLocal(onlineId) {
    const record = await getOnlineWallpaper(onlineId);
    if (!record || !isSafeImageAsset(record.data)) {
      return { added: '', duplicate: false, unavailable: true };
    }
    let thumb = isSafeImageAsset(record.thumbnail) ? record.thumbnail : '';
    if (!thumb) {
      const image = await decodeImageAsset(record.data);
      thumb = toStorableBlob(makeThumbnail(image)) || makeThumbnail(image);
    }
    return addWallpaper({
      id: crypto.randomUUID(),
      data: record.data,
      name: record.title || `Bing ${record.dateKey}`,
      sourcePath: record.id,
      brightness: record.brightness,
      complexity: record.complexity,
      createdAt: Date.now(),
    }, thumb, false);
  }

  async function loadThumbnail(id) {
    if (isBingId(id)) {
      const record = await getOnlineWallpaper(id);
      if (!record) return null;
      if (isSafeImageAsset(record.thumbnail)) return record.thumbnail;
      if (!isSafeImageAsset(record.data)) return null;
      const image = await decodeImageAsset(record.data);
      const rawThumb = makeThumbnail(image);
      const data = toStorableBlob(rawThumb) || rawThumb;
      return transact([ONLINE_WALLPAPERS], 'readwrite', async (tx) => {
        const latest = await resultOf(tx.objectStore(ONLINE_WALLPAPERS).get(id));
        if (!latest) return null;
        latest.thumbnail = data;
        await resultOf(tx.objectStore(ONLINE_WALLPAPERS).put(latest));
        return data;
      });
    }
    const thumbnail = await transact([THUMBNAILS], 'readonly', (tx) => resultOf(tx.objectStore(THUMBNAILS).get(id)));
    if (isSafeImageAsset(thumbnail)) return thumbnail;
    const record = await get(id);
    if (!isSafeImageAsset(record?.data)) return null;
    const image = await decodeImageAsset(record.data);
    const rawThumb = makeThumbnail(image);
    const data = toStorableBlob(rawThumb) || rawThumb;
    return transact([WALLPAPERS, THUMBNAILS], 'readwrite', async (tx) => {
      if (!(await resultOf(tx.objectStore(WALLPAPERS).getKey(id)))) return null;
      await resultOf(tx.objectStore(THUMBNAILS).put(data, id));
      return data;
    });
  }

  function getThumbnail(id) {
    const cached = getCachedThumbnail(id);
    if (cached) return Promise.resolve(cached);
    if (!pendingThumbnails.has(id)) {
      pendingThumbnails.set(
        id,
        loadThumbnail(id)
          .then((data) => {
            if (data) setCachedThumbnail(id, data);
            return data;
          })
          .finally(() => pendingThumbnails.delete(id)),
      );
    }
    return pendingThumbnails.get(id);
  }

  window.__wallpaperAssets = {
    initialize,
    getLibrary,
    subscribe(listener) {
      libraryListeners.add(listener);
    },
    isSafeImageDataUrl,
    isSafeImageBlob,
    isSafeImageAsset,
    isSafeImageUrl,
    dataUrlToBlob,
    getCachedThumbnail,
    readStartupLibrary,
    getStartupPreview,
    hasCurrentStartupPreview,
    makePreviewDataUrl,
    saveStartupPreview,
    getStartupAppearanceKey,
    getStartupAppearance,
    saveStartupAppearance,
    clearStartupAppearance,
    makeThumbnail,
    preload,
    get,
    getOnlineWallpaper,
    getThumbnail,
    addWallpaper,
    removeWallpapers,
    setMode,
    activate,
    reorder,
    setRotation,
    rotateIfDue,
    updateAnalysis,
    upsertOnlineWallpapers,
    setOnlineWallpaperAsset,
    setBingConfig,
    saveOnlineToLocal,
    ROTATION_INTERVALS,
  };
})();
