import { showToast } from './toast.js';
import {
  BING_HOST_PATTERN,
  bingWallpaperProvider,
  getLocalDateKey,
} from './wallpaper-providers/bing.js';

const BING_PERMISSION_LOCK_NAME = 'willowtab-bing-permission';
const BING_DOWNLOAD_LOCK_NAME = 'willowtab-bing-download';
const BING_CONTROL_CHANNEL_NAME = 'willowtab-bing-control';
const BING_RESUME_BACKOFF_KEY = 'willowtab-bing-resume-backoff';
const BING_RESUME_BACKOFF_BASE_MS = 15_000;
const BING_RESUME_BACKOFF_MAX_MS = 120_000;

function formatDateLabel(dateKey) {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(String(dateKey || ''));
  return match ? `${match[1]}-${match[2]}-${match[3]}` : String(dateKey || '');
}

function createEmptyBackoffState() {
  return {
    feed: { failures: 0, until: 0 },
    network: { failures: 0, until: 0 },
    items: {},
  };
}

function normalizeBackoffBucket(bucket) {
  const failures = Math.max(0, Number(bucket?.failures) || 0);
  const until = Math.max(0, Number(bucket?.until) || 0);
  return { failures, until };
}

function normalizeBackoffState(raw) {
  const next = createEmptyBackoffState();
  if (!raw || typeof raw !== 'object') return next;
  if (raw.feed || raw.network || raw.items) {
    next.feed = normalizeBackoffBucket(raw.feed);
    next.network = normalizeBackoffBucket(raw.network);
    if (raw.items && typeof raw.items === 'object') {
      for (const [id, entry] of Object.entries(raw.items)) {
        if (!id) continue;
        const normalized = normalizeBackoffBucket(entry);
        if (normalized.failures > 0 || normalized.until > 0) {
          next.items[id] = normalized;
        }
      }
    }
    return next;
  }
  next.network = normalizeBackoffBucket(raw);
  return next;
}

function computeBackoffEntry(prevEntry, now = Date.now()) {
  const failures = (Number(prevEntry?.failures) || 0) + 1;
  const delay = Math.min(BING_RESUME_BACKOFF_MAX_MS, BING_RESUME_BACKOFF_BASE_MS * (2 ** (failures - 1)));
  return { failures, until: now + delay };
}

function isConnectivityError(error) {
  if (!error) return false;
  if (error.isNetworkError === true) return true;
  if (error.isItemError === true || Number.isInteger(error.status)) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (error.name === 'TypeError') return true;
  return /\b(network|offline|failed to fetch|load failed|internet|dns|timeout|econn|enotfound)\b/i.test(
    String(error.message || ''),
  );
}

