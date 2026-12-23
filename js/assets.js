(() => {
  const DB_NAME = 'willowtab-assets';
  const DB_VERSION = 3;
  const SCHEMA_VERSION = 2;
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
  const VALID_TIMED_INTERVALS = ['30m', '1h', '2h', '24h'];
  const DEFAULT_TIMED_INTERVAL = '1h';
  const ROTATION_INTERVALS = {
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

  function getLocalDateKey(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}${month}${day}`;
  }

  function shuffleArray(items) {
    const copy = Array.from(items);
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function buildInitialRandomQueue(poolIds, currentId) {
    return shuffleArray(poolIds.filter((id) => id && id !== currentId));
  }

  function sanitizeQueue(queue, validSet, excludeId = '') {
    if (!Array.isArray(queue)) return [];
    const seen = new Set();
    const out = [];
    for (const id of queue) {
      if (typeof id !== 'string' || !id || id === excludeId || !validSet.has(id) || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  function pickNextRandom(poolIds, currentId, existingQueue) {
    const validSet = new Set(poolIds);
    const queue = sanitizeQueue(existingQueue, validSet, currentId);
    if (queue.length > 0) {
      const nextId = queue.shift();
      return { nextId, nextQueue: queue };
    }
    const round = shuffleArray(poolIds);
    if (round.length >= 2 && round[0] === currentId) {
      const swapIndex = 1 + Math.floor(Math.random() * (round.length - 1));
      [round[0], round[swapIndex]] = [round[swapIndex], round[0]];
    }
    const nextId = round.shift() || '';
    return { nextId, nextQueue: round };
  }

  function getReadyOnlineWallpapers(state) {
    if (!state?.bingEnabled || !Array.isArray(state.onlineWallpapers)) return [];
    return state.onlineWallpapers.filter((item) => item?.hasData);
  }

  function getProtectedBingDateKey(state, records = []) {
    if (!state?.bingEnabled) return '';
    const sorted = Array.isArray(records)
      ? [...records].filter((r) => r?.dateKey).sort((a, b) => String(b.dateKey).localeCompare(String(a.dateKey)))
      : [];
    const active = state.activeBingDateKey
      ? sorted.find((r) => String(r.dateKey) === state.activeBingDateKey)
      : null;
    if (active && (isSafeImageAsset(active.data) || active.hasData)) {
      return String(active.dateKey);
    }
    const fallback = sorted.find((r) => isSafeImageAsset(r.data) || r.hasData);
    if (fallback) return String(fallback.dateKey);
    return state.activeBingDateKey || '';
  }

  async function pruneExpiredOnlineWallpapers(state, onlineStore, now = Date.now()) {
    const existingRecords = await resultOf(onlineStore.getAll()) || [];
    const sortedRecords = existingRecords
      .filter((rec) => rec?.id)
      .sort((a, b) => String(b.dateKey || '').localeCompare(String(a.dateKey || '')));
    const protectedDateKey = getProtectedBingDateKey(state, sortedRecords);
    const metaIds = new Set((Array.isArray(state.onlineWallpapers) ? state.onlineWallpapers : []).map((w) => w?.id));
    const surviving = [];
    let pruned = false;

    for (const rec of sortedRecords) {
      const ageByFetch = now - (Number(rec.fetchedAt) || now);
      const dateMs = parseDateKeyMs(rec.dateKey);
      const ageByDate = Number.isFinite(dateMs) ? (now - dateMs) : 0;
      const isProtected = Boolean(protectedDateKey && String(rec.dateKey || '') === protectedDateKey);
      const stale = (ageByFetch > ONLINE_CACHE_MAX_AGE_MS || ageByDate > ONLINE_CACHE_MAX_AGE_MS) && !isProtected;
      const orphan = !metaIds.has(rec.id) && ageByFetch > ONLINE_CACHE_MAX_AGE_MS && !isProtected;
      if (stale || orphan) {
        await resultOf(onlineStore.delete(rec.id));
        thumbnailCache.delete(rec.id);
        pruned = true;
      } else {
        surviving.push(onlineMetadata(rec));
      }
    }

    if (pruned || (sortedRecords.length > 0 && surviving.length !== (state.onlineWallpapers?.length || 0))) {
      state.onlineWallpapers = surviving.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
    }
    return pruned;
  }

  function bumpSelectionVersion(state) {
    state.bingSelectionVersion = (Number.isInteger(state.bingSelectionVersion) && state.bingSelectionVersion >= 0
      ? state.bingSelectionVersion
      : 0) + 1;
  }

  function normalizeTimestamp(value) {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : 0;
  }

  function migrateLegacyLibraryState(rawState, {
    now = Date.now(),
    todayKey = getLocalDateKey(new Date(now)),
    isChromeStore = false,
    bingPrefEntry = null,
    legacyFailed = false,
  } = {}) {
    const rawRotation = rawState.wallpaperRotation;
    const hasValidInterval = VALID_TIMED_INTERVALS.includes(rawRotation);
    const copiedInterval = hasValidInterval ? rawRotation : DEFAULT_TIMED_INTERVAL;
    const copiedOrder = rawState.wallpaperRotationMode === 'random' ? 'random' : 'sequence';
    const corruptAuth = Boolean(bingPrefEntry?.failed || bingPrefEntry?.version === null);
    const corruptLegacy = Boolean(legacyFailed);

    let oldAutoDaily = false;
    if (typeof rawState.bingAutoDaily === 'boolean') {
      oldAutoDaily = rawState.bingAutoDaily;
    } else if (rawState.bingAutoDaily === undefined && rawState.bingEnabled === true && !corruptAuth && !corruptLegacy) {
      oldAutoDaily = true;
    }

    let bingSwitchMode;
    let bingAutoReplenish;
    let localSwitchMode;
    if (!hasValidInterval) {
      bingSwitchMode = oldAutoDaily ? 'daily' : 'fixed';
      bingAutoReplenish = false;
      localSwitchMode = 'fixed';
    } else {
      bingSwitchMode = 'timed';
      bingAutoReplenish = oldAutoDaily;
      localSwitchMode = 'timed';
    }

    let bingEnabled = rawState.bingEnabled === true;
    if (corruptAuth) {
      bingEnabled = false;
    } else if (bingPrefEntry?.value === false) {
      bingEnabled = false;
    } else if (isChromeStore && bingPrefEntry?.value !== true) {
      bingEnabled = false;
    }

    const bgMode = rawState.bgMode === 'wallpaper' ? 'wallpaper' : 'color';
    let wallpaperSource = rawState.wallpaperSource === 'bing' ? 'bing' : 'local';
    if (!bingEnabled && wallpaperSource === 'bing') {
      wallpaperSource = 'local';
    }

    const localList = Array.isArray(rawState.wallpapers) ? rawState.wallpapers : [];
    const onlineList = Array.isArray(rawState.onlineWallpapers)
      ? rawState.onlineWallpapers.map(onlineMetadata).sort((a, b) => b.dateKey.localeCompare(a.dateKey))
      : [];
    const readyOnlineKeys = onlineList.filter((item) => item.hasData).map((item) => item.dateKey);
    const localIds = localList.map((item) => item?.id).filter(Boolean);

    const activeLocalId = localList.some((w) => w?.id === rawState.activeWallpaperId)
      ? rawState.activeWallpaperId
      : (localList[0]?.id || '');
    const activeBingKey = typeof rawState.activeBingDateKey === 'string' && onlineList.some((w) => w.dateKey === rawState.activeBingDateKey)
      ? rawState.activeBingDateKey
      : (onlineList.find((w) => w.hasData)?.dateKey || onlineList[0]?.dateKey || '');
    const lastSyncDate = typeof rawState.bingLastSyncDate === 'string' && /^\d{8}$/.test(rawState.bingLastSyncDate)
      ? rawState.bingLastSyncDate
      : '';

    const rawLastAt = normalizeTimestamp(rawState.lastWallpaperRotationAt);
    const validLastAt = rawLastAt > 0 && rawLastAt <= now + 60_000 ? rawLastAt : 0;

    const isBingActivelyRotating = bgMode === 'wallpaper'
      && wallpaperSource === 'bing'
      && bingEnabled
      && bingSwitchMode === 'timed'
      && readyOnlineKeys.length >= 2;
    const isLocalActivelyRotating = bgMode === 'wallpaper'
      && wallpaperSource === 'local'
      && localSwitchMode === 'timed'
      && localList.length >= 2;

    const bingLastRotationAt = isBingActivelyRotating ? (validLastAt || now) : 0;
    const localLastRotationAt = isLocalActivelyRotating ? (validLastAt || now) : 0;

    let bingDailyAppliedDate = '';
    let bingManualOverrideDate = '';
    let bingManualOverrideFromMigration = false;
    const latestOnlineKey = onlineList[0]?.dateKey || '';
    if (bingSwitchMode === 'daily' && activeBingKey) {
      if (latestOnlineKey && activeBingKey !== latestOnlineKey) {
        bingManualOverrideDate = todayKey;
        bingManualOverrideFromMigration = true;
      } else if (lastSyncDate === todayKey && activeBingKey === latestOnlineKey) {
        bingDailyAppliedDate = todayKey;
      }
    }

    const bingHasEverEnabled = Boolean(
      bingEnabled
      || onlineList.length > 0
      || lastSyncDate
      || activeBingKey
      || rawState.bingEnabled === true,
    );

    rawState.schemaVersion = SCHEMA_VERSION;
    rawState.bgMode = (bgMode === 'wallpaper' && wallpaperSource === 'local' && localList.length === 0 && !bingEnabled && rawState.wallpaperSource === 'bing')
      ? 'color'
      : bgMode;
    rawState.wallpaperSource = wallpaperSource;
    rawState.bingEnabled = bingEnabled;
    rawState.bingHasEverEnabled = bingHasEverEnabled;
    rawState.activeWallpaperId = activeLocalId;
    rawState.activeBingDateKey = activeBingKey;
    rawState.bingLastSyncDate = lastSyncDate;
    rawState.showWallpaperAttribution = rawState.showWallpaperAttribution === true;
    rawState.onlineWallpapers = onlineList;

    rawState.bingSwitchMode = bingSwitchMode;
    rawState.bingRotationInterval = copiedInterval;
    rawState.bingRotationOrder = copiedOrder;
    rawState.bingAutoReplenish = bingAutoReplenish;
    rawState.bingLastRotationAt = bingLastRotationAt;
    rawState.bingRandomQueue = copiedOrder === 'random' ? buildInitialRandomQueue(readyOnlineKeys, activeBingKey) : [];
    rawState.bingDailyAppliedDate = bingDailyAppliedDate;
    rawState.bingManualOverrideDate = bingManualOverrideDate;
    rawState.bingManualOverrideFromMigration = bingManualOverrideFromMigration;

    rawState.localSwitchMode = localSwitchMode;
    rawState.localRotationInterval = copiedInterval;
    rawState.localRotationOrder = copiedOrder;
    rawState.localLastRotationAt = localLastRotationAt;
    rawState.localRandomQueue = copiedOrder === 'random' ? buildInitialRandomQueue(localIds, activeLocalId) : [];

    delete rawState.wallpaperRotation;
    delete rawState.wallpaperRotationMode;
    delete rawState.lastWallpaperRotationAt;
    delete rawState.bingAutoDaily;
  }

  function normalizeLibrary(state) {
    state.schemaVersion = SCHEMA_VERSION;
    state.bgMode = state.bgMode === 'wallpaper' ? 'wallpaper' : 'color';
    state.wallpaperSource = state.wallpaperSource === 'bing' ? 'bing' : 'local';
    state.bingEnabled = state.bingEnabled === true;
    state.bingHasEverEnabled = state.bingHasEverEnabled === true || state.bingEnabled === true;
    state.activeBingDateKey = typeof state.activeBingDateKey === 'string' ? state.activeBingDateKey : '';
    state.bingLastSyncDate = typeof state.bingLastSyncDate === 'string' ? state.bingLastSyncDate : '';
    state.bingDailyAppliedDate = typeof state.bingDailyAppliedDate === 'string' ? state.bingDailyAppliedDate : '';
    state.bingManualOverrideDate = typeof state.bingManualOverrideDate === 'string' ? state.bingManualOverrideDate : '';
    state.bingManualOverrideFromMigration = Boolean(
      state.bingManualOverrideFromMigration && state.bingManualOverrideDate,
    );
    state.showWallpaperAttribution = state.showWallpaperAttribution === true;
    state.bingSelectionVersion = Number.isInteger(state.bingSelectionVersion) && state.bingSelectionVersion >= 0
      ? state.bingSelectionVersion
      : 0;
    state.wallpapers = Array.isArray(state.wallpapers) ? state.wallpapers : [];
    state.onlineWallpapers = Array.isArray(state.onlineWallpapers)
      ? state.onlineWallpapers.map(onlineMetadata).sort((a, b) => b.dateKey.localeCompare(a.dateKey))
      : [];

    state.bingSwitchMode = ['daily', 'timed', 'fixed'].includes(state.bingSwitchMode) ? state.bingSwitchMode : 'daily';
    state.bingRotationInterval = VALID_TIMED_INTERVALS.includes(state.bingRotationInterval)
      ? state.bingRotationInterval
      : DEFAULT_TIMED_INTERVAL;
    state.bingRotationOrder = state.bingRotationOrder === 'random' ? 'random' : 'sequence';
    state.bingAutoReplenish = state.bingAutoReplenish === true;

    state.localSwitchMode = ['timed', 'fixed'].includes(state.localSwitchMode) ? state.localSwitchMode : 'fixed';
    state.localRotationInterval = VALID_TIMED_INTERVALS.includes(state.localRotationInterval)
      ? state.localRotationInterval
      : DEFAULT_TIMED_INTERVAL;
    state.localRotationOrder = state.localRotationOrder === 'random' ? 'random' : 'sequence';

    if (!state.wallpapers.some(({ id }) => id === state.activeWallpaperId)) {
      state.activeWallpaperId = state.wallpapers[0]?.id || '';
    }
    if (!state.bingEnabled && state.wallpaperSource === 'bing') {
      state.wallpaperSource = 'local';
    }
    if (state.onlineWallpapers.length === 0) {
      state.activeBingDateKey = '';
    } else if (!state.activeBingDateKey || !state.onlineWallpapers.some((item) => item.dateKey === state.activeBingDateKey)) {
      const preferredCached = state.onlineWallpapers.find((item) => item.hasData);
      state.activeBingDateKey = preferredCached ? preferredCached.dateKey : '';
    }

    const readyBingKeys = getReadyOnlineWallpapers(state).map((item) => item.dateKey);
    const localIds = state.wallpapers.map((item) => item.id);
    const bingTimedActive = state.bgMode === 'wallpaper'
      && state.wallpaperSource === 'bing'
      && state.bingEnabled
      && state.bingSwitchMode === 'timed'
      && readyBingKeys.length >= 2;
    const localTimedActive = state.bgMode === 'wallpaper'
      && state.wallpaperSource === 'local'
      && state.localSwitchMode === 'timed'
      && localIds.length >= 2;

    state.bingLastRotationAt = bingTimedActive ? normalizeTimestamp(state.bingLastRotationAt) : 0;
    state.localLastRotationAt = localTimedActive ? normalizeTimestamp(state.localLastRotationAt) : 0;
    state.bingRandomQueue = state.bingRotationOrder === 'random'
      ? sanitizeQueue(state.bingRandomQueue, new Set(readyBingKeys), state.activeBingDateKey)
      : [];
    state.localRandomQueue = state.localRotationOrder === 'random'
      ? sanitizeQueue(state.localRandomQueue, new Set(localIds), state.activeWallpaperId)
      : [];

    delete state.wallpaperRotation;
    delete state.wallpaperRotationMode;
    delete state.lastWallpaperRotationAt;
    delete state.bingAutoDaily;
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
        schemaVersion: state.schemaVersion || SCHEMA_VERSION,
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
    const legacyState = window.__willowPreferences.readLegacyState
      ? window.__willowPreferences.readLegacyState()
      : { data: window.__willowPreferences.readLegacy(), failed: false };
    const legacy = legacyState.data || {};
    const isChromeStore = Boolean(window.__willowPreferences?.isChromeStore);
    const bingPrefEntry = window.__willowPreferences?.readEntry?.('bingEnabled') || null;
    const state = await transact([LIBRARY, WALLPAPERS, ONLINE_WALLPAPERS], 'readwrite', async (tx) => {
      const library = tx.objectStore(LIBRARY);
      const onlineStore = tx.objectStore(ONLINE_WALLPAPERS);
      const current = await resultOf(library.get(LIBRARY_KEY));
      const now = Date.now();
      const todayKey = getLocalDateKey(new Date(now));

      if (current) {
        let mutated = false;
        const needsSchemaMigration = !Number.isInteger(current.schemaVersion) || current.schemaVersion < SCHEMA_VERSION;
        if (needsSchemaMigration) {
          // Read raw online records so migration sees exact cached status before pruning or normalization.
          const existingOnline = await resultOf(onlineStore.getAll()) || [];
          if (existingOnline.length > 0 && (!Array.isArray(current.onlineWallpapers) || current.onlineWallpapers.length === 0)) {
            current.onlineWallpapers = existingOnline.map(onlineMetadata);
          } else if (Array.isArray(current.onlineWallpapers)) {
            const byId = new Map(existingOnline.map((r) => [r?.id, r]));
            current.onlineWallpapers = current.onlineWallpapers.map((meta) => {
              const rec = byId.get(meta?.id);
              return rec ? onlineMetadata(rec) : onlineMetadata(meta);
            });
          }
          migrateLegacyLibraryState(current, {
            now,
            todayKey,
            isChromeStore,
            bingPrefEntry,
            legacyFailed: legacyState.failed,
          });
          mutated = true;
        }

        const onlinePruned = await pruneExpiredOnlineWallpapers(current, onlineStore, now);
        if (onlinePruned) mutated = true;

        normalizeLibrary(current);
        if (mutated) {
          current.revision = (Number.isInteger(current.revision) ? current.revision : 1) + 1;
          await resultOf(library.put(current, LIBRARY_KEY));
        }
        return current;
      }

      const images = tx.objectStore(WALLPAPERS);
      const wallpapers = [];
      const seen = new Set();
      const corruptAuth = Boolean(bingPrefEntry?.failed || bingPrefEntry?.version === null || legacyState.failed);
      const savedBingPref = corruptAuth ? false : bingPrefEntry?.value;
      const hasLegacyLocal = Boolean(legacy.wallpaper) || (Array.isArray(legacy.wallpapers) && legacy.wallpapers.length > 0);
      const defaultBingOn = !isChromeStore
        && !corruptAuth
        && savedBingPref !== false
        && !hasLegacyLocal
        && legacy.bgMode !== 'color';

      const entries = Array.isArray(legacy.wallpapers) ? legacy.wallpapers : [];
      let resolvedActiveLocalId = legacy.activeWallpaperId || '';
      for (const entry of entries) {
        if (!entry || (seen.has(entry.id) && !entry.data)) continue;
        let id = entry.id || crypto.randomUUID();
        if (typeof entry.data === 'string' && entry.data) {
          let existing = await resultOf(images.get(id));
          if (existing && existing.data !== entry.data) {
            if (id === resolvedActiveLocalId) resolvedActiveLocalId = '';
            id = crypto.randomUUID();
            existing = undefined;
          }
          if (!existing) await resultOf(images.put({ ...metadata({ ...entry, id }), data: entry.data }));
          if (entry.id === legacy.activeWallpaperId) resolvedActiveLocalId = id;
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
        resolvedActiveLocalId = id;
      }

      const hasLegacyRotation = Object.hasOwn(legacy, 'wallpaperRotation')
        || Object.hasOwn(legacy, 'wallpaperRotationMode')
        || Object.hasOwn(legacy, 'lastWallpaperRotationAt');

      const next = {
        schemaVersion: SCHEMA_VERSION,
        revision: 1,
        wallpapers,
        bgMode: (typeof legacy.wallpaper === 'string' && legacy.wallpaper)
          ? 'wallpaper'
          : (defaultBingOn ? 'wallpaper' : (legacy.bgMode === 'wallpaper' ? 'wallpaper' : 'color')),
        activeWallpaperId: resolvedActiveLocalId,
        wallpaperSource: defaultBingOn ? 'bing' : 'local',
        bingEnabled: defaultBingOn,
        bingHasEverEnabled: defaultBingOn,
        bingSwitchMode: 'daily',
        bingRotationInterval: DEFAULT_TIMED_INTERVAL,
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
        localRotationInterval: DEFAULT_TIMED_INTERVAL,
        localRotationOrder: 'sequence',
        localLastRotationAt: 0,
        localRandomQueue: [],
        bingSelectionVersion: 0,
      };

      if (hasLegacyRotation && !legacyState.failed) {
        next.wallpaperRotation = legacy.wallpaperRotation;
        next.wallpaperRotationMode = legacy.wallpaperRotationMode;
        next.lastWallpaperRotationAt = legacy.lastWallpaperRotationAt;
        next.bingAutoDaily = defaultBingOn;
        migrateLegacyLibraryState(next, {
          now,
          todayKey,
          isChromeStore,
          bingPrefEntry,
          legacyFailed: legacyState.failed,
        });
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

        const now = Date.now();
        const saved = { ...metadata({ ...record, hash }), data: storedData };
        await resultOf(tx.objectStore(WALLPAPERS).add(saved));
        if (storedThumb) await resultOf(tx.objectStore(THUMBNAILS).put(storedThumb, saved.id));
        const prevCount = state.wallpapers.length;
        const first = prevCount === 0;
        // activate === false (e.g. saveOnlineToLocal or multi-file import) never switches current background/source.
        const shouldActivate = activate === true || (activate === undefined && first && state.wallpaperSource !== 'bing');
        state.wallpapers.push(metadata(saved));
        if (shouldActivate) {
          state.wallpaperSource = 'local';
          state.bgMode = 'wallpaper';
          state.activeWallpaperId = saved.id;
          state.bingLastRotationAt = 0;
          if (state.localSwitchMode === 'timed' && state.wallpapers.length >= 2) {
            state.localLastRotationAt = now;
            if (state.localRotationOrder === 'random') {
              state.localRandomQueue = buildInitialRandomQueue(state.wallpapers.map((w) => w.id), saved.id);
            }
          } else {
            state.localLastRotationAt = 0;
          }
          bumpSelectionVersion(state);
        } else {
          if (!state.activeWallpaperId) {
            state.activeWallpaperId = saved.id;
          }
          if (
            state.bgMode === 'wallpaper'
            && state.wallpaperSource === 'local'
            && state.localSwitchMode === 'timed'
            && prevCount < 2
            && state.wallpapers.length >= 2
            && !state.localLastRotationAt
          ) {
            state.localLastRotationAt = now;
            if (state.localRotationOrder === 'random') {
              state.localRandomQueue = buildInitialRandomQueue(state.wallpapers.map((w) => w.id), state.activeWallpaperId);
            }
          }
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
      const now = Date.now();
      const activeRemoved = requested.has(state.activeWallpaperId);
      const activeIndex = state.wallpapers.findIndex(({ id }) => id === state.activeWallpaperId);
      if (activeRemoved) {
        const next = state.wallpapers.slice(activeIndex + 1).find(({ id }) => !requested.has(id));
        const previous = state.wallpapers.slice(0, activeIndex).reverse().find(({ id }) => !requested.has(id));
        state.activeWallpaperId = (next || previous)?.id || '';
      }
      for (const { id } of removed) {
        await resultOf(tx.objectStore(WALLPAPERS).delete(id));
        await resultOf(tx.objectStore(THUMBNAILS).delete(id));
      }
      state.wallpapers = state.wallpapers.filter(({ id }) => !requested.has(id));
      if (state.wallpapers.length === 0) {
        state.activeWallpaperId = '';
        state.localLastRotationAt = 0;
        state.localRandomQueue = [];
        if (state.bgMode === 'wallpaper' && state.wallpaperSource === 'local') {
          state.bgMode = 'color';
          bumpSelectionVersion(state);
        }
      } else if (state.wallpapers.length < 2) {
        state.localLastRotationAt = 0;
        state.localRandomQueue = [];
      } else if (activeRemoved && state.bgMode === 'wallpaper' && state.wallpaperSource === 'local' && state.localSwitchMode === 'timed') {
        state.localLastRotationAt = now;
        if (state.localRotationOrder === 'random') {
          state.localRandomQueue = buildInitialRandomQueue(state.wallpapers.map((w) => w.id), state.activeWallpaperId);
        }
      }
      return { changed: true, deletedCount: removed.length };
    });
    if (result.changed) {
      requested.forEach((id) => thumbnailCache.delete(id));
    }
    return result;
  }

  function setMode(mode) {
    const nextMode = mode === 'wallpaper' ? 'wallpaper' : 'color';
    return changeLibrary([], (state) => {
      if (state.bgMode === nextMode) return { changed: false };
      const now = Date.now();
      state.bgMode = nextMode;
      bumpSelectionVersion(state);
      if (nextMode === 'color') {
        state.bingLastRotationAt = 0;
        state.localLastRotationAt = 0;
      } else if (state.wallpaperSource === 'bing' && state.bingEnabled) {
        state.localLastRotationAt = 0;
        const readyKeys = getReadyOnlineWallpapers(state).map((item) => item.dateKey);
        state.bingLastRotationAt = state.bingSwitchMode === 'timed' && readyKeys.length >= 2 ? now : 0;
        if (state.bingSwitchMode === 'timed' && state.bingRotationOrder === 'random' && state.bingRandomQueue.length === 0) {
          state.bingRandomQueue = buildInitialRandomQueue(readyKeys, state.activeBingDateKey);
        }
      } else {
        state.bingLastRotationAt = 0;
        const localIds = state.wallpapers.map((item) => item.id);
        state.localLastRotationAt = state.localSwitchMode === 'timed' && localIds.length >= 2 ? now : 0;
        if (state.localSwitchMode === 'timed' && state.localRotationOrder === 'random' && state.localRandomQueue.length === 0) {
          state.localRandomQueue = buildInitialRandomQueue(localIds, state.activeWallpaperId);
        }
      }
      return { changed: true };
    });
  }

  function activate(id) {
    return changeLibrary([], (state) => {
      if (!state.wallpapers.some((item) => item.id === id)) return { changed: false };
      const now = Date.now();
      state.wallpaperSource = 'local';
      state.activeWallpaperId = id;
      state.bgMode = 'wallpaper';
      state.bingLastRotationAt = 0;
      if (state.localSwitchMode === 'timed' && state.wallpapers.length >= 2) {
        state.localLastRotationAt = now;
        if (state.localRotationOrder === 'random') {
          state.localRandomQueue = buildInitialRandomQueue(state.wallpapers.map((w) => w.id), id);
        }
      } else {
        state.localLastRotationAt = 0;
      }
      bumpSelectionVersion(state);
      return { changed: true };
    });
  }

  function useSource(source, { now = Date.now() } = {}) {
    return changeLibrary([], (state) => {
      if (source === 'local') {
        if (state.wallpapers.length === 0) return { changed: false };
        if (state.bgMode === 'wallpaper' && state.wallpaperSource === 'local') return { changed: false };
        state.bgMode = 'wallpaper';
        state.wallpaperSource = 'local';
        if (!state.activeWallpaperId || !state.wallpapers.some((w) => w.id === state.activeWallpaperId)) {
          state.activeWallpaperId = state.wallpapers[0].id;
        }
        state.bingLastRotationAt = 0;
        const localIds = state.wallpapers.map((w) => w.id);
        state.localLastRotationAt = state.localSwitchMode === 'timed' && localIds.length >= 2 ? now : 0;
        if (state.localSwitchMode === 'timed' && state.localRotationOrder === 'random' && state.localRandomQueue.length === 0) {
          state.localRandomQueue = buildInitialRandomQueue(localIds, state.activeWallpaperId);
        }
        bumpSelectionVersion(state);
        return { changed: true };
      }
      if (source === 'bing') {
        if (!state.bingEnabled) return { changed: false };
        if (state.bgMode === 'wallpaper' && state.wallpaperSource === 'bing') return { changed: false };
        state.bgMode = 'wallpaper';
        state.wallpaperSource = 'bing';
        state.localLastRotationAt = 0;
        const readyKeys = getReadyOnlineWallpapers(state).map((w) => w.dateKey);
        if (!state.activeBingDateKey || !readyKeys.includes(state.activeBingDateKey)) {
          state.activeBingDateKey = readyKeys[0] || '';
        }
        state.bingLastRotationAt = state.bingSwitchMode === 'timed' && readyKeys.length >= 2 ? now : 0;
        if (state.bingSwitchMode === 'timed' && state.bingRotationOrder === 'random' && state.bingRandomQueue.length === 0) {
          state.bingRandomQueue = buildInitialRandomQueue(readyKeys, state.activeBingDateKey);
        }
        bumpSelectionVersion(state);
        return { changed: true };
      }
      return { changed: false };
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

  function setLocalSwitchConfig(patch = {}) {
    return changeLibrary([], (state) => {
      let changed = false;
      const prevMode = state.localSwitchMode;
      const prevInterval = state.localRotationInterval;
      const prevOrder = state.localRotationOrder;

      if (Object.hasOwn(patch, 'localSwitchMode') && ['timed', 'fixed'].includes(patch.localSwitchMode)) {
        if (state.localSwitchMode !== patch.localSwitchMode) {
          state.localSwitchMode = patch.localSwitchMode;
          changed = true;
        }
      }
      if (Object.hasOwn(patch, 'localRotationInterval') && VALID_TIMED_INTERVALS.includes(patch.localRotationInterval)) {
        if (state.localRotationInterval !== patch.localRotationInterval) {
          state.localRotationInterval = patch.localRotationInterval;
          changed = true;
        }
      }
      if (Object.hasOwn(patch, 'localRotationOrder') && ['sequence', 'random'].includes(patch.localRotationOrder)) {
        if (state.localRotationOrder !== patch.localRotationOrder) {
          state.localRotationOrder = patch.localRotationOrder;
          changed = true;
        }
      }
      if (!changed) return { changed: false };

      const now = Date.now();
      const modeChanged = state.localSwitchMode !== prevMode;
      const intervalChanged = state.localRotationInterval !== prevInterval;
      const orderChanged = state.localRotationOrder !== prevOrder;
      const isLocalActive = state.bgMode === 'wallpaper' && state.wallpaperSource === 'local';
      const localIds = state.wallpapers.map((w) => w.id);

      if (isLocalActive && state.localSwitchMode === 'timed' && localIds.length >= 2) {
        if (modeChanged || intervalChanged || !state.localLastRotationAt) {
          state.localLastRotationAt = now;
        }
        if ((modeChanged || orderChanged) && state.localRotationOrder === 'random') {
          state.localRandomQueue = buildInitialRandomQueue(localIds, state.activeWallpaperId);
        }
      } else if (state.localSwitchMode !== 'timed' || !isLocalActive || localIds.length < 2) {
        state.localLastRotationAt = 0;
      }
      if (state.localRotationOrder !== 'random') {
        state.localRandomQueue = [];
      }
      return { changed: true };
    });
  }

  function setBingSwitchConfig(patch = {}) {
    return changeLibrary([], (state) => {
      let changed = false;
      const prevMode = state.bingSwitchMode;
      const prevInterval = state.bingRotationInterval;
      const prevOrder = state.bingRotationOrder;
      const prevReplenish = state.bingAutoReplenish;

      if (Object.hasOwn(patch, 'bingSwitchMode') && ['daily', 'timed', 'fixed'].includes(patch.bingSwitchMode)) {
        if (state.bingSwitchMode !== patch.bingSwitchMode) {
          state.bingSwitchMode = patch.bingSwitchMode;
          changed = true;
        }
      }
      if (Object.hasOwn(patch, 'bingRotationInterval') && VALID_TIMED_INTERVALS.includes(patch.bingRotationInterval)) {
        if (state.bingRotationInterval !== patch.bingRotationInterval) {
          state.bingRotationInterval = patch.bingRotationInterval;
          changed = true;
        }
      }
      if (Object.hasOwn(patch, 'bingRotationOrder') && ['sequence', 'random'].includes(patch.bingRotationOrder)) {
        if (state.bingRotationOrder !== patch.bingRotationOrder) {
          state.bingRotationOrder = patch.bingRotationOrder;
          changed = true;
        }
      }
      if (Object.hasOwn(patch, 'bingAutoReplenish') && typeof patch.bingAutoReplenish === 'boolean') {
        if (state.bingAutoReplenish !== patch.bingAutoReplenish) {
          state.bingAutoReplenish = patch.bingAutoReplenish;
          changed = true;
        }
      }
      if (Object.hasOwn(patch, 'showWallpaperAttribution') && typeof patch.showWallpaperAttribution === 'boolean') {
        if (state.showWallpaperAttribution !== patch.showWallpaperAttribution) {
          state.showWallpaperAttribution = patch.showWallpaperAttribution;
          changed = true;
        }
      }
      if (!changed) return { changed: false };

      const now = Date.now();
      const modeChanged = state.bingSwitchMode !== prevMode;
      const intervalChanged = state.bingRotationInterval !== prevInterval;
      const orderChanged = state.bingRotationOrder !== prevOrder;
      const replenishChanged = state.bingAutoReplenish !== prevReplenish;

      if (modeChanged || replenishChanged) {
        bumpSelectionVersion(state);
      }
      if (modeChanged && state.bingSwitchMode === 'daily') {
        state.bingManualOverrideDate = '';
        state.bingManualOverrideFromMigration = false;
        state.bingDailyAppliedDate = '';
      }

      const isBingActive = state.bgMode === 'wallpaper' && state.wallpaperSource === 'bing' && state.bingEnabled;
      const readyKeys = getReadyOnlineWallpapers(state).map((w) => w.dateKey);

      if (isBingActive && state.bingSwitchMode === 'timed' && readyKeys.length >= 2) {
        if (modeChanged || intervalChanged || !state.bingLastRotationAt) {
          state.bingLastRotationAt = now;
        }
        if ((modeChanged || orderChanged) && state.bingRotationOrder === 'random') {
          state.bingRandomQueue = buildInitialRandomQueue(readyKeys, state.activeBingDateKey);
        }
      } else if (state.bingSwitchMode !== 'timed' || !isBingActive || readyKeys.length < 2) {
        state.bingLastRotationAt = 0;
      }
      if (state.bingRotationOrder !== 'random') {
        state.bingRandomQueue = [];
      }
      return { changed: true };
    });
  }

  function selectBingWallpaper(dateKey, {
    localDateKey = getLocalDateKey(),
    now = Date.now(),
    expectedSelectionVersion,
  } = {}) {
    return changeLibrary([ONLINE_WALLPAPERS], async (state, tx) => {
      if (!state.bingEnabled || !dateKey) return { changed: false };
      if (expectedSelectionVersion !== undefined && state.bingSelectionVersion !== expectedSelectionVersion) {
        return { changed: false, stale: true };
      }
      const target = state.onlineWallpapers?.find((item) => item.dateKey === dateKey);
      if (!target || !target.hasData) return { changed: false };

      state.bgMode = 'wallpaper';
      state.wallpaperSource = 'bing';
      state.activeBingDateKey = dateKey;
      state.localLastRotationAt = 0;

      if (state.bingSwitchMode === 'daily') {
        const latestKey = state.onlineWallpapers[0]?.dateKey || '';
        if (state.bingLastSyncDate === localDateKey && latestKey === dateKey) {
          state.bingManualOverrideDate = '';
          state.bingManualOverrideFromMigration = false;
          state.bingDailyAppliedDate = localDateKey;
        } else {
          state.bingManualOverrideDate = localDateKey;
          state.bingManualOverrideFromMigration = false;
        }
        state.bingLastRotationAt = 0;
      } else if (state.bingSwitchMode === 'timed') {
        const readyKeys = getReadyOnlineWallpapers(state).map((w) => w.dateKey);
        state.bingLastRotationAt = readyKeys.length >= 2 ? now : 0;
        if (state.bingRotationOrder === 'random') {
          state.bingRandomQueue = buildInitialRandomQueue(readyKeys, dateKey);
        }
      } else {
        state.bingLastRotationAt = 0;
      }

      bumpSelectionVersion(state);
      await pruneExpiredOnlineWallpapers(state, tx.objectStore(ONLINE_WALLPAPERS), now);
      return { changed: true };
    });
  }

  function commitDailyBingWallpaper(dateKey, {
    localDateKey = getLocalDateKey(),
    now = Date.now(),
    expectedSelectionVersion,
    markApplied = true,
  } = {}) {
    return changeLibrary([ONLINE_WALLPAPERS], async (state, tx) => {
      if (
        !dateKey
        || !state.bingEnabled
        || state.bgMode !== 'wallpaper'
        || state.wallpaperSource !== 'bing'
        || state.bingSwitchMode !== 'daily'
        || state.bingManualOverrideDate === localDateKey
      ) {
        return { changed: false, stale: true };
      }
      if (expectedSelectionVersion !== undefined && state.bingSelectionVersion !== expectedSelectionVersion) {
        return { changed: false, stale: true };
      }
      const target = state.onlineWallpapers?.find((item) => item.dateKey === dateKey);
      if (!target || !target.hasData) return { changed: false };

      state.activeBingDateKey = dateKey;
      if (markApplied) {
        state.bingDailyAppliedDate = localDateKey;
        state.bingManualOverrideDate = '';
        state.bingManualOverrideFromMigration = false;
      }
      await pruneExpiredOnlineWallpapers(state, tx.objectStore(ONLINE_WALLPAPERS), now);
      return { changed: true };
    });
  }

  function clearBingDailyOverride() {
    return changeLibrary([], (state) => {
      state.bingManualOverrideDate = '';
      state.bingManualOverrideFromMigration = false;
      state.bingDailyAppliedDate = '';
      bumpSelectionVersion(state);
      return { changed: true };
    });
  }

  function rotateIfDue(now = Date.now()) {
    return changeLibrary([ONLINE_WALLPAPERS], async (state, tx) => {
      if (state.bgMode !== 'wallpaper') {
        return { changed: false };
      }

      if (state.wallpaperSource === 'bing') {
        if (!state.bingEnabled || state.bingSwitchMode !== 'timed') {
          return { changed: false };
        }
        const interval = ROTATION_INTERVALS[state.bingRotationInterval];
        const readyPool = getReadyOnlineWallpapers(state);
        if (!interval || readyPool.length < 2) {
          return { changed: false };
        }
        if (!state.activeBingDateKey || !readyPool.some((item) => item.dateKey === state.activeBingDateKey)) {
          state.activeBingDateKey = readyPool[0].dateKey;
          state.bingLastRotationAt = now;
          return { changed: true };
        }
        if (!state.bingLastRotationAt) {
          state.bingLastRotationAt = now;
          return { changed: true };
        }
        if (now - state.bingLastRotationAt < interval) {
          return { changed: false };
        }
        const readyKeys = readyPool.map((item) => item.dateKey);
        let nextKey = '';
        if (state.bingRotationOrder === 'random') {
          const picked = pickNextRandom(readyKeys, state.activeBingDateKey, state.bingRandomQueue);
          nextKey = picked.nextId;
          state.bingRandomQueue = picked.nextQueue;
        } else {
          const index = readyKeys.indexOf(state.activeBingDateKey);
          nextKey = readyKeys[(index >= 0 ? index + 1 : 0) % readyKeys.length];
        }
        if (!nextKey || nextKey === state.activeBingDateKey) {
          return { changed: false };
        }
        state.activeBingDateKey = nextKey;
        state.bingLastRotationAt = now;
        await pruneExpiredOnlineWallpapers(state, tx.objectStore(ONLINE_WALLPAPERS), now);
        return { changed: true };
      }

      if (state.localSwitchMode !== 'timed') {
        return { changed: false };
      }
      const interval = ROTATION_INTERVALS[state.localRotationInterval];
      if (!interval || state.wallpapers.length < 2) {
        return { changed: false };
      }
      if (!state.activeWallpaperId || !state.wallpapers.some((item) => item.id === state.activeWallpaperId)) {
        state.activeWallpaperId = state.wallpapers[0].id;
        state.localLastRotationAt = now;
        return { changed: true };
      }
      if (!state.localLastRotationAt) {
        state.localLastRotationAt = now;
        return { changed: true };
      }
      if (now - state.localLastRotationAt < interval) {
        return { changed: false };
      }
      const localIds = state.wallpapers.map((item) => item.id);
      let nextId = '';
      if (state.localRotationOrder === 'random') {
        const picked = pickNextRandom(localIds, state.activeWallpaperId, state.localRandomQueue);
        nextId = picked.nextId;
        state.localRandomQueue = picked.nextQueue;
      } else {
        const index = localIds.indexOf(state.activeWallpaperId);
        nextId = localIds[(index >= 0 ? index + 1 : 0) % localIds.length];
      }
      if (!nextId || nextId === state.activeWallpaperId) {
        return { changed: false };
      }
      state.activeWallpaperId = nextId;
      state.localLastRotationAt = now;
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

  async function upsertOnlineWallpapers(items, { syncDate, now = Date.now() } = {}) {
    const incomingList = Array.isArray(items) ? items : [];
    return changeLibrary([ONLINE_WALLPAPERS], async (state, tx) => {
      const store = tx.objectStore(ONLINE_WALLPAPERS);
      const existingRecords = await resultOf(store.getAll()) || [];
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
      const protectedDateKey = getProtectedBingDateKey(state, sortedAll);

      const surviving = [];
      for (const rec of sortedAll) {
        const ageByFetch = now - (Number(rec.fetchedAt) || now);
        const dateMs = parseDateKeyMs(rec.dateKey);
        const ageByDate = Number.isFinite(dateMs) ? (now - dateMs) : 0;
        const isProtected = Boolean(protectedDateKey && rec.dateKey === protectedDateKey);
        const stale = (ageByFetch > ONLINE_CACHE_MAX_AGE_MS || ageByDate > ONLINE_CACHE_MAX_AGE_MS) && !isProtected;
        if (stale) {
          await resultOf(store.delete(rec.id));
          thumbnailCache.delete(rec.id);
        } else {
          await resultOf(store.put(rec));
          surviving.push(onlineMetadata(rec));
        }
      }

      state.onlineWallpapers = surviving.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
      if (state.activeBingDateKey && !state.onlineWallpapers.some((item) => item.dateKey === state.activeBingDateKey)) {
        const fallback = state.onlineWallpapers.find((item) => item.hasData);
        state.activeBingDateKey = fallback?.dateKey || '';
      }
      if (typeof syncDate === 'string' && syncDate) {
        state.bingLastSyncDate = syncDate;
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
      const prevReadyCount = getReadyOnlineWallpapers(state).length;
      const now = Date.now();
      const updated = {
        ...(meta || {}),
        ...(existing || {}),
        id,
        data: storedData,
        thumbnail: storedThumb || (isSafeImageAsset(existing?.thumbnail) ? existing.thumbnail : ''),
        brightness,
        complexity,
        hasData: true,
        fetchedAt: existing?.fetchedAt || meta?.fetchedAt || now,
      };
      await resultOf(store.put(updated));
      if (!Array.isArray(state.onlineWallpapers)) state.onlineWallpapers = [];
      const index = state.onlineWallpapers.findIndex((item) => item.id === id);
      const summary = onlineMetadata(updated);
      if (index >= 0) state.onlineWallpapers[index] = summary;
      else state.onlineWallpapers.push(summary);

      const readyKeys = getReadyOnlineWallpapers(state).map((item) => item.dateKey);
      if (!state.activeBingDateKey || !readyKeys.includes(state.activeBingDateKey)) {
        state.activeBingDateKey = summary.dateKey;
      }
      if (
        state.bgMode === 'wallpaper'
        && state.wallpaperSource === 'bing'
        && state.bingEnabled
        && state.bingSwitchMode === 'timed'
        && prevReadyCount < 2
        && readyKeys.length >= 2
        && !state.bingLastRotationAt
      ) {
        state.bingLastRotationAt = now;
        if (state.bingRotationOrder === 'random') {
          state.bingRandomQueue = buildInitialRandomQueue(readyKeys, state.activeBingDateKey);
        }
      }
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
      'bingHasEverEnabled',
      'wallpaperSource',
      'activeBingDateKey',
      'bingLastSyncDate',
      'bingDailyAppliedDate',
      'bingManualOverrideDate',
      'bingManualOverrideFromMigration',
      'bingSwitchMode',
      'bingRotationInterval',
      'bingRotationOrder',
      'bingAutoReplenish',
      'showWallpaperAttribution',
      'bgMode',
    ];
    return changeLibrary([ONLINE_WALLPAPERS], async (state, tx) => {
      let changed = false;
      const now = Date.now();
      const prevActiveDateKey = state.activeBingDateKey;
      const prevSource = state.wallpaperSource;
      const prevMode = state.bgMode;
      const prevEnabled = state.bingEnabled;
      const prevSwitchMode = state.bingSwitchMode;
      for (const key of allowed) {
        if (!Object.hasOwn(patch, key)) continue;
        if (state[key] !== patch[key]) {
          state[key] = patch[key];
          changed = true;
        }
      }

      if (prevEnabled && !state.bingEnabled) {
        state.bingLastRotationAt = 0;
        if (state.wallpaperSource === 'bing') {
          state.wallpaperSource = 'local';
          if (state.bgMode === 'wallpaper') {
            if (state.wallpapers.length > 0) {
              if (state.localSwitchMode === 'timed' && state.wallpapers.length >= 2) {
                state.localLastRotationAt = now;
                if (state.localRotationOrder === 'random' && state.localRandomQueue.length === 0) {
                  state.localRandomQueue = buildInitialRandomQueue(state.wallpapers.map((w) => w.id), state.activeWallpaperId);
                }
              }
            } else {
              state.bgMode = 'color';
            }
          }
        }
        changed = true;
      }

      const pruned = await pruneExpiredOnlineWallpapers(state, tx.objectStore(ONLINE_WALLPAPERS), now);
      if (pruned) changed = true;

      if (!changed) return { changed: false };

      if (
        state.activeBingDateKey !== prevActiveDateKey
        || state.wallpaperSource !== prevSource
        || state.bgMode !== prevMode
        || state.bingEnabled !== prevEnabled
        || state.bingSwitchMode !== prevSwitchMode
      ) {
        bumpSelectionVersion(state);
      }

      if (state.bgMode === 'color') {
        state.bingLastRotationAt = 0;
        state.localLastRotationAt = 0;
      } else if (state.wallpaperSource === 'bing' && state.bingEnabled) {
        state.localLastRotationAt = 0;
        const readyKeys = getReadyOnlineWallpapers(state).map((w) => w.dateKey);
        if ((!state.activeBingDateKey || !readyKeys.includes(state.activeBingDateKey)) && readyKeys.length > 0) {
          state.activeBingDateKey = readyKeys[0];
        }
        if (state.bingSwitchMode === 'timed' && readyKeys.length >= 2) {
          if (
            state.activeBingDateKey !== prevActiveDateKey
            || prevSource !== 'bing'
            || prevMode !== 'wallpaper'
            || !prevEnabled
            || state.bingSwitchMode !== prevSwitchMode
            || !state.bingLastRotationAt
          ) {
            state.bingLastRotationAt = now;
            if (state.bingRotationOrder === 'random') {
              state.bingRandomQueue = buildInitialRandomQueue(readyKeys, state.activeBingDateKey);
            }
          }
        } else {
          state.bingLastRotationAt = 0;
        }
      } else {
        state.bingLastRotationAt = 0;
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
    SCHEMA_VERSION,
    VALID_TIMED_INTERVALS,
    DEFAULT_TIMED_INTERVAL,
    ROTATION_INTERVALS,
    getLocalDateKey,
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
    useSource,
    reorder,
    setLocalSwitchConfig,
    setBingSwitchConfig,
    selectBingWallpaper,
    commitDailyBingWallpaper,
    clearBingDailyOverride,
    rotateIfDue,
    updateAnalysis,
    upsertOnlineWallpapers,
    setOnlineWallpaperAsset,
    setBingConfig,
    saveOnlineToLocal,
  };
})();
