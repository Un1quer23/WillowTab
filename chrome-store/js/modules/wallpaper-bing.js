import {
  enableRadioKeyboard,
  syncContainerSegmentedIndicators,
  syncRadioOptions,
} from './modal.js';
import { formatNextSwitchTime, syncWallpaperSource } from './wallpaper-controls.js';
import { showToast } from './toast.js';
import {
  BING_HOST_PATTERN,
  BING_HOST_PATTERNS,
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

function shouldPauseDownloads(error) {
  if (!error) return false;
  if (error.isNetworkError === true || error.status === 429) return true;
  if (error.isItemError === true || Number.isInteger(error.status)) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (error.name === 'TypeError') return true;
  return /\b(network|offline|failed to fetch|load failed|internet|dns|timeout|econn|enotfound)\b/i.test(
    String(error.message || ''),
  );
}

function makeAbortError() {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

export function initWallpaperBing({
  settings,
  t,
  ensureLibrary,
  applyLibrary,
  updateLibrary,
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
  const disabledSource = document.getElementById('bing-disabled-source');
  const bingSourceBar = document.getElementById('bing-source-bar');
  const bingSourceBarText = document.getElementById('bing-source-bar-text');
  const bingSourceStatus = document.getElementById('bing-source-status');
  const bingUseSourceBtn = document.getElementById('bing-use-source-btn');
  const bingSwitchModeOptions = document.getElementById('bing-switch-mode-options');
  const bingDailyStatusRow = document.getElementById('bing-daily-status-row');
  const bingDailyOverrideText = document.getElementById('bing-daily-override-text');
  const bingRestoreTodayBtn = document.getElementById('bing-restore-today-btn');
  const bingTimedOptions = document.getElementById('bing-timed-options');
  const bingRotationIntervalOptions = document.getElementById('bing-rotation-interval-options');
  const bingRotationOrderOptions = document.getElementById('bing-rotation-order-options');
  const bingAutoReplenishToggle = document.getElementById('bing-auto-replenish-toggle');
  const bingRotationStatus = document.getElementById('bing-rotation-status');
  const bingAttributionToggle = document.getElementById('bing-attribution-toggle');
  const bingStatusText = document.getElementById('bing-status-text');
  const bingRefreshBtn = document.getElementById('bing-refresh-btn');
  const bingGallery = document.getElementById('bing-gallery');

  let permissionRequestPending = false;
  let disablingBing = false;
  let updatingBingEnabled = false;
  let syncingFeed = false;
  let queuedAutoSync = false;
  let pendingManualPromise = null;
  let hasGrantedPermission = !isChromeStore;
  let availabilityCheckId = 0;
  let activePickToken = 0;
  let pendingPickVersion = null;
  let autoSyncGeneration = 0;
  let memoryBackoffState = createEmptyBackoffState();
  const activeAutoAbortControllers = new Set();
  const activeManualAbortControllers = new Set();
  const activePickAbortControllers = new Set();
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

  function backoffActive(bucket, now) {
    const remaining = (bucket?.until || 0) - now;
    return remaining > 0 && remaining <= BING_RESUME_BACKOFF_MAX_MS;
  }

  function isNetworkBackedOff(state, now = Date.now()) {
    return backoffActive(state.network, now);
  }

  function isFeedBackedOff(state, now = Date.now()) {
    return backoffActive(state.feed, now) || isNetworkBackedOff(state, now);
  }

  function isItemBackedOff(state, itemId, now = Date.now()) {
    return Boolean(itemId && backoffActive(state.items[itemId], now));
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

  function isBingWallpaperActive(state = settings) {
    return Boolean(state && state.bgMode === 'wallpaper' && state.wallpaperSource === 'bing' && state.bingEnabled);
  }

  function canAutoNetwork(state = settings) {
    if (!isBingWallpaperActive(state)) return false;
    if (state.bingSwitchMode === 'daily') {
      return state.bingManualOverrideDate !== getLocalDateKey();
    }
    if (state.bingSwitchMode === 'timed' && state.bingAutoReplenish === true) return true;
    return false;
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

  async function readLiveState() {
    await ensureLibrary();
    const latest = await wallpaperAssets.getLibrary?.();
    if (latest) applyLibrary(latest);
    return latest || settings;
  }

  function abortControllerSet(set) {
    for (const controller of Array.from(set)) {
      set.delete(controller);
      try { controller.abort(); } catch (_) {}
    }
  }

  function isAutoSyncStale(startAutoGen, startPickToken) {
    return document.hidden || autoSyncGeneration !== startAutoGen || activePickToken !== startPickToken;
  }

  function abortAutoSync(broadcast = false) {
    autoSyncGeneration += 1;
    abortControllerSet(activeAutoAbortControllers);
    if (broadcast) broadcastBingControl('stop-auto');
  }

  function abortPickDownloads(bumpToken = true) {
    pendingPickVersion = null;
    if (bumpToken) activePickToken += 1;
    abortControllerSet(activePickAbortControllers);
  }

  function abortAllSync() {
    autoSyncGeneration += 1;
    activePickToken += 1;
    abortControllerSet(activeAutoAbortControllers);
    abortControllerSet(activeManualAbortControllers);
    abortControllerSet(activePickAbortControllers);
    for (const entry of Array.from(inflightDownloads.values())) {
      try { entry.controller.abort(); } catch (_) {}
    }
  }

  function broadcastBingControl(type) {
    try {
      controlChannel?.postMessage({ type });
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

  function downloadAndStoreItem(item, callerSignal) {
    if (!item?.id) return Promise.resolve(null);
    if (callerSignal?.aborted) return Promise.reject(makeAbortError());

    let entry = inflightDownloads.get(item.id);
    if (!entry || entry.controller.signal.aborted) {
      const sharedController = new AbortController();
      const activeWaiters = new Set();
      const promise = (async () => {
        if (sharedController.signal.aborted || !(await verifyLiveEnabled())) return null;
        const asset = await bingWallpaperProvider.downloadImage(item, sharedController.signal, { lang: currentLang() });
        if (sharedController.signal.aborted || !(await verifyLiveEnabled())) return null;
        await ensureLibrary();
        if (sharedController.signal.aborted) return null;
        const result = await wallpaperAssets.setOnlineWallpaperAsset(item.id, asset);
        if (result?.state) applyLibrary(result.state);
        return asset;
      })().finally(() => {
        if (inflightDownloads.get(item.id)?.promise === promise) {
          inflightDownloads.delete(item.id);
        }
      });
      // Prevent unhandled rejection if every caller aborts before the shared download rejects.
      promise.catch(() => {});
      entry = { promise, controller: sharedController, activeWaiters };
      inflightDownloads.set(item.id, entry);
    }

    const waiter = {};
    entry.activeWaiters.add(waiter);

    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        entry.activeWaiters.delete(waiter);
        if (callerSignal) callerSignal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        if (entry.activeWaiters.size === 0) {
          try { entry.controller.abort(); } catch (_) {}
        }
        reject(makeAbortError());
      };
      if (callerSignal) {
        if (callerSignal.aborted) {
          onAbort();
          return;
        }
        callerSignal.addEventListener('abort', onAbort, { once: true });
      }
      entry.promise.then(
        (asset) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(asset);
        },
        (error) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(error);
        },
      );
    });
  }

  async function downloadMissingQueue(queue, {
    manual = false,
    userInitiated = false,
    controller,
    startAutoGen,
    startPickToken,
  } = {}) {
    let hadFailure = false;
    let networkBroken = false;
    for (const item of queue) {
      if (!item?.id) continue;
      if (
        controller.signal.aborted
        || (!manual && startAutoGen !== undefined && isAutoSyncStale(startAutoGen, startPickToken))
        || !(await verifyLiveEnabled())
      ) {
        break;
      }

      if (!manual) {
        let live;
        try {
          live = await readLiveState();
        } catch (_) {
          break;
        }
        if (
          controller.signal.aborted
          || (startAutoGen !== undefined && isAutoSyncStale(startAutoGen, startPickToken))
          || !(await verifyLiveEnabled())
          || !canAutoNetwork(live)
        ) {
          break;
        }
        if (live.onlineWallpapers?.find((w) => w.id === item.id)?.hasData) continue;
        if (!userInitiated) {
          const backoff = readResumeBackoff();
          const now = Date.now();
          if (isNetworkBackedOff(backoff, now)) break;
          if (isItemBackedOff(backoff, item.id, now)) continue;
        }
      } else if (settings.onlineWallpapers?.find((w) => w.id === item.id)?.hasData) {
        continue;
      }

      try {
        const asset = await downloadAndStoreItem(item, controller.signal);
        if (asset) clearItemBackoff(item.id);
      } catch (error) {
        if (error?.name === 'AbortError' || controller.signal.aborted) break;
        hadFailure = true;
        if (shouldPauseDownloads(error)) {
          networkBroken = true;
          if (!manual) recordNetworkBackoff();
          break;
        }
        if (!manual) recordItemBackoff(item.id);
      }
    }
    return { hadFailure, networkBroken };
  }

  async function runBingSyncOrResume({ manual = false, userInitiated = false } = {}) {
    if (!manual && (document.hidden || activePickAbortControllers.size)) {
      return false;
    }
    if (!manual && !userInitiated && (syncingFeed || queuedAutoSync || pendingManualPromise)) {
      return false;
    }
    if (!savedBingEnabled().enabled) return false;
    const startAutoGen = autoSyncGeneration;
    const startPickToken = activePickToken;
    const prePerm = await bingWallpaperProvider.hasPermission();
    hasGrantedPermission = prePerm;
    if (!prePerm) {
      if (manual) showToast(t('toast.bingPermissionDenied'), { isError: true });
      syncUI();
      return false;
    }

    if (manual || userInitiated) clearResumeBackoff();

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

        let live;
        try {
          live = await readLiveState();
        } catch (error) {
          console.error('Failed to read Bing wallpaper storage', error);
          if (manual) showToast(t('error.wallpaperStorageUnavailable'), { isError: true });
          return false;
        }
        if (!(await verifyLiveEnabled())) return false;

        const today = getLocalDateKey();

        // Manual "Refresh Gallery": updates gallery feed & cache ONLY, never changes wallpaper or timer.
        if (manual) {
          const controller = new AbortController();
          activeManualAbortControllers.add(controller);
          syncingFeed = true;
          syncUI();
          try {
            const fetchedItems = await bingWallpaperProvider.fetchFeed(currentLang(), controller.signal);
            if (controller.signal.aborted || !(await verifyLiveEnabled())) return false;
            clearFeedBackoff();

            const upsertResult = await updateLibrary(
              () => wallpaperAssets.upsertOnlineWallpapers(fetchedItems, { syncDate: today }),
              false,
            );
            if (!upsertResult?.state || controller.signal.aborted) {
              if (!upsertResult?.state && !controller.signal.aborted) {
                showToast(t('error.wallpaperStorageUnavailable'), { isError: true });
              }
              return false;
            }

            const storedItems = Array.isArray(upsertResult.state.onlineWallpapers)
              ? upsertResult.state.onlineWallpapers
              : [];
            pruneItemBackoffs(new Set(storedItems.map((item) => item.id)));

            const activeKey = upsertResult.state.activeBingDateKey;
            const missing = storedItems.filter((item) => !item.hasData);
            const activeMissing = activeKey ? missing.find((item) => item.dateKey === activeKey) : null;
            const orderedQueue = activeMissing
              ? [activeMissing, ...missing.filter((item) => item.id !== activeMissing.id)]
              : missing;

            const { hadFailure, networkBroken } = await downloadMissingQueue(orderedQueue, {
              manual: true,
              userInitiated: true,
              controller,
            });
            if (controller.signal.aborted || !(await verifyLiveEnabled())) return false;

            const finalState = await readLiveState().catch(() => settings);
            const finalItems = Array.isArray(finalState.onlineWallpapers) ? finalState.onlineWallpapers : [];
            const activeItem = activeKey ? finalItems.find((item) => item.dateKey === activeKey) : null;
            const failedAll = networkBroken || (activeMissing && !activeItem?.hasData) || (orderedQueue.length > 0 && hadFailure && finalItems.every((w) => !w.hasData));
            if (failedAll) {
              showToast(t('toast.bingSyncFailed'), { isError: true });
              return false;
            }
            if (finalItems.length > 0 && finalItems.every((item) => item.hasData)) {
              clearResumeBackoff();
            }
            showToast(t('toast.bingSyncSuccess'));
            return true;
          } catch (error) {
            if (error?.name !== 'AbortError' && !controller.signal.aborted) {
              showToast(t('toast.bingSyncFailed'), { isError: true });
            }
            return false;
          } finally {
            activeManualAbortControllers.delete(controller);
            syncingFeed = false;
          }
        }

        // Automatic / user-triggered Daily Apply or Timed Auto-Replenish
        if (isAutoSyncStale(startAutoGen, startPickToken)) return false;
        if (!canAutoNetwork(live)) return false;

        const baseSelectionVersion = Number.isInteger(live.bingSelectionVersion)
          ? live.bingSelectionVersion
          : undefined;
        const currentItems = Array.isArray(live.onlineWallpapers) ? live.onlineWallpapers : [];
        const needFeed = live.bingLastSyncDate !== today || currentItems.length === 0;
        const now = Date.now();
        const backoff = readResumeBackoff();

        if (!userInitiated) {
          if (needFeed && isFeedBackedOff(backoff, now)) return false;
          if (!needFeed && isNetworkBackedOff(backoff, now)) return false;
        }

        const needsDailyApply = live.bingSwitchMode === 'daily'
          && (live.bingDailyAppliedDate !== today
            || !currentItems.find((item) => item.dateKey === live.activeBingDateKey && item.hasData));
        const latestItemForCheck = currentItems[0] || null;
        const canAttemptDailyApply = needsDailyApply && Boolean(
          latestItemForCheck && (
            latestItemForCheck.hasData
            || userInitiated
            || (!isNetworkBackedOff(backoff, now) && !isItemBackedOff(backoff, latestItemForCheck.id, now))
          ),
        );
        const missingItems = currentItems.filter((item) => !item.hasData);
        const downloadableMissing = userInitiated
          ? missingItems
          : missingItems.filter((item) => !isItemBackedOff(backoff, item.id, now));

        if (!needFeed && !canAttemptDailyApply && downloadableMissing.length === 0) {
          const complete = currentItems.length > 0 && !missingItems.length;
          if (complete) clearResumeBackoff();
          return complete;
        }

        const controller = new AbortController();
        activeAutoAbortControllers.add(controller);
        syncingFeed = true;
        syncUI();

        try {
          if (needFeed) {
            const fetchedItems = await bingWallpaperProvider.fetchFeed(currentLang(), controller.signal);
            if (controller.signal.aborted || isAutoSyncStale(startAutoGen, startPickToken) || !(await verifyLiveEnabled())) {
              return false;
            }
            clearFeedBackoff();

            const upsertResult = await updateLibrary(
              () => wallpaperAssets.upsertOnlineWallpapers(fetchedItems, { syncDate: today }),
              false,
            );
            if (!upsertResult?.state || controller.signal.aborted || isAutoSyncStale(startAutoGen, startPickToken)) {
              return false;
            }

            const storedItems = Array.isArray(upsertResult.state.onlineWallpapers)
              ? upsertResult.state.onlineWallpapers
              : [];
            pruneItemBackoffs(new Set(storedItems.map((item) => item.id)));

            // Checkpoint 2: re-read latest state after awaiting feed before any image download.
            live = await readLiveState();
            if (
              controller.signal.aborted
              || isAutoSyncStale(startAutoGen, startPickToken)
              || !(await verifyLiveEnabled())
              || !canAutoNetwork(live)
            ) {
              return false;
            }
          }

          let networkBroken = false;
          let hadFailure = false;

          if (live.bingSwitchMode === 'daily') {
            if (live.bingManualOverrideDate === today) return false;

            const items = Array.isArray(live.onlineWallpapers) ? live.onlineWallpapers : [];
            const hasCurrentValid = Boolean(items.find((w) => w.dateKey === live.activeBingDateKey && w.hasData));
            const stillNeedsDaily = live.bingDailyAppliedDate !== today || !hasCurrentValid;

            if (stillNeedsDaily && items.length > 0) {
              const latestItem = items[0];
              if (!latestItem.hasData) {
                // Checkpoint 3: re-read state immediately before downloading latest image.
                const preDownload = await readLiveState();
                if (
                  controller.signal.aborted
                  || isAutoSyncStale(startAutoGen, startPickToken)
                  || !(await verifyLiveEnabled())
                  || !canAutoNetwork(preDownload)
                  || preDownload.bingSwitchMode !== 'daily'
                  || preDownload.bingManualOverrideDate === today
                  || (baseSelectionVersion !== undefined && preDownload.bingSelectionVersion !== baseSelectionVersion)
                ) {
                  return false;
                }
                const liveBackoff = readResumeBackoff();
                if (userInitiated || (!isNetworkBackedOff(liveBackoff, Date.now()) && !isItemBackedOff(liveBackoff, latestItem.id, Date.now()))) {
                  try {
                    const asset = await downloadAndStoreItem(latestItem, controller.signal);
                    if (asset) clearItemBackoff(latestItem.id);
                  } catch (error) {
                    if (error?.name === 'AbortError' || controller.signal.aborted || isAutoSyncStale(startAutoGen, startPickToken)) {
                      return false;
                    }
                    hadFailure = true;
                    if (shouldPauseDownloads(error)) {
                      networkBroken = true;
                      recordNetworkBackoff();
                    } else {
                      recordItemBackoff(latestItem.id);
                    }
                  }
                }
              }

              // Checkpoint 4: commit today's latest valid image only if downloaded & decoded cleanly and user didn't change state.
              const postLatest = await readLiveState();
              if (
                controller.signal.aborted
                || isAutoSyncStale(startAutoGen, startPickToken)
                || !(await verifyLiveEnabled())
                || !canAutoNetwork(postLatest)
                || postLatest.bingSwitchMode !== 'daily'
                || postLatest.bingManualOverrideDate === today
              ) {
                return false;
              }
              const freshLatest = postLatest.onlineWallpapers?.find((w) => w.dateKey === latestItem.dateKey);
              if (freshLatest?.hasData) {
                await updateLibrary(() => wallpaperAssets.commitDailyBingWallpaper(freshLatest.dateKey, {
                  localDateKey: today,
                  now: Date.now(),
                  expectedSelectionVersion: baseSelectionVersion,
                  markApplied: true,
                }), false);
              } else if (!networkBroken && !hasCurrentValid) {
                // No valid image on screen yet (e.g. fresh install where newest item failed): find newest valid fallback.
                let fallbackCommitted = false;
                for (const candidate of (postLatest.onlineWallpapers || []).slice(1)) {
                  if (controller.signal.aborted || isAutoSyncStale(startAutoGen, startPickToken) || !(await verifyLiveEnabled())) break;
                  const cur = await readLiveState();
                  if (
                    isAutoSyncStale(startAutoGen, startPickToken)
                    || !canAutoNetwork(cur)
                    || cur.bingSwitchMode !== 'daily'
                    || cur.bingManualOverrideDate === today
                  ) {
                    break;
                  }
                  if (baseSelectionVersion !== undefined && cur.bingSelectionVersion !== baseSelectionVersion) break;

                  if (!candidate.hasData) {
                    const b = readResumeBackoff();
                    if (!userInitiated && (isNetworkBackedOff(b, Date.now()) || isItemBackedOff(b, candidate.id, Date.now()))) {
                      continue;
                    }
                    try {
                      const asset = await downloadAndStoreItem(candidate, controller.signal);
                      if (asset) clearItemBackoff(candidate.id);
                    } catch (error) {
                      if (error?.name === 'AbortError' || controller.signal.aborted || isAutoSyncStale(startAutoGen, startPickToken)) break;
                      hadFailure = true;
                      if (shouldPauseDownloads(error)) {
                        networkBroken = true;
                        recordNetworkBackoff();
                        break;
                      }
                      recordItemBackoff(candidate.id);
                      continue;
                    }
                  }
                  if (controller.signal.aborted || isAutoSyncStale(startAutoGen, startPickToken)) break;
                  const updated = await readLiveState();
                  if (updated.onlineWallpapers?.find((w) => w.dateKey === candidate.dateKey)?.hasData) {
                    await updateLibrary(() => wallpaperAssets.commitDailyBingWallpaper(candidate.dateKey, {
                      localDateKey: today,
                      now: Date.now(),
                      expectedSelectionVersion: baseSelectionVersion,
                      markApplied: false,
                    }), false);
                    fallbackCommitted = true;
                    break;
                  }
                }
                if (!fallbackCommitted && userInitiated && !controller.signal.aborted && !isAutoSyncStale(startAutoGen, startPickToken)) {
                  showToast(t('toast.bingSyncFailed'), { isError: true });
                }
              } else if (userInitiated && !controller.signal.aborted && !isAutoSyncStale(startAutoGen, startPickToken)) {
                showToast(t('toast.bingSyncFailed'), { isError: true });
              }
            }
          }

          if (networkBroken || controller.signal.aborted || isAutoSyncStale(startAutoGen, startPickToken)) return false;

          // Continue caching remaining missing gallery items if auto-networking is still permitted.
          const afterDaily = await readLiveState();
          if (
            controller.signal.aborted
            || isAutoSyncStale(startAutoGen, startPickToken)
            || !(await verifyLiveEnabled())
            || !canAutoNetwork(afterDaily)
          ) {
            return !hadFailure;
          }
          if (afterDaily.bingSwitchMode === 'daily' && afterDaily.bingManualOverrideDate === today) {
            return !hadFailure;
          }

          const remaining = (afterDaily.onlineWallpapers || []).filter((item) => !item.hasData);
          if (remaining.length > 0) {
            const queueResult = await downloadMissingQueue(remaining, {
              manual: false,
              userInitiated: false,
              controller,
              startAutoGen,
              startPickToken,
            });
            if (queueResult.hadFailure) hadFailure = true;
          }

          const finalState = await readLiveState().catch(() => settings);
          const finalItems = Array.isArray(finalState.onlineWallpapers) ? finalState.onlineWallpapers : [];
          if (!controller.signal.aborted && !isAutoSyncStale(startAutoGen, startPickToken) && finalItems.length > 0 && finalItems.every((item) => item.hasData)) {
            clearResumeBackoff();
          }
          return !hadFailure;
        } catch (error) {
          if (error?.name !== 'AbortError' && !controller.signal.aborted) {
            if (userInitiated) showToast(t('toast.bingSyncFailed'), { isError: true });
            recordFeedBackoff(shouldPauseDownloads(error));
          }
          return false;
        } finally {
          activeAutoAbortControllers.delete(controller);
          syncingFeed = false;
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
      const task = runBingSyncOrResume({ ...options, manual: true, userInitiated: true }).finally(() => {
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
    if (updatingBingEnabled || permissionRequestPending || disablingBing) {
      return;
    }
    const { enabled } = savedBingEnabled();
    if (!enabled) {
      abortAllSync();
    }
    const perm = !isChromeStore || await bingWallpaperProvider.hasPermission();
    if (checkId !== availabilityCheckId || updatingBingEnabled || permissionRequestPending || disablingBing) return;
    hasGrantedPermission = perm;
    const effective = enabled && perm;

    if (!effective) {
      abortAllSync();
      renderBingGallery();
    }
    try {
      await ensureLibrary();
      if (checkId !== availabilityCheckId || updatingBingEnabled || permissionRequestPending || disablingBing) return;
      // A storage notification can arrive before the enabling tab finishes its permission check.
      // Only that tab may commit the first enable and choose Daily.
      if (effective && !settings.bingHasEverEnabled && !settings.bingEnabled) {
        syncUI();
        return;
      }
      const needsResetSource = !effective && settings.wallpaperSource === 'bing';
      if (settings.bingEnabled !== effective || needsResetSource) {
        await updateLibrary(() => wallpaperAssets.setBingConfig({ bingEnabled: effective }), false);
      }
    } catch (_) {}
    syncUI();
  }

  async function enableBingSource(isFirstEnable) {
    const patch = { bingEnabled: true, wallpaperSource: 'bing', bgMode: 'wallpaper' };
    if (isFirstEnable) {
      Object.assign(patch, {
        bingHasEverEnabled: true, bingSwitchMode: 'daily', bingManualOverrideDate: '',
        bingManualOverrideFromMigration: false, bingDailyAppliedDate: '',
      });
    }
    await updateLibrary(() => wallpaperAssets.setBingConfig(patch), false);
    permissionRequestPending = false;
    updatingBingEnabled = false;
    if (isFirstEnable || canAutoNetwork(settings)) {
      await syncBingFeed({ manual: false, userInitiated: isFirstEnable || settings.bingSwitchMode === 'daily' });
    }
  }

  async function setBingEnabled(turningOn) {
    if (permissionRequestPending || disablingBing || updatingBingEnabled) return;
    updatingBingEnabled = true;
    try {
      if (!isChromeStore) {
        if (!turningOn) {
          preferences.write('bingEnabled', false);
          abortAllSync();
          broadcastBingControl('disable');
          await ensureLibrary();
          await updateLibrary(() => wallpaperAssets.setBingConfig({ bingEnabled: false }), false);
          abortAllSync();
          return;
        }
        await ensureLibrary();
        const isFirstEnable = !settings.bingHasEverEnabled;
        preferences.write('bingEnabled', true);

        await enableBingSource(isFirstEnable);
        return;
      }

      if (!turningOn) {
        disablingBing = true;
        abortAllSync();
        syncUI();
        await withBingPermissionLock(async () => {
          preferences.write('bingEnabled', false);
          broadcastBingControl('disable');
          await bingWallpaperProvider.revokePermission();
        });
        hasGrantedPermission = false;
        await ensureLibrary();
        await updateLibrary(() => wallpaperAssets.setBingConfig({ bingEnabled: false }), false);
        return;
      }

      const { version } = savedBingEnabled();
      if (version === null) return;
      const isFirstEnable = !settings.bingHasEverEnabled;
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
              broadcastBingControl('disable');
              await bingWallpaperProvider.revokePermission().catch(() => {});
              throw writeErr;
            }
          } else if (!current.enabled) {
            broadcastBingControl('disable');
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
        if (!savedBingEnabled().enabled) return;
        await enableBingSource(isFirstEnable);
      }
    } catch (error) {
      console.error('Failed to update Bing wallpaper setting', error);
      showToast(t('error.settingsSaveFailed'), { isError: true });
    } finally {
      permissionRequestPending = false;
      disablingBing = false;
      updatingBingEnabled = false;
      await refreshAvailability();
    }
  }

  async function activateBingItem(item) {
    if (!item || !isEffectivelyEnabled()) return;
    abortPickDownloads(false);
    const pickToken = ++activePickToken;
    abortAutoSync(true);
    const controller = new AbortController();
    activePickAbortControllers.add(controller);
    const card = bingGallery?.querySelector?.('[data-date-key="' + item.dateKey + '"]');
    if (!item.hasData && card) {
      card.dataset.pickToken = String(pickToken);
      card.setAttribute('aria-busy', 'true');
    }

    try {
      const reservation = await wallpaperAssets.beginBingPick(item.dateKey);
      if (!reservation.changed || pickToken !== activePickToken || controller.signal.aborted) return;
      const expectedSelectionVersion = reservation.state.bingSelectionVersion;
      if (settings.bingSelectionVersion > expectedSelectionVersion) return;
      pendingPickVersion = expectedSelectionVersion;
      if (!item.hasData) {
        clearItemBackoff(item.id);
        try {
          const asset = await downloadAndStoreItem(item, controller.signal);
          if (!asset) {
            if (!controller.signal.aborted) {
              showToast(t('toast.bingSyncFailed'), { isError: true });
            }
            return;
          }
        } catch (error) {
          if (error?.name !== 'AbortError' && !controller.signal.aborted) {
            showToast(t('toast.bingSyncFailed'), { isError: true });
          }
          return;
        }
      }

      if (pickToken !== activePickToken || controller.signal.aborted || !(await verifyLiveEnabled())) {
        return;
      }

      await updateLibrary(() => wallpaperAssets.selectBingWallpaper(item.dateKey, {
        localDateKey: getLocalDateKey(),
        now: Date.now(),
        expectedSelectionVersion,
      }));
    } catch (error) {
      if (!controller.signal.aborted) showToast(t('error.wallpaperStorageUnavailable'), { isError: true });
    } finally {
      if (pickToken === activePickToken) pendingPickVersion = null;
      if (card?.dataset.pickToken === String(pickToken)) {
        card.removeAttribute('aria-busy');
        delete card.dataset.pickToken;
      }
      activePickAbortControllers.delete(controller);
    }
  }

  async function handleRestoreToday() {
    if (!isEffectivelyEnabled()) return;
    abortPickDownloads();
    await updateLibrary(() => wallpaperAssets.clearBingDailyOverride());
    if (isBingWallpaperActive(settings) && settings.bingSwitchMode === 'daily') {
      await syncBingFeed({ manual: false, userInitiated: true });
    }
  }

  async function handleUseBingSource() {
    if (!isEffectivelyEnabled()) return;
    abortPickDownloads();
    await updateLibrary(() => wallpaperAssets.useSource('bing'));
    if (canAutoNetwork(settings)) {
      await syncBingFeed({
        manual: false,
        userInitiated: settings.bingSwitchMode === 'daily',
      });
    }
  }

  async function handleSaveToLocal(item, triggerBtn) {
    if (!item) return;
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      await ensureLibrary();
      if (!item.hasData) {
        const asset = await downloadAndStoreItem(item);
        if (!asset) {
          if (!isEffectivelyEnabled()) return;
          showToast(t('toast.bingSaveFailed'), { isError: true });
          return;
        }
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
    } catch (error) {
      if (error?.name !== 'AbortError' && isEffectivelyEnabled()) {
        showToast(t('toast.bingSaveFailed'), { isError: true });
      }
    } finally {
      if (triggerBtn?.isConnected) triggerBtn.disabled = false;
      syncUI();
    }
  }

  function updateBingCard(card, item) {
    const isBingActive = isBingWallpaperActive(settings);
    const isActive = isBingActive && settings.activeBingDateKey === item.dateKey;
    const isRemembered = !isActive && settings.activeBingDateKey === item.dateKey;
    const isSaved = settings.wallpapers.some((w) => w.sourcePath === item.id);
    card.classList.toggle('active', isActive);
    card.classList.toggle('is-remembered', isRemembered);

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
    if (!isEffectivelyEnabled()) {
      thumbnailObserver.disconnect();
      revokeAllBingThumbnailUrls();
      if (bingGallery.children.length) bingGallery.replaceChildren();
      return;
    }
    if (!bingPanelVisible()) {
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
    const isBingActive = isBingWallpaperActive(settings);
    const switchMode = ['daily', 'timed', 'fixed'].includes(settings.bingSwitchMode)
      ? settings.bingSwitchMode
      : 'daily';
    const interval = wallpaperAssets.ROTATION_INTERVALS?.[settings.bingRotationInterval]
      ? settings.bingRotationInterval
      : (wallpaperAssets.DEFAULT_TIMED_INTERVAL || '1h');
    const order = settings.bingRotationOrder === 'random' ? 'random' : 'sequence';
    const items = Array.isArray(settings.onlineWallpapers) ? settings.onlineWallpapers : [];
    const count = items.length;
    const cached = items.filter((item) => item?.hasData).length;
    const today = getLocalDateKey();

    const enabledOptionsWasHidden = Boolean(bingEnabledOptions?.hidden);
    const timedOptionsWasHidden = Boolean(bingTimedOptions?.hidden);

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

    const focusMode = isBingActive && document.activeElement === bingUseSourceBtn;
    syncWallpaperSource({
      status: bingSourceStatus, bar: bingSourceBar, text: bingSourceBarText, button: bingUseSourceBtn,
      active: isBingActive, settings, disabled: !enabled || busy, t,
    });
    if (!enabled && disabledSource) disabledSource.textContent = bingSourceBarText.textContent;
    if (bingSwitchModeOptions && typeof syncRadioOptions === 'function') {
      syncRadioOptions(bingSwitchModeOptions, '.theme-option', 'bingSwitchMode', switchMode);
    }

    const showDailyOverride = enabled
      && switchMode === 'daily'
      && settings.bingManualOverrideDate === today;
    if (focusMode || (!showDailyOverride && document.activeElement === bingRestoreTodayBtn)) {
      bingSwitchModeOptions?.querySelector('.active')?.focus({ preventScroll: true });
    }
    if (bingDailyStatusRow) {
      bingDailyStatusRow.hidden = !showDailyOverride;
    }
    if (bingDailyOverrideText && showDailyOverride) {
      bingDailyOverrideText.textContent = t(
        settings.bingManualOverrideFromMigration
          ? 'bing.dailyOverrideMigrated'
          : 'bing.dailyOverrideToday',
      );
    }
    if (bingRestoreTodayBtn) {
      bingRestoreTodayBtn.disabled = !enabled || busy;
    }

    const showTimed = switchMode === 'timed';
    if (bingTimedOptions) {
      bingTimedOptions.hidden = !showTimed;
    }
    if (bingRotationIntervalOptions && typeof syncRadioOptions === 'function') {
      syncRadioOptions(bingRotationIntervalOptions, '.theme-option', 'bingRotationInterval', interval);
    }
    if (bingRotationOrderOptions && typeof syncRadioOptions === 'function') {
      syncRadioOptions(bingRotationOrderOptions, '.theme-option', 'bingRotationOrder', order);
    }
    if (bingAutoReplenishToggle) {
      bingAutoReplenishToggle.checked = settings.bingAutoReplenish === true;
    }
    if (bingRotationStatus) {
      if (!showTimed) {
        bingRotationStatus.hidden = true;
        bingRotationStatus.textContent = '';
      } else if (cached < 2) {
        bingRotationStatus.hidden = false;
        bingRotationStatus.textContent = t('hint.rotationPausedBing');
      } else if (!isBingActive) {
        bingRotationStatus.hidden = false;
        bingRotationStatus.textContent = t('hint.rotationInactiveBing');
      } else {
        const intervalMs = wallpaperAssets.ROTATION_INTERVALS?.[interval] || 0;
        const lastAt = Number(settings.bingLastRotationAt) || Date.now();
        const nextText = intervalMs > 0 ? formatNextSwitchTime(lastAt + intervalMs) : '';
        bingRotationStatus.hidden = !nextText;
        bingRotationStatus.textContent = nextText ? t('hint.nextSwitchAt', { time: nextText }) : '';
      }
    }

    if (bingAttributionToggle) bingAttributionToggle.checked = settings.showWallpaperAttribution === true;
    if (bingStatusText) {
      bingStatusText.textContent = count > 0 && cached < count
        ? t('bing.cachingCount', { count, cached })
        : t('bing.recentCount', { count });
    }
    const refreshing = isRefreshBusy();
    if (bingRefreshBtn) {
      bingRefreshBtn.disabled = !enabled || refreshing || busy;
      bingRefreshBtn.textContent = t(refreshing ? 'settings.bingRefreshing' : 'settings.bingRefresh');
    }
    if (enabled && bingPanelVisible() && typeof syncContainerSegmentedIndicators === 'function') {
      if (enabledOptionsWasHidden && bingEnabledOptions) {
        syncContainerSegmentedIndicators(bingEnabledOptions, { instant: true });
      } else if (showTimed && timedOptionsWasHidden && bingTimedOptions) {
        syncContainerSegmentedIndicators(bingTimedOptions, { instant: true });
      }
    }
    renderBingGallery();
  }

  async function maybeAutoSyncOnStartup({ userInitiated = false } = {}) {
    try {
      if (!userInitiated && typeof document !== 'undefined' && document.hidden) return false;
      if (!userInitiated && (syncingFeed || queuedAutoSync || pendingManualPromise)) return false;
      if (!savedBingEnabled().enabled) return false;
      const perm = !isChromeStore || await bingWallpaperProvider.hasPermission();
      hasGrantedPermission = perm;
      if (!perm) {
        await refreshAvailability();
        return false;
      }

      if (!canAutoNetwork(settings)) return false;
      const today = getLocalDateKey();
      if (settings.bingSwitchMode === 'daily' && settings.bingManualOverrideDate === today) {
        return false;
      }

      const items = Array.isArray(settings.onlineWallpapers) ? settings.onlineWallpapers : [];
      const backoff = readResumeBackoff();
      const now = Date.now();
      const needFeed = settings.bingLastSyncDate !== today || items.length === 0;
      const needsDailyApply = settings.bingSwitchMode === 'daily'
        && (settings.bingDailyAppliedDate !== today
          || !items.find((item) => item.dateKey === settings.activeBingDateKey && item.hasData));
      const latestItem = items[0] || null;
      const canAttemptDailyApply = needsDailyApply && Boolean(
        latestItem && (
          latestItem.hasData
          || userInitiated
          || (!isNetworkBackedOff(backoff, now) && !isItemBackedOff(backoff, latestItem.id, now))
        ),
      );
      const missing = items.filter((item) => !item.hasData);

      if (!userInitiated) {
        if (needFeed && isFeedBackedOff(backoff, now)) return false;
        if (!needFeed && isNetworkBackedOff(backoff, now)) return false;
      }

      if (needFeed || canAttemptDailyApply || missing.some((item) => userInitiated || !isItemBackedOff(backoff, item.id, now))) {
        return await runBingSyncOrResume({ manual: false, userInitiated });
      }
      return false;
    } catch (error) {
      console.error('Bing startup auto-sync failed', error);
      return false;
    }
  }

  if (bingEnableToggle) {
    bingEnableToggle.addEventListener('change', () => {
      setBingEnabled(bingEnableToggle.checked);
    });
  }

  if (bingUseSourceBtn) {
    bingUseSourceBtn.addEventListener('click', () => {
      handleUseBingSource();
    });
  }

  if (bingSwitchModeOptions) {
    bingSwitchModeOptions.addEventListener('click', async (event) => {
      const opt = event.target.closest('.theme-option');
      if (!opt || opt.disabled) return;
      const nextMode = opt.dataset.bingSwitchMode;
      if (!['daily', 'timed', 'fixed'].includes(nextMode)) return;
      if (nextMode === settings.bingSwitchMode) return;
      abortPickDownloads();
      if (nextMode === 'fixed' || (nextMode === 'timed' && !settings.bingAutoReplenish)) {
        abortAutoSync(true);
      }
      await updateLibrary(() => wallpaperAssets.setBingSwitchConfig({ bingSwitchMode: nextMode }));
      if (nextMode === 'daily' && isBingWallpaperActive(settings)) {
        await syncBingFeed({ manual: false, userInitiated: true });
      } else if (nextMode === 'timed' && settings.bingAutoReplenish && isBingWallpaperActive(settings)) {
        await maybeAutoSyncOnStartup();
      }
    });
    if (typeof enableRadioKeyboard === 'function') {
      enableRadioKeyboard(bingSwitchModeOptions, '.theme-option');
    }
  }

  if (bingRotationIntervalOptions) {
    bingRotationIntervalOptions.addEventListener('click', (event) => {
      const opt = event.target.closest('.theme-option');
      if (!opt || opt.disabled) return;
      updateLibrary(() => wallpaperAssets.setBingSwitchConfig({
        bingRotationInterval: opt.dataset.bingRotationInterval,
      }));
    });
    if (typeof enableRadioKeyboard === 'function') {
      enableRadioKeyboard(bingRotationIntervalOptions, '.theme-option');
    }
  }

  if (bingRotationOrderOptions) {
    bingRotationOrderOptions.addEventListener('click', (event) => {
      const opt = event.target.closest('.theme-option');
      if (!opt || opt.disabled) return;
      updateLibrary(() => wallpaperAssets.setBingSwitchConfig({
        bingRotationOrder: opt.dataset.bingRotationOrder,
      }));
    });
    if (typeof enableRadioKeyboard === 'function') {
      enableRadioKeyboard(bingRotationOrderOptions, '.theme-option');
    }
  }

  if (bingAutoReplenishToggle) {
    bingAutoReplenishToggle.addEventListener('change', async () => {
      const nextVal = bingAutoReplenishToggle.checked;
      if (!nextVal) {
        abortAutoSync(true);
      }
      await updateLibrary(() => wallpaperAssets.setBingSwitchConfig({ bingAutoReplenish: nextVal }));
      if (nextVal && isBingWallpaperActive(settings) && settings.bingSwitchMode === 'timed') {
        await maybeAutoSyncOnStartup();
      }
    });
  }

  if (bingRestoreTodayBtn) {
    bingRestoreTodayBtn.addEventListener('click', () => {
      handleRestoreToday();
    });
  }

  if (bingAttributionToggle) {
    bingAttributionToggle.addEventListener('change', () => {
      updateLibrary(() => wallpaperAssets.setBingSwitchConfig({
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
      abortAllSync();
      refreshAvailability();
    } else if (event?.data?.type === 'stop-auto') {
      abortAutoSync();
    }
  });

  const bingHostPatterns = Array.isArray(BING_HOST_PATTERNS) ? BING_HOST_PATTERNS : [BING_HOST_PATTERN];

  if (permissionApi?.onAdded?.addListener) {
    permissionApi.onAdded.addListener((perms) => {
      if (!perms?.origins || perms.origins.some((origin) => bingHostPatterns.includes(origin))) refreshAvailability();
    });
  }
  if (permissionApi?.onRemoved?.addListener) {
    permissionApi.onRemoved.addListener((perms) => {
      if (!perms?.origins || perms.origins.some((origin) => bingHostPatterns.includes(origin))) {
        hasGrantedPermission = false;
        abortAllSync();
        refreshAvailability();
      }
    });
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', (event) => {
      if (!event.persisted) {
        abortAllSync();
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
    canAutoNetwork,
    abortAutoSync,
    abortPickDownloads,
    cancelSupersededPick(version) {
      if (pendingPickVersion !== null && version > pendingPickVersion) abortPickDownloads();
    },
    abortAllSync,
  };
}