export function initWallpaperBing({
  settings,
  t,
  ensureLibrary,
  applyLibrary,
  updateLibrary,
  onSyncUI,
  panel,
}) {
  const preferences = window.__willowPreferences;
  const wallpaperAssets = window.__wallpaperAssets;
  const isChromeStore = Boolean(preferences?.isChromeStore);
  const permissionApi = isChromeStore ? globalThis.chrome?.permissions : null;

  const wallpaperPane = document.getElementById('settings-pane-wallpaper');
  const bingPanel = document.getElementById('wallpaper-bing-panel');
  const bingEnableToggle = document.getElementById('bing-enable-toggle');
  const bingPermissionDesc = document.getElementById('bing-permission-desc');
  const bingDisabledCard = document.getElementById('bing-disabled-card');
  const bingEnabledOptions = document.getElementById('bing-enabled-options');
  const bingEnabledControls = document.getElementById('bing-enabled-controls');
  const bingAutoDailyToggle = document.getElementById('bing-auto-daily-toggle');
  const bingAttributionToggle = document.getElementById('bing-attribution-toggle');
  const bingStatusText = document.getElementById('bing-status-text');
  const bingRefreshBtn = document.getElementById('bing-refresh-btn');
  const bingGallery = document.getElementById('bing-gallery');

  let permissionRequestPending = false;
  let disablingBing = false;
  let syncingFeed = false;
  let queuedAutoSync = false;
  let pendingManualPromise = null;
  let hasGrantedPermission = !isChromeStore;
  let availabilityCheckId = 0;
  let memoryBackoffState = createEmptyBackoffState();
  const activeAbortControllers = new Set();
  const inflightDownloads = new Map();
  const bingThumbnailObjectUrls = new Map();
  const controlChannel = typeof BroadcastChannel === 'function'
    ? new BroadcastChannel(BING_CONTROL_CHANNEL_NAME)
    : null;

  function isRefreshBusy() {
    return syncingFeed || Boolean(pendingManualPromise);
  }

  function revokeBingThumbnailUrl(id) {
    const entry = bingThumbnailObjectUrls.get(id);
    if (!entry) return;
    bingThumbnailObjectUrls.delete(id);
    try { URL.revokeObjectURL(entry.url); } catch (_) {}
  }

  function revokeAllBingThumbnailUrls() {
    for (const entry of bingThumbnailObjectUrls.values()) {
      try { URL.revokeObjectURL(entry.url); } catch (_) {}
    }
    bingThumbnailObjectUrls.clear();
  }

  function resolveBingThumbnailSrc(id, asset) {
    if (!id || !asset) return '';
    if (wallpaperAssets.isSafeImageDataUrl(asset)) {
      revokeBingThumbnailUrl(id);
      return asset;
    }
    if (wallpaperAssets.isSafeImageBlob?.(asset) && typeof URL?.createObjectURL === 'function') {
      const existing = bingThumbnailObjectUrls.get(id);
      if (existing && existing.asset === asset) {
        return existing.url;
      }
      revokeBingThumbnailUrl(id);
      const url = URL.createObjectURL(asset);
      bingThumbnailObjectUrls.set(id, { asset, url });
      return url;
    }
    return '';
  }

  function readResumeBackoff() {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(BING_RESUME_BACKOFF_KEY);
        if (raw === null) {
          memoryBackoffState = createEmptyBackoffState();
          return memoryBackoffState;
        }
        memoryBackoffState = normalizeBackoffState(JSON.parse(raw));
        return memoryBackoffState;
      }
    } catch (_) {}
    return memoryBackoffState;
  }

  function writeResumeBackoff(state) {
    const normalized = normalizeBackoffState(state);
    memoryBackoffState = normalized;
    const isEmpty = normalized.feed.until === 0
      && normalized.feed.failures === 0
      && normalized.network.until === 0
      && normalized.network.failures === 0
      && Object.keys(normalized.items).length === 0;
    try {
      if (typeof localStorage !== 'undefined') {
        if (isEmpty) localStorage.removeItem(BING_RESUME_BACKOFF_KEY);
        else localStorage.setItem(BING_RESUME_BACKOFF_KEY, JSON.stringify(normalized));
      }
    } catch (_) {}
    return normalized;
  }

  function clearResumeBackoff() {
    writeResumeBackoff(createEmptyBackoffState());
  }

  function recordNetworkBackoff(now = Date.now()) {
    const state = readResumeBackoff();
    state.network = computeBackoffEntry(state.network, now);
    writeResumeBackoff(state);
  }

  function recordFeedBackoff(isNetwork, now = Date.now()) {
    const state = readResumeBackoff();
    state.feed = computeBackoffEntry(state.feed, now);
    if (isNetwork) {
      state.network = computeBackoffEntry(state.network, now);
    }
    writeResumeBackoff(state);
  }

  function recordItemBackoff(itemId, now = Date.now()) {
    if (!itemId) return;
    const state = readResumeBackoff();
    state.items[itemId] = computeBackoffEntry(state.items[itemId], now);
    writeResumeBackoff(state);
  }

  function clearItemBackoff(itemId) {
    const state = readResumeBackoff();
    let changed = false;
    if (state.network.failures > 0 || state.network.until > 0) {
      state.network = { failures: 0, until: 0 };
      changed = true;
    }
    if (itemId && Object.hasOwn(state.items, itemId)) {
      delete state.items[itemId];
      changed = true;
    }
    if (changed) writeResumeBackoff(state);
  }

  function clearFeedBackoff() {
    const state = readResumeBackoff();
    let changed = false;
    if (state.feed.failures > 0 || state.feed.until > 0) {
      state.feed = { failures: 0, until: 0 };
      changed = true;
    }
    if (state.network.failures > 0 || state.network.until > 0) {
      state.network = { failures: 0, until: 0 };
      changed = true;
    }
    if (changed) writeResumeBackoff(state);
  }

  function pruneItemBackoffs(validIds) {
    const state = readResumeBackoff();
    let changed = false;
    for (const id of Object.keys(state.items)) {
      if (!validIds.has(id)) {
        delete state.items[id];
        changed = true;
      }
    }
    if (changed) writeResumeBackoff(state);
  }

  function isNetworkBackedOff(state, now = Date.now()) {
    return (state.network?.until || 0) > now;
  }

  function isFeedBackedOff(state, now = Date.now()) {
    return (state.feed?.until || 0) > now || isNetworkBackedOff(state, now);
  }

  function isItemBackedOff(state, itemId, now = Date.now()) {
    return Boolean(itemId && (state.items[itemId]?.until || 0) > now);
  }

  function bingPanelVisible() {
    return !panel.hidden && !panel.classList.contains('is-closing')
      && !wallpaperPane?.hidden && !bingPanel?.hidden;
  }

  function bindBingThumbFadeIn(img) {
    if (!img || img.dataset.fadeBound === 'true') return;
    img.dataset.fadeBound = 'true';
    const markLoaded = () => {
      if (img.naturalWidth > 0) img.classList.add('is-loaded');
    };
    img.addEventListener('load', markLoaded);
    if (img.complete && img.naturalWidth > 0) markLoaded();
  }

  const thumbnailObserver = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target: image } of entries) {
      if (!isIntersecting || !image.isConnected || !bingPanelVisible()) continue;
      thumbnailObserver.unobserve(image);
      const id = image.dataset.bingId;
      wallpaperAssets.getThumbnail(id).then((asset) => {
        if (!asset || !image.isConnected) return;
        const src = resolveBingThumbnailSrc(id, asset);
        if (src) {
          bindBingThumbFadeIn(image);
          if (image.getAttribute('src') !== src) image.src = src;
          if (image.complete && image.naturalWidth > 0) image.classList.add('is-loaded');
          image.closest('.bing-thumb-visual')?.classList.remove('is-placeholder');
        }
      }).catch(() => {});
    }
  });

  function savedBingEnabled() {
    try {
      const { value, version, failed } = preferences.readEntry('bingEnabled');
      if (failed || version === null) {
        return { enabled: false, version: version ?? null };
      }
      return { enabled: value === undefined ? !isChromeStore : value === true, version };
    } catch (_) {
      return { enabled: false, version: null };
    }
  }

  function isEffectivelyEnabled() {
    return savedBingEnabled().enabled && hasGrantedPermission;
  }

  function isBingWallpaperActive() {
    return settings.bgMode === 'wallpaper' && settings.wallpaperSource === 'bing';
  }

  async function verifyLiveEnabled() {
    if (!savedBingEnabled().enabled) {
      hasGrantedPermission = false;
      return false;
    }
    const hasPerm = await bingWallpaperProvider.hasPermission();
    hasGrantedPermission = hasPerm;
    return hasPerm && savedBingEnabled().enabled;
  }

  function abortActiveSync() {
    for (const controller of Array.from(activeAbortControllers)) {
      activeAbortControllers.delete(controller);
      try { controller.abort(); } catch (_) {}
    }
  }

  function broadcastBingDisabled() {
    try {
      controlChannel?.postMessage({ type: 'disable' });
    } catch (_) {}
  }

  async function withNamedLock(lockName, fn) {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return navigator.locks.request(lockName, fn);
    }
    return fn();
  }

  function withBingPermissionLock(fn) {
    return withNamedLock(BING_PERMISSION_LOCK_NAME, fn);
  }

  function withBingDownloadLock(fn) {
    return withNamedLock(BING_DOWNLOAD_LOCK_NAME, fn);
  }

  function currentLang() {
    return window.__i18n?.lang || document.documentElement.lang || 'zh-CN';
  }

  async function downloadAndStoreItem(item, signal) {
    if (!item?.id) return null;
    if (inflightDownloads.has(item.id)) {
      return inflightDownloads.get(item.id);
    }
    const localController = signal ? null : new AbortController();
    const effectiveSignal = signal || localController.signal;
    if (localController) activeAbortControllers.add(localController);

    const promise = (async () => {
      if (effectiveSignal?.aborted || !(await verifyLiveEnabled())) return null;
      const asset = await bingWallpaperProvider.downloadImage(item, effectiveSignal);
      if (effectiveSignal?.aborted || !(await verifyLiveEnabled())) return null;
      await ensureLibrary();
      const result = await wallpaperAssets.setOnlineWallpaperAsset(item.id, asset);
      if (result?.state) applyLibrary(result.state);
      return asset;
    })().finally(() => {
      inflightDownloads.delete(item.id);
      if (localController) activeAbortControllers.delete(localController);
    });
    inflightDownloads.set(item.id, promise);
    return promise;
  }

  async function downloadMissingQueue(queue, { activeOnly = false, manual = false, controller } = {}) {
    let hadFailure = false;
    for (const item of queue) {
      if (!item?.id) continue;
      if (controller.signal.aborted || !(await verifyLiveEnabled())) break;
      if (!manual && settings.bingAutoDaily === false) {
        if (!activeOnly || !isBingWallpaperActive()) break;
      }
      if (!manual && !activeOnly) {
        const backoff = readResumeBackoff();
        const now = Date.now();
        if (isNetworkBackedOff(backoff, now)) break;
        if (isItemBackedOff(backoff, item.id, now)) continue;
      }
      try {
        const asset = await downloadAndStoreItem(item, controller.signal);
        if (asset) clearItemBackoff(item.id);
      } catch (error) {
        if (error?.name === 'AbortError' || controller.signal.aborted) break;
        hadFailure = true;
        if (!activeOnly) {
          if (isConnectivityError(error)) {
            recordNetworkBackoff();
            break;
          }
          recordItemBackoff(item.id);
        }
      }
    }
    return { hadFailure };
  }

  async function runBingSyncOrResume({
    manual = false,
    activeOnly = false,
    expectedSelectionVersion,
    expectedActiveBingDateKey,
  } = {}) {
    if (!manual && (syncingFeed || queuedAutoSync || pendingManualPromise)) return false;
    if (!savedBingEnabled().enabled) return false;
    const prePerm = await bingWallpaperProvider.hasPermission();
    hasGrantedPermission = prePerm;
    if (!prePerm) {
      if (manual) showToast(t('toast.bingPermissionDenied'), { isError: true });
      syncUI();
      return false;
    }

    if (manual) clearResumeBackoff();

    if (!manual) queuedAutoSync = true;
    syncUI();
    try {
      return await withBingDownloadLock(async () => {
        if (syncingFeed) return false;
        if (!savedBingEnabled().enabled) {
          hasGrantedPermission = false;
          syncUI();
          return false;
        }
        const hasPerm = await bingWallpaperProvider.hasPermission();
        hasGrantedPermission = hasPerm;
        if (!hasPerm) {
          if (manual) showToast(t('toast.bingPermissionDenied'), { isError: true });
          syncUI();
          return false;
        }

        try {
          await ensureLibrary();
          const latest = await wallpaperAssets.getLibrary?.();
          if (latest) applyLibrary(latest);
        } catch (error) {
          console.error('Failed to read Bing wallpaper storage', error);
          if (manual) showToast(t('error.wallpaperStorageUnavailable'), { isError: true });
          return false;
        }
        if (!(await verifyLiveEnabled())) return false;

        const today = getLocalDateKey();
        const currentItems = Array.isArray(settings.onlineWallpapers) ? settings.onlineWallpapers : [];
        const currentActiveMeta = currentItems.find((item) => item.dateKey === settings.activeBingDateKey)
          || currentItems[0];
        const autoDaily = settings.bingAutoDaily !== false;
        const bingActive = isBingWallpaperActive();
        const activeNeedsData = bingActive && (!currentActiveMeta || !currentActiveMeta.hasData);

        let needFetchFeed = false;
        let effectiveActiveOnly = Boolean(activeOnly);

        if (manual) {
          needFetchFeed = true;
        } else if (autoDaily) {
          effectiveActiveOnly = false;
          needFetchFeed = settings.bingLastSyncDate !== today || currentItems.length === 0;
        } else {
          // Strict compliance boundary: when bingAutoDaily === false, only fetch the currently displayed Bing wallpaper.
          if (!activeNeedsData) return false;
          effectiveActiveOnly = true;
          needFetchFeed = !currentActiveMeta || !currentActiveMeta.imageUrl;
        }

        const now = Date.now();
        const backoff = readResumeBackoff();

        if (!manual && !effectiveActiveOnly) {
          if (needFetchFeed && isFeedBackedOff(backoff, now)) return false;
          if (!needFetchFeed && isNetworkBackedOff(backoff, now)) return false;
        }

        if (!needFetchFeed) {
          pruneItemBackoffs(new Set(currentItems.map((item) => item.id)));
          let queue;
          if (effectiveActiveOnly) {
            queue = bingActive && currentActiveMeta && !currentActiveMeta.hasData ? [currentActiveMeta] : [];
          } else {
            const missing = currentItems.filter((item) => !item.hasData);
            const ordered = bingActive && currentActiveMeta && !currentActiveMeta.hasData
              ? [currentActiveMeta, ...missing.filter((item) => item.id !== currentActiveMeta.id)]
              : missing;
            queue = ordered.filter((item) => !isItemBackedOff(backoff, item.id, now));
          }

          if (queue.length === 0) {
            if (currentItems.length > 0 && currentItems.every((item) => item.hasData)) {
              clearResumeBackoff();
            }
            return currentItems.length > 0 && currentItems.every((item) => item.hasData);
          }

          syncingFeed = true;
          const controller = new AbortController();
          activeAbortControllers.add(controller);
          syncUI();

          try {
            const { hadFailure } = await downloadMissingQueue(queue, {
              activeOnly: effectiveActiveOnly,
              manual: false,
              controller,
            });
            const latestItems = Array.isArray(settings.onlineWallpapers) ? settings.onlineWallpapers : [];
            if (!controller.signal.aborted && latestItems.length > 0 && latestItems.every((item) => item.hasData)) {
              clearResumeBackoff();
            }
            return !hadFailure;
          } finally {
            activeAbortControllers.delete(controller);
            syncingFeed = false;
            syncUI();
          }
        }

        syncingFeed = true;
        const controller = new AbortController();
        activeAbortControllers.add(controller);
        syncUI();

        const baseSelectionVersion = expectedSelectionVersion !== undefined
          ? expectedSelectionVersion
          : (Number.isInteger(settings.bingSelectionVersion) ? settings.bingSelectionVersion : undefined);
        const baseActiveBingDateKey = expectedActiveBingDateKey !== undefined
          ? expectedActiveBingDateKey
          : (typeof settings.activeBingDateKey === 'string' ? settings.activeBingDateKey : undefined);

        try {
          const fetchedItems = await bingWallpaperProvider.fetchFeed(currentLang(), controller.signal);
          if (controller.signal.aborted || !(await verifyLiveEnabled())) return false;
          clearFeedBackoff();

          const todayKey = fetchedItems[0]?.dateKey || getLocalDateKey();
          const upsertResult = await updateLibrary(() => wallpaperAssets.upsertOnlineWallpapers(fetchedItems, {
            syncDate: getLocalDateKey(),
            activateTodayIfViewingBing: true,
            todayDateKey: todayKey,
            manual,
            expectedSelectionVersion: baseSelectionVersion,
            expectedActiveBingDateKey: baseActiveBingDateKey,
          }), false);
          if (!upsertResult?.state || controller.signal.aborted) {
            if (!upsertResult?.state && manual && !controller.signal.aborted) {
              showToast(t('error.wallpaperStorageUnavailable'), { isError: true });
            }
            return false;
          }

          const storedItems = Array.isArray(upsertResult.state.onlineWallpapers)
            ? upsertResult.state.onlineWallpapers
            : [];
          pruneItemBackoffs(new Set(storedItems.map((item) => item.id)));

          // Re-evaluate compliance boundaries against the latest persisted state after awaiting the feed.
          const liveAutoDaily = settings.bingAutoDaily !== false;
          const liveBingActive = isBingWallpaperActive();
          const liveActiveOnly = Boolean(activeOnly) || (!manual && !liveAutoDaily);

          if (!manual && liveActiveOnly && !liveBingActive) {
            return true;
          }

          const targetDateKey = settings.activeBingDateKey || todayKey;
          const targetMeta = storedItems.find((w) => w.dateKey === targetDateKey) || storedItems[0];

          let targetFailed = false;
          let networkBroken = false;
          if (targetMeta && !targetMeta.hasData) {
            if (!liveActiveOnly || liveBingActive) {
              try {
                const asset = await downloadAndStoreItem(targetMeta, controller.signal);
                if (asset) clearItemBackoff(targetMeta.id);
              } catch (error) {
                if (error?.name === 'AbortError' || controller.signal.aborted) return false;
                targetFailed = true;
                if (isConnectivityError(error)) {
                  networkBroken = true;
                  if (!liveActiveOnly) recordNetworkBackoff();
                } else if (!liveActiveOnly) {
                  recordItemBackoff(targetMeta.id);
                }
              }
            }
          }

          if (manual) {
            if (targetFailed) showToast(t('toast.bingSyncFailed'), { isError: true });
            else showToast(t('toast.bingSyncSuccess'));
          }

          // Strict compliance boundary: never prefetch non-active wallpapers in background when bingAutoDaily is off.
          if (networkBroken || liveActiveOnly || (!manual && settings.bingAutoDaily === false)) {
            return !targetFailed;
          }

          const latestItems = Array.isArray(settings.onlineWallpapers) ? settings.onlineWallpapers : [];
          const remaining = latestItems.filter((w) => !w.hasData && w.id !== targetMeta?.id);
          await downloadMissingQueue(remaining, {
            activeOnly: false,
            manual,
            controller,
          });

          const finalItems = Array.isArray(settings.onlineWallpapers) ? settings.onlineWallpapers : [];
          if (!controller.signal.aborted && finalItems.length > 0 && finalItems.every((item) => item.hasData)) {
            clearResumeBackoff();
          }
          return !targetFailed;
        } catch (error) {
          if (error?.name !== 'AbortError' && !controller.signal.aborted) {
            if (manual) showToast(t('toast.bingSyncFailed'), { isError: true });
            else recordFeedBackoff(isConnectivityError(error));
          }
          return false;
        } finally {
          activeAbortControllers.delete(controller);
          syncingFeed = false;
          syncUI();
        }
      });
    } catch (error) {
      console.error('Bing sync failed', error);
      if (manual) showToast(t('error.wallpaperStorageUnavailable'), { isError: true });
      return false;
    } finally {
      if (!manual) queuedAutoSync = false;
      syncUI();
    }
  }

  function syncBingFeed(options = {}) {
    if (options.manual) {
      if (pendingManualPromise) return pendingManualPromise;
      const expectedSelectionVersion = Number.isInteger(settings.bingSelectionVersion)
        ? settings.bingSelectionVersion
        : undefined;
      const expectedActiveBingDateKey = typeof settings.activeBingDateKey === 'string'
        ? settings.activeBingDateKey
        : undefined;
      const task = runBingSyncOrResume({
        ...options,
        manual: true,
        expectedSelectionVersion,
        expectedActiveBingDateKey,
      }).finally(() => {
        if (pendingManualPromise === task) pendingManualPromise = null;
        syncUI();
      });
      pendingManualPromise = task;
      syncUI();
      return task;
    }
    return runBingSyncOrResume(options);
  }

  async function refreshAvailability() {
    const checkId = ++availabilityCheckId;
    const { enabled } = savedBingEnabled();
    if (!enabled) {
      abortActiveSync();
    }
    const perm = !isChromeStore || await bingWallpaperProvider.hasPermission();
    if (checkId !== availabilityCheckId) return;
    hasGrantedPermission = perm;
    const effective = enabled && perm;

    if (!effective) {
      abortActiveSync();
    }
    try {
      await ensureLibrary();
      const needsResetSource = !effective && settings.wallpaperSource === 'bing';
      if (settings.bingEnabled !== effective || needsResetSource) {
        const patch = { bingEnabled: effective };
        if (needsResetSource) patch.wallpaperSource = 'local';
        await updateLibrary(() => wallpaperAssets.setBingConfig(patch), false);
      }
    } catch (_) {}
    syncUI();
  }

  async function setBingEnabled(turningOn) {
    if (permissionRequestPending || disablingBing) return;
    try {
      if (!isChromeStore) {
        preferences.write('bingEnabled', turningOn);
        if (!turningOn) {
          abortActiveSync();
          broadcastBingDisabled();
        }
        await ensureLibrary();
        const patch = {
          bingEnabled: turningOn,
          wallpaperSource: turningOn ? 'bing' : (settings.wallpaperSource === 'bing' ? 'local' : settings.wallpaperSource),
        };
        if (turningOn) {
          patch.bgMode = 'wallpaper';
        } else if (settings.wallpaperSource === 'bing' && settings.wallpapers.length === 0) {
          patch.bgMode = 'color';
        }
        await updateLibrary(() => wallpaperAssets.setBingConfig(patch), false);
        if (turningOn) {
          await syncBingFeed({ manual: true });
        } else {
          abortActiveSync();
          onSyncUI();
        }
        return;
      }

      if (!turningOn) {
        disablingBing = true;
        abortActiveSync();
        syncUI();
        await withBingPermissionLock(async () => {
          preferences.write('bingEnabled', false);
          broadcastBingDisabled();
          await bingWallpaperProvider.revokePermission();
        });
        hasGrantedPermission = false;
        await ensureLibrary();
        const patch = {
          bingEnabled: false,
          wallpaperSource: settings.wallpaperSource === 'bing' ? 'local' : settings.wallpaperSource,
        };
        if (settings.wallpaperSource === 'bing' && settings.wallpapers.length === 0) {
          patch.bgMode = 'color';
        }
        await updateLibrary(() => wallpaperAssets.setBingConfig(patch), false);
        onSyncUI();
        return;
      }

      const { version } = savedBingEnabled();
      if (version === null) return;
      permissionRequestPending = true;
      syncUI();
      const granted = await bingWallpaperProvider.requestPermission();
      let committedEnable = false;
      if (granted) {
        await withBingPermissionLock(async () => {
          const current = savedBingEnabled();
          if (current.version === version) {
            try {
              preferences.write('bingEnabled', true);
              committedEnable = true;
            } catch (writeErr) {
              broadcastBingDisabled();
              await bingWallpaperProvider.revokePermission().catch(() => {});
              throw writeErr;
            }
          } else if (!current.enabled) {
            broadcastBingDisabled();
            await bingWallpaperProvider.revokePermission();
          }
        });
      }
      if (!granted) {
        showToast(t('toast.bingPermissionDenied'), { isError: true });
      }
      hasGrantedPermission = committedEnable && await bingWallpaperProvider.hasPermission();
      if (committedEnable && hasGrantedPermission) {
        await ensureLibrary();
        await updateLibrary(() => wallpaperAssets.setBingConfig({
          bingEnabled: true,
          wallpaperSource: 'bing',
          bgMode: 'wallpaper',
        }), false);
        permissionRequestPending = false;
        syncUI();
        await syncBingFeed({ manual: true });
      }
    } catch (error) {
      console.error('Failed to update Bing wallpaper setting', error);
      showToast(t('error.settingsSaveFailed'), { isError: true });
    } finally {
      permissionRequestPending = false;
      disablingBing = false;
      await refreshAvailability();
    }
  }

  async function activateBingItem(item) {
    if (!item || !isEffectivelyEnabled()) return;
    await updateLibrary(() => wallpaperAssets.setBingConfig({
      bingEnabled: true,
      wallpaperSource: 'bing',
      bgMode: 'wallpaper',
      activeBingDateKey: item.dateKey,
    }));
    onSyncUI();
    if (!item.hasData) {
      clearItemBackoff(item.id);
      try {
        await downloadAndStoreItem(item);
      } catch (_) {
        showToast(t('toast.bingSyncFailed'), { isError: true });
      }
    }
  }

  async function handleSaveToLocal(item, triggerBtn) {
    if (!item) return;
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      await ensureLibrary();
      if (!item.hasData) {
        await downloadAndStoreItem(item);
      }
      const res = await wallpaperAssets.saveOnlineToLocal(item.id);
      if (res?.state) applyLibrary(res.state);
      if (res?.duplicate) {
        showToast(t('toast.bingAlreadyInLocal'));
      } else if (res?.added) {
        if (triggerBtn) {
          triggerBtn.classList.remove('is-just-saved');
          void triggerBtn.offsetWidth;
          triggerBtn.classList.add('is-just-saved');
          triggerBtn.addEventListener('animationend', () => {
            triggerBtn.classList.remove('is-just-saved');
          }, { once: true });
        }
        showToast(t('toast.bingSavedToLocal'));
      } else {
        showToast(t('toast.bingSaveFailed'), { isError: true });
      }
    } catch (_) {
      showToast(t('toast.bingSaveFailed'), { isError: true });
    } finally {
      syncUI();
    }
  }

  function updateBingCard(card, item) {
    const isActive = settings.wallpaperSource === 'bing' && settings.activeBingDateKey === item.dateKey;
    const isSaved = settings.wallpapers.some((w) => w.sourcePath === item.id);
    card.classList.toggle('active', isActive);

    const mainBtn = card.querySelector('.wallpaper-thumb-main');
    if (mainBtn) {
      mainBtn.setAttribute('aria-pressed', String(isActive));
      mainBtn.setAttribute('aria-label', t('bing.use', { title: item.title || item.dateKey }));
      const hoverTitle = item.copyright || item.title || '';
      if (hoverTitle) mainBtn.title = hoverTitle;
      else mainBtn.removeAttribute('title');
    }

    const img = card.querySelector('img');
    const visual = card.querySelector('.bing-thumb-visual');
    if (img) {
      bindBingThumbFadeIn(img);
      const cached = wallpaperAssets.getCachedThumbnail(item.id);
      const src = resolveBingThumbnailSrc(item.id, cached);
      if (src) {
        thumbnailObserver.unobserve(img);
        if (img.getAttribute('src') !== src) img.src = src;
        if (img.complete && img.naturalWidth > 0) img.classList.add('is-loaded');
        visual?.classList.remove('is-placeholder');
      } else if (item.hasData) {
        thumbnailObserver.observe(img);
      } else {
        visual?.classList.add('is-placeholder');
      }
    }

    const titleEl = card.querySelector('.bing-thumb-title');
    if (titleEl) titleEl.textContent = item.title || item.dateKey;

    const dateEl = card.querySelector('.bing-thumb-date');
    if (dateEl) dateEl.textContent = formatDateLabel(item.dateKey);

    const saveBtn = card.querySelector('.bing-save-btn');
    if (saveBtn) {
      const saveLabel = t(isSaved ? 'bing.savedLocal' : 'bing.saveToLocal');
      saveBtn.classList.toggle('saved', isSaved);
      saveBtn.setAttribute('aria-pressed', String(isSaved));
      saveBtn.setAttribute('aria-label', saveLabel);
      saveBtn.title = saveLabel;
      saveBtn.disabled = false;
    }
  }

  function createBingSaveIcon() {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute(
      'd',
      'M12 3.2l2.68 5.43 5.99.87-4.33 4.22 1.02 5.96L12 16.86l-5.36 2.82 1.02-5.96L3.33 9.5l5.99-.87L12 3.2z',
    );
    svg.appendChild(path);
    return svg;
  }

  function createBingCard(item) {
    const card = document.createElement('div');
    card.className = 'wallpaper-thumb bing-thumb';
    card.dataset.id = item.id;
    card.dataset.dateKey = item.dateKey;
    card.setAttribute('role', 'listitem');

    const mainBtn = document.createElement('button');
    mainBtn.className = 'wallpaper-thumb-main';
    mainBtn.type = 'button';
    mainBtn.dataset.bingAction = 'activate';

    const visual = document.createElement('span');
    visual.className = 'wallpaper-thumb-visual bing-thumb-visual is-placeholder';

    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.dataset.bingId = item.id;

    const meta = document.createElement('span');
    meta.className = 'bing-thumb-meta';

    const titleEl = document.createElement('span');
    titleEl.className = 'wallpaper-thumb-name bing-thumb-title';
    const dateEl = document.createElement('span');
    dateEl.className = 'bing-thumb-date';

    meta.append(titleEl, dateEl);
    visual.append(img);
    mainBtn.append(visual, meta);

    const saveBtn = document.createElement('button');
    saveBtn.className = 'bing-save-btn';
    saveBtn.type = 'button';
    saveBtn.dataset.bingAction = 'save';
    saveBtn.appendChild(createBingSaveIcon());

    card.append(mainBtn, saveBtn);
    updateBingCard(card, item);
    return card;
  }

  function renderBingGallery() {
    if (!bingGallery) return;
    if (!bingPanelVisible() || !isEffectivelyEnabled()) {
      thumbnailObserver.disconnect();
      return;
    }

    const items = Array.isArray(settings.onlineWallpapers) ? settings.onlineWallpapers : [];
    if (!items.length) {
      thumbnailObserver.disconnect();
      if (!(bingGallery.children.length === 1 && bingGallery.firstElementChild?.classList.contains('wallpaper-empty'))) {
        bingGallery.innerHTML = '';
        const empty = document.createElement('div');
        empty.className = 'wallpaper-empty';
        empty.textContent = t('bing.empty');
        bingGallery.appendChild(empty);
      }
      return;
    }

    const existing = new Map();
    Array.from(bingGallery.querySelectorAll('.bing-thumb')).forEach((el) => {
      if (el.dataset.id) existing.set(el.dataset.id, el);
    });
    const validIds = new Set(items.map((item) => item.id));
    existing.forEach((el, id) => {
      if (!validIds.has(id)) {
        const img = el.querySelector('img');
        if (img) thumbnailObserver.unobserve(img);
        revokeBingThumbnailUrl(id);
        el.remove();
        existing.delete(id);
      }
    });
    for (const id of Array.from(bingThumbnailObjectUrls.keys())) {
      if (!validIds.has(id)) revokeBingThumbnailUrl(id);
    }
    Array.from(bingGallery.children).forEach((child) => {
      if (!child.classList.contains('bing-thumb')) child.remove();
    });

    items.forEach((item, index) => {
      let card = existing.get(item.id);
      if (card) {
        updateBingCard(card, item);
      } else {
        card = createBingCard(item);
      }
      const atPosition = bingGallery.children[index];
      if (atPosition !== card) {
        bingGallery.insertBefore(card, atPosition || null);
      }
    });
  }

  function syncUI() {
    const enabled = isEffectivelyEnabled();
    const busy = permissionRequestPending || disablingBing;

    if (bingPermissionDesc) {
      bingPermissionDesc.textContent = t(isChromeStore ? 'bing.permissionDescChrome' : 'bing.permissionDescGeneric');
    }
    if (bingEnableToggle) {
      bingEnableToggle.checked = enabled;
      bingEnableToggle.disabled = busy;
    }
    if (bingDisabledCard) bingDisabledCard.hidden = enabled;
    if (bingEnabledOptions) bingEnabledOptions.hidden = !enabled;
    if (bingEnabledControls) bingEnabledControls.hidden = !enabled;
    if (bingAutoDailyToggle) bingAutoDailyToggle.checked = settings.bingAutoDaily !== false;
    if (bingAttributionToggle) bingAttributionToggle.checked = settings.showWallpaperAttribution === true;
    if (bingStatusText) {
      const items = Array.isArray(settings.onlineWallpapers) ? settings.onlineWallpapers : [];
      const count = items.length;
      const cached = items.filter((item) => item?.hasData).length;
      bingStatusText.textContent = count > 0 && cached < count
        ? t('bing.cachingCount', { count, cached })
        : t('bing.recentCount', { count });
    }
    const refreshing = isRefreshBusy();
    if (bingRefreshBtn) {
      bingRefreshBtn.disabled = !enabled || refreshing || busy;
      bingRefreshBtn.textContent = t(refreshing ? 'settings.bingRefreshing' : 'settings.bingRefresh');
    }
    renderBingGallery();
  }

  async function maybeAutoSyncOnStartup() {
    try {
      if (syncingFeed || queuedAutoSync || pendingManualPromise) return;
      if (!savedBingEnabled().enabled) return;
      const perm = !isChromeStore || await bingWallpaperProvider.hasPermission();
      hasGrantedPermission = perm;
      if (!perm) {
        await refreshAvailability();
        return;
      }

      const today = getLocalDateKey();
      const items = Array.isArray(settings.onlineWallpapers) ? settings.onlineWallpapers : [];
      const activeMeta = items.find((item) => item.dateKey === settings.activeBingDateKey) || items[0];
      const autoDaily = settings.bingAutoDaily !== false;
      const bingActive = isBingWallpaperActive();
      const activeNeedsData = bingActive && (!activeMeta || !activeMeta.hasData);

      if (autoDaily) {
        const backoff = readResumeBackoff();
        const now = Date.now();
        if (settings.bingLastSyncDate !== today || items.length === 0) {
          if (isFeedBackedOff(backoff, now)) return;
          await runBingSyncOrResume({ manual: false });
          return;
        }
        const missing = items.filter((item) => !item.hasData);
        if (missing.length > 0 && !isNetworkBackedOff(backoff, now)
          && missing.some((item) => !isItemBackedOff(backoff, item.id, now))) {
          await runBingSyncOrResume({
            manual: false,
            activeOnly: false,
          });
        }
        return;
      }

      // Strict compliance boundary: when bingAutoDaily === false, never fetch unless Bing wallpaper is actively displayed.
      if (activeNeedsData) {
        await runBingSyncOrResume({
          manual: false,
          activeOnly: true,
        });
      }
    } catch (error) {
      console.error('Bing startup auto-sync failed', error);
    }
  }

  if (bingEnableToggle) {
    bingEnableToggle.addEventListener('change', () => {
      setBingEnabled(bingEnableToggle.checked);
    });
  }

  if (bingAutoDailyToggle) {
    bingAutoDailyToggle.addEventListener('change', () => {
      updateLibrary(() => wallpaperAssets.setBingConfig({ bingAutoDaily: bingAutoDailyToggle.checked }));
    });
  }

  if (bingAttributionToggle) {
    bingAttributionToggle.addEventListener('change', () => {
      updateLibrary(() => wallpaperAssets.setBingConfig({
        showWallpaperAttribution: bingAttributionToggle.checked,
      }));
    });
  }

  if (bingRefreshBtn) {
    bingRefreshBtn.addEventListener('click', () => {
      syncBingFeed({ manual: true });
    });
  }

  if (bingGallery) {
    bingGallery.addEventListener('click', (event) => {
      const card = event.target.closest('.bing-thumb');
      const action = event.target.closest('[data-bing-action]')?.dataset.bingAction;
      if (!card || !action) return;
      const item = settings.onlineWallpapers?.find((entry) => entry.id === card.dataset.id);
      if (!item) return;
      if (action === 'activate') {
        activateBingItem(item);
      } else if (action === 'save') {
        handleSaveToLocal(item, event.target.closest('.bing-save-btn'));
      }
    });
  }

  preferences.subscribe((field) => {
    if (field === 'bingEnabled' || field === null) refreshAvailability();
  });

  controlChannel?.addEventListener('message', (event) => {
    if (event?.data?.type === 'disable') {
      if (isChromeStore) hasGrantedPermission = false;
      abortActiveSync();
      refreshAvailability();
    }
  });

  if (permissionApi?.onAdded?.addListener) {
    permissionApi.onAdded.addListener((perms) => {
      if (!perms?.origins || perms.origins.includes(BING_HOST_PATTERN)) refreshAvailability();
    });
  }
  if (permissionApi?.onRemoved?.addListener) {
    permissionApi.onRemoved.addListener((perms) => {
      if (!perms?.origins || perms.origins.includes(BING_HOST_PATTERN)) {
        hasGrantedPermission = false;
        abortActiveSync();
        refreshAvailability();
      }
    });
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', (event) => {
      if (!event.persisted) {
        abortActiveSync();
        revokeAllBingThumbnailUrls();
        try { controlChannel?.close(); } catch (_) {}
      }
    });
  }

  return {
    syncUI,
    renderBingGallery,
    maybeAutoSyncOnStartup,
    refreshAvailability,
  };
}
