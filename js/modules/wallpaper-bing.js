import { showToast } from './toast.js';
import {
  BING_HOST_PATTERN,
  bingWallpaperProvider,
  getLocalDateKey,
} from './wallpaper-providers/bing.js';

const BING_LOCK_NAME = 'willowtab-bing-wallpaper';
const BING_RESUME_BACKOFF_KEY = 'willowtab-bing-resume-backoff';
const BING_RESUME_BACKOFF_BASE_MS = 15_000;
const BING_RESUME_BACKOFF_MAX_MS = 120_000;

function formatDateLabel(dateKey) {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(String(dateKey || ''));
  return match ? `${match[1]}-${match[2]}-${match[3]}` : String(dateKey || '');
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
  let hasGrantedPermission = !isChromeStore;
  let availabilityCheckId = 0;
  let activeAbortController = null;
  let resumeBackoffState = { failures: 0, until: 0 };
  const inflightDownloads = new Map();
  const bingThumbnailObjectUrls = new Map();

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
      const raw = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(BING_RESUME_BACKOFF_KEY) : null;
      if (raw) {
        const parsed = JSON.parse(raw);
        const failures = Number(parsed?.failures) || 0;
        const until = Number(parsed?.until) || 0;
        if (until > resumeBackoffState.until) {
          resumeBackoffState = { failures, until };
        }
      }
    } catch (_) {}
    return resumeBackoffState;
  }

  function clearResumeBackoff() {
    resumeBackoffState = { failures: 0, until: 0 };
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(BING_RESUME_BACKOFF_KEY);
    } catch (_) {}
  }

  function recordResumeFailure() {
    const current = readResumeBackoff();
    const failures = current.failures + 1;
    const delay = Math.min(BING_RESUME_BACKOFF_MAX_MS, BING_RESUME_BACKOFF_BASE_MS * (2 ** (failures - 1)));
    resumeBackoffState = { failures, until: Date.now() + delay };
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(BING_RESUME_BACKOFF_KEY, JSON.stringify(resumeBackoffState));
      }
    } catch (_) {}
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
      const { value, version } = preferences.readEntry('bingEnabled');
      return { enabled: value === undefined ? !isChromeStore : value === true, version };
    } catch (_) {
      return { enabled: !isChromeStore, version: null };
    }
  }

  function isEffectivelyEnabled() {
    return savedBingEnabled().enabled && hasGrantedPermission;
  }

  function abortActiveSync() {
    activeAbortController?.abort();
    activeAbortController = null;
  }

  async function withBingLock(fn) {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return navigator.locks.request(BING_LOCK_NAME, fn);
    }
    return fn();
  }

  function currentLang() {
    return window.__i18n?.lang || document.documentElement.lang || 'zh-CN';
  }

  async function downloadAndStoreItem(item, signal) {
    if (!item?.id) return null;
    if (inflightDownloads.has(item.id)) {
      return inflightDownloads.get(item.id);
    }
    const promise = (async () => {
      if (!isEffectivelyEnabled()) return null;
      const hasPerm = await bingWallpaperProvider.hasPermission();
      if (!hasPerm || !isEffectivelyEnabled()) return null;
      const asset = await bingWallpaperProvider.downloadImage(item, signal);
      if (!isEffectivelyEnabled()) return null;
      await ensureLibrary();
      const result = await wallpaperAssets.setOnlineWallpaperAsset(item.id, asset);
      if (result?.state) applyLibrary(result.state);
      return asset;
    })().finally(() => {
      inflightDownloads.delete(item.id);
    });
    inflightDownloads.set(item.id, promise);
    return promise;
  }

  async function syncBingFeed({ manual = false, activateToday = false, activeOnly = false } = {}) {
    if (syncingFeed) return false;
    if (!savedBingEnabled().enabled) return false;
    const hasPerm = await bingWallpaperProvider.hasPermission();
    hasGrantedPermission = hasPerm;
    if (!hasPerm) {
      if (manual) showToast(t('toast.bingPermissionDenied'), { isError: true });
      syncUI();
      return false;
    }

    if (manual) clearResumeBackoff();
    syncingFeed = true;
    abortActiveSync();
    const controller = new AbortController();
    activeAbortController = controller;
    syncUI();

    try {
      await ensureLibrary();
      const items = await bingWallpaperProvider.fetchFeed(currentLang(), controller.signal);
      if (!isEffectivelyEnabled() || controller.signal.aborted) return false;

      const todayKey = items[0]?.dateKey || getLocalDateKey();
      const upsertResult = await updateLibrary(() => wallpaperAssets.upsertOnlineWallpapers(items, {
        syncDate: getLocalDateKey(),
        activateDateKey: activateToday ? todayKey : undefined,
        activateSource: activateToday,
      }), false);
      if (!upsertResult?.state || controller.signal.aborted) return false;

      const targetDateKey = upsertResult.state.activeBingDateKey || todayKey;
      const targetMeta = upsertResult.state.onlineWallpapers.find((w) => w.dateKey === targetDateKey)
        || upsertResult.state.onlineWallpapers[0];

      if (targetMeta && !targetMeta.hasData) {
        await downloadAndStoreItem(targetMeta, controller.signal);
      }

      if (manual) {
        showToast(t('toast.bingSyncSuccess'));
      }

      // Strict compliance boundary: never prefetch non-active wallpapers in background when bingAutoDaily is off.
      if (activeOnly || (!manual && settings.bingAutoDaily === false)) {
        return true;
      }

      // Cache remaining days sequentially in background so offline switching works smoothly.
      const remaining = (settings.onlineWallpapers || []).filter((w) => !w.hasData && w.id !== targetMeta?.id);
      let hadFailure = false;
      for (const item of remaining) {
        if (controller.signal.aborted || !isEffectivelyEnabled()) break;
        if (!manual && settings.bingAutoDaily === false) break;
        try {
          await downloadAndStoreItem(item, controller.signal);
        } catch (error) {
          if (error?.name === 'AbortError' || controller.signal.aborted) break;
          hadFailure = true;
          recordResumeFailure();
          break;
        }
      }
      if (!hadFailure) clearResumeBackoff();
      return true;
    } catch (error) {
      if (error?.name !== 'AbortError') {
        if (manual) showToast(t('toast.bingSyncFailed'), { isError: true });
        else recordResumeFailure();
      }
      return false;
    } finally {
      if (activeAbortController === controller) activeAbortController = null;
      syncingFeed = false;
      syncUI();
    }
  }

  async function resumeMissingBingImages({ activeOnly = false } = {}) {
    if (syncingFeed) return false;
    if (!savedBingEnabled().enabled) return false;
    if (!activeOnly && Date.now() < readResumeBackoff().until) return false;
    const hasPerm = await bingWallpaperProvider.hasPermission();
    hasGrantedPermission = hasPerm;
    if (!hasPerm) return false;

    return withBingLock(async () => {
      if (syncingFeed || !isEffectivelyEnabled()) return false;
      if (!activeOnly && settings.bingAutoDaily === false) return false;
      if (!activeOnly && Date.now() < readResumeBackoff().until) return false;

      await ensureLibrary();
      const latest = await wallpaperAssets.getLibrary?.();
      if (latest) applyLibrary(latest);
      if (!isEffectivelyEnabled()) return false;
      if (!activeOnly && settings.bingAutoDaily === false) return false;

      const items = Array.isArray(settings.onlineWallpapers) ? settings.onlineWallpapers : [];
      const activeMeta = items.find((item) => item.dateKey === settings.activeBingDateKey) || items[0];
      let queue;
      if (activeOnly) {
        queue = activeMeta && !activeMeta.hasData ? [activeMeta] : [];
      } else {
        const missing = items.filter((item) => !item.hasData);
        if (settings.wallpaperSource === 'bing' && activeMeta && !activeMeta.hasData) {
          queue = [activeMeta, ...missing.filter((item) => item.id !== activeMeta.id)];
        } else {
          queue = missing;
        }
      }
      if (queue.length === 0) {
        clearResumeBackoff();
        return true;
      }

      syncingFeed = true;
      abortActiveSync();
      const controller = new AbortController();
      activeAbortController = controller;
      syncUI();

      let hadFailure = false;
      try {
        for (const item of queue) {
          if (controller.signal.aborted || !isEffectivelyEnabled()) break;
          if (!activeOnly && settings.bingAutoDaily === false) break;
          try {
            await downloadAndStoreItem(item, controller.signal);
          } catch (error) {
            if (error?.name === 'AbortError' || controller.signal.aborted) break;
            hadFailure = true;
            if (!activeOnly) recordResumeFailure();
            break;
          }
        }
        if (!hadFailure && !controller.signal.aborted) {
          clearResumeBackoff();
        }
        return !hadFailure;
      } finally {
        if (activeAbortController === controller) activeAbortController = null;
        syncingFeed = false;
        syncUI();
      }
    });
  }

  async function refreshAvailability() {
    const checkId = ++availabilityCheckId;
    const { enabled } = savedBingEnabled();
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
          await syncBingFeed({ manual: true, activateToday: true });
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
        await withBingLock(async () => {
          preferences.write('bingEnabled', false);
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
        await withBingLock(async () => {
          const current = savedBingEnabled();
          if (current.version === version) {
            preferences.write('bingEnabled', true);
            committedEnable = true;
          } else if (!current.enabled) {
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
        await syncBingFeed({ manual: true, activateToday: true });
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
    if (bingRefreshBtn) {
      bingRefreshBtn.disabled = !enabled || syncingFeed || busy;
      bingRefreshBtn.textContent = t(syncingFeed ? 'settings.bingRefreshing' : 'settings.bingRefresh');
    }
    renderBingGallery();
  }

  async function maybeAutoSyncOnStartup() {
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
    const activeNeedsData = settings.wallpaperSource === 'bing' && (!activeMeta || !activeMeta.hasData);

    if (autoDaily) {
      if (settings.bingLastSyncDate !== today || items.length === 0) {
        await syncBingFeed({
          manual: false,
          activateToday: settings.wallpaperSource === 'bing',
        });
        return;
      }
      if (items.some((item) => !item.hasData)) {
        await resumeMissingBingImages({ activeOnly: false });
      }
      return;
    }

    // Strict compliance boundary: when bingAutoDaily === false, never fetch non-active images in background.
    if (activeNeedsData) {
      if (activeMeta && !activeMeta.hasData && activeMeta.imageUrl) {
        await resumeMissingBingImages({ activeOnly: true });
      } else {
        await syncBingFeed({
          manual: false,
          activateToday: true,
          activeOnly: true,
        });
      }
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
      const list = Array.isArray(settings.onlineWallpapers) ? settings.onlineWallpapers : [];
      const latestKey = list[0]?.dateKey || '';
      const activeItem = list.find((item) => item.dateKey === settings.activeBingDateKey);
      const shouldActivateToday = settings.wallpaperSource === 'bing' && (
        !settings.activeBingDateKey
        || !activeItem?.hasData
        || (latestKey && settings.activeBingDateKey === latestKey)
      );
      syncBingFeed({
        manual: true,
        activateToday: shouldActivateToday,
      });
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

  if (permissionApi?.onAdded?.addListener) {
    permissionApi.onAdded.addListener((perms) => {
      if (!perms?.origins || perms.origins.includes(BING_HOST_PATTERN)) refreshAvailability();
    });
  }
  if (permissionApi?.onRemoved?.addListener) {
    permissionApi.onRemoved.addListener((perms) => {
      if (!perms?.origins || perms.origins.includes(BING_HOST_PATTERN)) refreshAvailability();
    });
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', (event) => {
      if (!event.persisted) revokeAllBingThumbnailUrls();
    });
  }

  return {
    syncUI,
    renderBingGallery,
    maybeAutoSyncOnStartup,
    refreshAvailability,
  };
}
