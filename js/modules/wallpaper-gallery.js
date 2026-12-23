import {
  closeAnimatedLayer,
  enableRadioKeyboard,
  focusWhenAvailable,
  getFocusableElements,
  openAnimatedLayer,
  prefersReducedMotion,
  syncContainerSegmentedIndicators,
  syncRadioOptions,
  syncSegmentedIndicator,
} from './modal.js';
import { showToast } from './toast.js';
import { analyzeWallpaperImage, compressImage, getTargetWallpaperMaxEdge } from './wallpaper-view.js';

export function initWallpaperGallery({
  settings,
  t,
  saveSetting,
  ensureLibrary,
  applyLibrary,
  updateLibrary,
  wallpaperView,
  onSyncUI,
  onSubViewChange,
  onLocalSourceActivated,
  panel,
  closeBtn,
}) {
  const wallpaperAssets = window.__wallpaperAssets;
  const wallpaperPolicy = window.__willowWallpaperPolicy;

  const wallpaperPane = document.getElementById('settings-pane-wallpaper');
  const wallpaperTabs = document.getElementById('wallpaper-tabs');
  const wallpaperLibraryPanel = document.getElementById('wallpaper-library-panel');
  const wallpaperBingPanel = document.getElementById('wallpaper-bing-panel');
  const wallpaperPreferencesPanel = document.getElementById('wallpaper-preferences-panel');
  const wallpaperLibraryCount = document.getElementById('wallpaper-library-count');
  const wallpaperAddBtn = document.getElementById('wallpaper-add-btn');
  const wallpaperAddLabel = document.getElementById('wallpaper-add-label');
  const wallpaperAddMenu = document.getElementById('wallpaper-add-menu');
  const wallpaperPhotoBtn = document.getElementById('wallpaper-photo-btn');
  const wallpaperPhotoInput = document.getElementById('wallpaper-photo-input');
  const wallpaperFolderBtn = document.getElementById('wallpaper-folder-btn');
  const wallpaperFolderInput = document.getElementById('wallpaper-folder-input');
  const wallpaperGallery = document.getElementById('wallpaper-gallery');
  const localSourceBar = document.getElementById('local-source-bar');
  const localSourceBarText = document.getElementById('local-source-bar-text');
  const localSourceStatus = document.getElementById('local-source-status');
  const localUseSourceBtn = document.getElementById('local-use-source-btn');
  const localSwitchModeOptions = document.getElementById('local-switch-mode-options');
  const localTimedOptions = document.getElementById('local-timed-options');
  const localRotationIntervalOptions = document.getElementById('local-rotation-interval-options');
  const localRotationOrderOptions = document.getElementById('local-rotation-order-options');
  const localRotationStatus = document.getElementById('local-rotation-status');
  const wallpaperSelectModeBtn = document.getElementById('wallpaper-select-mode-btn');
  const wallpaperManageToolbar = document.getElementById('wallpaper-manage-toolbar');
  const wallpaperSelectedCount = document.getElementById('wallpaper-selected-count');
  const wallpaperSelectAllBtn = document.getElementById('wallpaper-select-all-btn');
  const wallpaperDeleteSelectedBtn = document.getElementById('wallpaper-delete-selected-btn');
  const wallpaperManageDoneBtn = document.getElementById('wallpaper-manage-done-btn');
  const wallpaperReorderStatus = document.getElementById('wallpaper-reorder-status');
  const wallpaperConfirmOverlay = document.getElementById('wallpaper-confirm-overlay');
  const wallpaperConfirmDialog = document.getElementById('wallpaper-confirm-dialog');
  const wallpaperConfirmTitle = document.getElementById('wallpaper-confirm-title');
  const wallpaperConfirmMessage = document.getElementById('wallpaper-confirm-message');
  const wallpaperConfirmCancel = document.getElementById('wallpaper-confirm-cancel');
  const wallpaperConfirmSubmit = document.getElementById('wallpaper-confirm-submit');

  let wallpaperSelectionMode = false;
  let draggedWallpaperId = '';
  let draggedWallpaperBoundary = -1;
  let wallpaperSubView = 'bing';
  let wallpaperImportInProgress = false;
  let wallpaperImportProgress = { current: 0, total: 0 };
  let pendingWallpaperDeleteIds = [];
  let wallpaperDeleteReturnFocus = null;
  let wallpaperDeleteInProgress = false;
  let fileDragDepth = 0;
  const selectedWallpaperIds = new Set();
  const thumbnailObjectUrls = new Map();

  function revokeThumbnailObjectUrl(id) {
    const entry = thumbnailObjectUrls.get(id);
    if (!entry) return;
    thumbnailObjectUrls.delete(id);
    try { URL.revokeObjectURL(entry.url); } catch (_) {}
  }

  function revokeAllThumbnailObjectUrls() {
    for (const entry of thumbnailObjectUrls.values()) {
      try { URL.revokeObjectURL(entry.url); } catch (_) {}
    }
    thumbnailObjectUrls.clear();
  }

  function resolveThumbnailSrc(id, asset) {
    if (!id || !asset) return '';
    if (wallpaperAssets.isSafeImageDataUrl(asset)) {
      revokeThumbnailObjectUrl(id);
      return asset;
    }
    if (wallpaperAssets.isSafeImageBlob?.(asset) && typeof URL?.createObjectURL === 'function') {
      const existing = thumbnailObjectUrls.get(id);
      if (existing && existing.asset === asset) {
        return existing.url;
      }
      revokeThumbnailObjectUrl(id);
      const url = URL.createObjectURL(asset);
      thumbnailObjectUrls.set(id, { asset, url });
      return url;
    }
    return '';
  }

  function wallpaperLibraryVisible() {
    return !panel.hidden && !panel.classList.contains('is-closing')
      && !wallpaperPane?.hidden && wallpaperSubView === 'library';
  }

  function bindThumbFadeIn(img) {
    if (!img || img.dataset.fadeBound === 'true') return;
    img.dataset.fadeBound = 'true';
    const markLoaded = () => {
      if (img.naturalWidth > 0) img.classList.add('is-loaded');
    };
    img.addEventListener('load', markLoaded);
    if (img.complete && img.naturalWidth > 0) markLoaded();
  }

  function createEmptyGalleryIcon() {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'wallpaper-empty-icon');
    svg.setAttribute('viewBox', '0 0 36 36');
    svg.setAttribute('width', '36');
    svg.setAttribute('height', '36');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const rect = document.createElementNS(svgNS, 'rect');
    rect.setAttribute('x', '4.5');
    rect.setAttribute('y', '6.5');
    rect.setAttribute('width', '27');
    rect.setAttribute('height', '23');
    rect.setAttribute('rx', '5');
    const sun = document.createElementNS(svgNS, 'circle');
    sun.setAttribute('cx', '13');
    sun.setAttribute('cy', '14.5');
    sun.setAttribute('r', '2.4');
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', 'M31.5 23.5l-7-7-8.5 8.5-3.5-3.5-8 8');
    svg.append(rect, sun, path);
    return svg;
  }

  const thumbnailObserver = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target: image } of entries) {
      if (!isIntersecting || !image.isConnected || !wallpaperLibraryVisible()) continue;
      thumbnailObserver.unobserve(image);
      const id = image.dataset.wallpaperId;
      wallpaperAssets.getThumbnail(id).then((asset) => {
        if (!asset || !image.isConnected) return;
        const src = resolveThumbnailSrc(id, asset);
        if (src) {
          bindThumbFadeIn(image);
          if (image.getAttribute('src') !== src) image.src = src;
          if (image.complete && image.naturalWidth > 0) image.classList.add('is-loaded');
        }
      }).catch(() => {});
    }
  });

  function reconcileState() {
    if (!settings.wallpapers.length) wallpaperSelectionMode = false;
    const validIds = new Set(settings.wallpapers.map((item) => item.id));
    selectedWallpaperIds.forEach((id) => {
      if (!validIds.has(id)) selectedWallpaperIds.delete(id);
    });
    for (const id of Array.from(thumbnailObjectUrls.keys())) {
      if (!validIds.has(id)) revokeThumbnailObjectUrl(id);
    }
  }

  function currentLang() {
    return window.__i18n?.lang || document.documentElement.lang || 'zh-CN';
  }

  function formatNextSwitchTime(timestampMs) {
    if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '';
    try {
      return new Intl.DateTimeFormat(currentLang(), {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date(timestampMs));
    } catch (_) {
      const d = new Date(timestampMs);
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
  }

  function syncWallpaperControls() {
    reconcileState();
    const wallpaperCount = settings.wallpapers.length;
    const allSelected = wallpaperCount > 0 && selectedWallpaperIds.size === wallpaperCount;
    const isLocalActive = settings.bgMode === 'wallpaper' && settings.wallpaperSource === 'local';
    const isSolidColor = settings.bgMode === 'color';
    const localSwitchMode = settings.localSwitchMode === 'timed' ? 'timed' : 'fixed';
    const localInterval = wallpaperAssets.ROTATION_INTERVALS?.[settings.localRotationInterval]
      ? settings.localRotationInterval
      : (wallpaperAssets.DEFAULT_TIMED_INTERVAL || '1h');
    const localOrder = settings.localRotationOrder === 'random' ? 'random' : 'sequence';

    if (localSourceStatus) {
      localSourceStatus.hidden = !isLocalActive;
      localSourceStatus.textContent = isLocalActive ? t('wallpaper.sourceCurrent') : '';
      localSourceStatus.classList.toggle('is-active', isLocalActive);
    }
    if (localSourceBar) {
      localSourceBar.hidden = isLocalActive;
    }
    if (localSourceBarText) {
      localSourceBarText.textContent = isLocalActive
        ? ''
        : t(isSolidColor ? 'wallpaper.sourceSolidColor' : 'wallpaper.sourceInactive');
    }
    if (localUseSourceBtn) {
      localUseSourceBtn.hidden = isLocalActive;
      localUseSourceBtn.disabled = wallpaperCount === 0;
    }
    if (localSwitchModeOptions) {
      syncRadioOptions(localSwitchModeOptions, '.theme-option', 'localSwitchMode', localSwitchMode);
    }
    const showLocalTimed = localSwitchMode === 'timed';
    const localTimedWasHidden = Boolean(localTimedOptions?.hidden);
    if (localTimedOptions) {
      localTimedOptions.hidden = !showLocalTimed;
    }
    if (localRotationIntervalOptions) {
      syncRadioOptions(localRotationIntervalOptions, '.theme-option', 'localRotationInterval', localInterval);
    }
    if (localRotationOrderOptions) {
      syncRadioOptions(localRotationOrderOptions, '.theme-option', 'localRotationOrder', localOrder);
    }
    if (localRotationStatus) {
      if (!showLocalTimed) {
        localRotationStatus.hidden = true;
        localRotationStatus.textContent = '';
      } else if (wallpaperCount < 2) {
        localRotationStatus.hidden = false;
        localRotationStatus.textContent = t('hint.rotationPausedLocal');
      } else if (!isLocalActive) {
        localRotationStatus.hidden = false;
        localRotationStatus.textContent = t('hint.rotationInactiveLocal');
      } else {
        const intervalMs = wallpaperAssets.ROTATION_INTERVALS?.[localInterval] || 0;
        const lastAt = Number(settings.localLastRotationAt) || Date.now();
        const nextText = intervalMs > 0 ? formatNextSwitchTime(lastAt + intervalMs) : '';
        localRotationStatus.hidden = !nextText;
        localRotationStatus.textContent = nextText ? t('hint.nextSwitchAt', { time: nextText }) : '';
      }
    }
    if (wallpaperLibraryVisible() && showLocalTimed && localTimedWasHidden && localTimedOptions) {
      syncContainerSegmentedIndicators(localTimedOptions, { instant: true });
    }
    const isEmpty = wallpaperCount === 0;
    const hideLibraryHeader = wallpaperSelectionMode || isEmpty;
    const emptyText = wallpaperGallery?.querySelector('.wallpaper-empty-text');
    if (emptyText) {
      emptyText.textContent = wallpaperImportInProgress
        ? t('settings.wallpaperImporting', wallpaperImportProgress)
        : t('wallpaper.empty');
    }
    [
      document.getElementById('wallpaper-empty-add-btn'),
      document.getElementById('wallpaper-empty-folder-btn'),
    ].forEach((button) => {
      if (button) button.disabled = wallpaperImportInProgress;
    });
    if (wallpaperSelectModeBtn) {
      wallpaperSelectModeBtn.disabled = isEmpty || wallpaperImportInProgress;
      wallpaperSelectModeBtn.hidden = hideLibraryHeader;
      wallpaperSelectModeBtn.textContent = t('settings.wallpaperSelect');
    }
    if (wallpaperLibraryCount) {
      wallpaperLibraryCount.textContent = t('settings.wallpaperCount', { count: wallpaperCount });
    }
    if (wallpaperAddBtn) {
      wallpaperAddBtn.disabled = wallpaperImportInProgress || hideLibraryHeader;
    }
    if (wallpaperAddLabel) {
      wallpaperAddLabel.textContent = wallpaperImportInProgress
        ? t('settings.wallpaperImporting', wallpaperImportProgress)
        : t('settings.addWallpaper');
    }
    [wallpaperPhotoBtn, wallpaperFolderBtn].forEach((button) => {
      if (button) button.disabled = wallpaperImportInProgress;
    });
    if (hideLibraryHeader) closeWallpaperAddMenu(false);
    const libraryActions = wallpaperAddBtn ? wallpaperAddBtn.closest('.wallpaper-library-actions') : null;
    const libraryHeader = wallpaperLibraryCount ? wallpaperLibraryCount.closest('.wallpaper-library-header') : null;
    if (libraryActions) libraryActions.hidden = hideLibraryHeader;
    if (libraryHeader) libraryHeader.hidden = hideLibraryHeader;
    if (wallpaperManageToolbar) wallpaperManageToolbar.hidden = !wallpaperSelectionMode;
    if (wallpaperSelectedCount) {
      wallpaperSelectedCount.textContent = t('settings.wallpaperSelectedCount', { count: selectedWallpaperIds.size });
    }
    if (wallpaperSelectAllBtn) {
      wallpaperSelectAllBtn.disabled = !wallpaperSelectionMode || wallpaperImportInProgress || wallpaperDeleteInProgress;
      wallpaperSelectAllBtn.textContent = t(allSelected ? 'settings.wallpaperUnselectAll' : 'settings.wallpaperSelectAll');
    }
    if (wallpaperDeleteSelectedBtn) {
      wallpaperDeleteSelectedBtn.disabled = selectedWallpaperIds.size === 0 || wallpaperImportInProgress || wallpaperDeleteInProgress;
    }
    if (wallpaperManageDoneBtn) {
      wallpaperManageDoneBtn.disabled = wallpaperImportInProgress || wallpaperDeleteInProgress;
    }
  }

  function formatWallpaperDisplayName(name) {
    if (typeof name !== 'string') return '';
    const trimmed = name.trim();
    const stripped = trimmed.replace(/\.(?:jpe?g|png|webp|gif|bmp|avif|svg)$/i, '');
    return stripped || trimmed;
  }

  function updateThumbElement(thumb, wallpaper, index, total) {
    const isActive = settings.bgMode === 'wallpaper'
      && settings.wallpaperSource === 'local'
      && wallpaper.id === settings.activeWallpaperId;
    const isRemembered = !isActive && wallpaper.id === settings.activeWallpaperId;
    const isSelected = selectedWallpaperIds.has(wallpaper.id);
    const displayName = formatWallpaperDisplayName(wallpaper.name);
    thumb.classList.toggle('active', isActive);
    thumb.classList.toggle('is-remembered', isRemembered);
    thumb.classList.toggle('selected', isSelected);

    const mainButton = thumb.querySelector('.wallpaper-thumb-main');
    if (mainButton) {
      const pressed = wallpaperSelectionMode ? isSelected : isActive;
      mainButton.setAttribute('aria-pressed', String(pressed));
      const labelKey = wallpaperSelectionMode
        ? (isSelected ? 'wallpaper.unselect' : 'wallpaper.select')
        : 'wallpaper.use';
      mainButton.setAttribute('aria-label', t(labelKey, { name: displayName }));
      if (wallpaper.name) mainButton.title = wallpaper.name;
      else mainButton.removeAttribute('title');
    }

    const img = thumb.querySelector('img');
    if (img) {
      bindThumbFadeIn(img);
      const inlineAsset = wallpaperAssets.isSafeImageAsset?.(wallpaper.data)
        ? wallpaper.data
        : (wallpaperAssets.isSafeImageDataUrl(wallpaper.data) ? wallpaper.data : '');
      const cachedAsset = inlineAsset || wallpaperAssets.getCachedThumbnail(wallpaper.id);
      const src = resolveThumbnailSrc(wallpaper.id, cachedAsset);
      if (src && img.getAttribute('src') !== src) {
        thumbnailObserver.unobserve(img);
        img.src = src;
        if (img.complete && img.naturalWidth > 0) img.classList.add('is-loaded');
      } else if (img.complete && img.naturalWidth > 0) {
        img.classList.add('is-loaded');
      }
    }

    const name = thumb.querySelector('.wallpaper-thumb-name');
    if (name && name.textContent !== displayName) {
      name.textContent = displayName;
    }

    const selectedMark = thumb.querySelector('.wallpaper-thumb-select');
    if (selectedMark) selectedMark.checked = isSelected;

    const reorderHandle = thumb.querySelector('.wallpaper-reorder-handle');
    if (reorderHandle) {
      reorderHandle.draggable = wallpaperSelectionMode;
      reorderHandle.setAttribute('aria-label', t('wallpaper.reorder', {
        name: displayName,
        position: index + 1,
        total,
      }));
    }
  }

  function createReorderGripIcon() {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    for (const cy of [6, 12, 18]) {
      for (const cx of [9, 15]) {
        const dot = document.createElementNS(svgNS, 'circle');
        dot.setAttribute('cx', String(cx));
        dot.setAttribute('cy', String(cy));
        dot.setAttribute('r', '1.65');
        svg.appendChild(dot);
      }
    }
    return svg;
  }

  function createThumbElement(wallpaper, index, total) {
    const thumb = document.createElement('div');
    thumb.className = 'wallpaper-thumb';
    thumb.dataset.id = wallpaper.id;
    thumb.setAttribute('role', 'listitem');

    const mainButton = document.createElement('button');
    mainButton.className = 'wallpaper-thumb-main';
    mainButton.type = 'button';
    mainButton.dataset.wallpaperAction = 'activate';

    const visual = document.createElement('span');
    visual.className = 'wallpaper-thumb-visual';

    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.dataset.wallpaperId = wallpaper.id;

    const name = document.createElement('span');
    name.className = 'wallpaper-thumb-name';

    const selectedMark = document.createElement('input');
    selectedMark.type = 'checkbox';
    selectedMark.className = 'wallpaper-thumb-select';
    selectedMark.tabIndex = -1;
    selectedMark.setAttribute('aria-hidden', 'true');

    const reorderHandle = document.createElement('button');
    reorderHandle.className = 'wallpaper-reorder-handle';
    reorderHandle.type = 'button';
    reorderHandle.dataset.wallpaperAction = 'reorder';
    reorderHandle.title = t('wallpaper.reorderHandle');
    const reorderHandleIcon = document.createElement('span');
    reorderHandleIcon.className = 'wallpaper-reorder-handle-icon';
    reorderHandleIcon.setAttribute('aria-hidden', 'true');
    reorderHandleIcon.appendChild(createReorderGripIcon());
    reorderHandle.appendChild(reorderHandleIcon);

    visual.prepend(img);
    mainButton.append(visual, name);
    thumb.append(mainButton, selectedMark, reorderHandle);
    updateThumbElement(thumb, wallpaper, index, total);
    return { thumb, img };
  }

  function renderWallpaperGallery() {
    if (!wallpaperGallery) return;
    if (!wallpaperLibraryVisible()) {
      thumbnailObserver.disconnect();
      return;
    }

    wallpaperGallery.classList.toggle('selecting', wallpaperSelectionMode);

    const total = settings.wallpapers.length;
    if (!total) {
      thumbnailObserver.disconnect();
      let empty = wallpaperGallery.children.length === 1 && wallpaperGallery.firstElementChild?.classList.contains('wallpaper-empty')
        ? wallpaperGallery.firstElementChild
        : null;
      if (!empty) {
        wallpaperGallery.innerHTML = '';
        empty = document.createElement('div');
        empty.className = 'wallpaper-empty';

        const emptyText = document.createElement('p');
        emptyText.className = 'wallpaper-empty-text';

        const actions = document.createElement('div');
        actions.className = 'wallpaper-empty-actions';

        const addPhotoBtn = document.createElement('button');
        addPhotoBtn.id = 'wallpaper-empty-add-btn';
        addPhotoBtn.className = 'action-btn small primary';
        addPhotoBtn.type = 'button';
        addPhotoBtn.dataset.emptyAction = 'photo';

        const addFolderBtn = document.createElement('button');
        addFolderBtn.id = 'wallpaper-empty-folder-btn';
        addFolderBtn.className = 'action-btn small';
        addFolderBtn.type = 'button';
        addFolderBtn.dataset.emptyAction = 'folder';

        actions.append(addPhotoBtn, addFolderBtn);

        const dropHint = document.createElement('p');
        dropHint.className = 'wallpaper-empty-drop-hint';

        empty.append(createEmptyGalleryIcon(), emptyText, actions, dropHint);
        wallpaperGallery.appendChild(empty);
      }
      const emptyText = empty.querySelector('.wallpaper-empty-text');
      const addPhotoBtn = empty.querySelector('#wallpaper-empty-add-btn');
      const addFolderBtn = empty.querySelector('#wallpaper-empty-folder-btn');
      const dropHint = empty.querySelector('.wallpaper-empty-drop-hint');
      if (emptyText) {
        emptyText.textContent = wallpaperImportInProgress
          ? t('settings.wallpaperImporting', wallpaperImportProgress)
          : t('wallpaper.empty');
      }
      if (addPhotoBtn) {
        addPhotoBtn.textContent = t('settings.selectPhotos');
        addPhotoBtn.disabled = wallpaperImportInProgress;
      }
      if (addFolderBtn) {
        addFolderBtn.textContent = t('settings.selectFolder');
        addFolderBtn.disabled = wallpaperImportInProgress;
      }
      if (dropHint) dropHint.textContent = t('wallpaper.dropHint');
      return;
    }

    const existingThumbs = Array.from(wallpaperGallery.querySelectorAll('.wallpaper-thumb'));
    const sameOrder = wallpaperGallery.children.length === total
      && existingThumbs.length === total
      && settings.wallpapers.every((item, index) => wallpaperGallery.children[index]?.dataset?.id === item.id);

    if (sameOrder) {
      settings.wallpapers.forEach((item, index) => {
        updateThumbElement(existingThumbs[index], item, index, total);
      });
      return;
    }

    const validIds = new Set(settings.wallpapers.map((item) => item.id));
    const existingById = new Map();
    existingThumbs.forEach((thumb) => {
      const id = thumb.dataset.id;
      if (!id || !validIds.has(id) || existingById.has(id)) {
        const img = thumb.querySelector('img');
        if (img) thumbnailObserver.unobserve(img);
        if (id && !validIds.has(id)) revokeThumbnailObjectUrl(id);
        thumb.remove();
      } else {
        existingById.set(id, thumb);
      }
    });

    Array.from(wallpaperGallery.children).forEach((child) => {
      if (!child.classList.contains('wallpaper-thumb')) child.remove();
    });

    settings.wallpapers.forEach((wallpaper, index) => {
      let thumb = existingById.get(wallpaper.id);
      if (thumb) {
        updateThumbElement(thumb, wallpaper, index, total);
      } else {
        const created = createThumbElement(wallpaper, index, total);
        thumb = created.thumb;
        const inlineAsset = wallpaperAssets.isSafeImageAsset?.(wallpaper.data) || wallpaperAssets.isSafeImageDataUrl(wallpaper.data);
        const cached = wallpaperAssets.getCachedThumbnail(wallpaper.id);
        if (!inlineAsset && !cached) thumbnailObserver.observe(created.img);
      }
      const currentAtPosition = wallpaperGallery.children[index];
      if (currentAtPosition !== thumb) {
        wallpaperGallery.insertBefore(thumb, currentAtPosition || null);
      }
    });
  }

  function closeWallpaperAddMenu(restoreFocus = false) {
    if (!wallpaperAddMenu || !wallpaperAddBtn) return;
    wallpaperAddMenu.hidden = true;
    wallpaperAddBtn.setAttribute('aria-expanded', 'false');
    if (restoreFocus && !wallpaperAddBtn.disabled) wallpaperAddBtn.focus();
  }

  function openWallpaperAddMenu(focusIndex = 0) {
    if (!wallpaperAddMenu || !wallpaperAddBtn || wallpaperAddBtn.disabled) return;
    wallpaperAddMenu.hidden = false;
    wallpaperAddBtn.setAttribute('aria-expanded', 'true');
    const items = getFocusableElements(wallpaperAddMenu);
    const target = items[Math.max(0, Math.min(focusIndex, items.length - 1))];
    if (target) target.focus();
  }

  function clearFileDropState() {
    fileDragDepth = 0;
    wallpaperLibraryPanel?.classList.remove('is-file-drop-active');
  }

  function setWallpaperSelectionMode(enabled) {
    wallpaperSelectionMode = Boolean(enabled && settings.wallpapers.length > 0 && !wallpaperImportInProgress);
    selectedWallpaperIds.clear();
    clearFileDropState();
    closeWallpaperAddMenu(false);
    renderWallpaperGallery();
    syncWallpaperControls();
  }

  function setWallpaperSubView(view, focusTab = false) {
    const nextView = view === 'preferences' || view === 'library' ? view : 'bing';
    if (wallpaperSubView !== nextView) {
      setWallpaperSelectionMode(false);
      wallpaperPane?.closest('.settings-panes')?.scrollTo(0, 0);
    }
    wallpaperSubView = nextView;
    clearFileDropState();
    closeWallpaperAddMenu(false);
    const targetPanel = nextView === 'preferences'
      ? wallpaperPreferencesPanel
      : (nextView === 'library' ? wallpaperLibraryPanel : wallpaperBingPanel);
    const targetWasHidden = Boolean(targetPanel?.hidden);
    if (wallpaperLibraryPanel) wallpaperLibraryPanel.hidden = nextView !== 'library';
    if (wallpaperBingPanel) wallpaperBingPanel.hidden = nextView !== 'bing';
    if (wallpaperPreferencesPanel) wallpaperPreferencesPanel.hidden = nextView !== 'preferences';
    if (wallpaperTabs) {
      wallpaperTabs.querySelectorAll('[role="tab"]').forEach((tab) => {
        const selected = tab.dataset.wallpaperTab === nextView;
        tab.classList.toggle('active', selected);
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
        if (selected && focusTab) tab.focus();
      });
      syncSegmentedIndicator(wallpaperTabs);
    }
    renderWallpaperGallery();
    syncWallpaperControls();
    onSubViewChange?.(nextView);
    if (targetPanel && targetWasHidden) {
      syncContainerSegmentedIndicators(targetPanel, { instant: true });
    }
  }

  function openWallpaperDeleteConfirm(ids, returnFocus = document.activeElement) {
    const validIds = Array.from(new Set(ids)).filter((id) => settings.wallpapers.some((item) => item.id === id));
    if (!validIds.length || wallpaperDeleteInProgress) return;
    pendingWallpaperDeleteIds = validIds;
    wallpaperDeleteReturnFocus = returnFocus;
    panel.inert = true;
    wallpaperConfirmTitle.textContent = t('wallpaper.confirmDeleteTitle');
    wallpaperConfirmMessage.textContent = t('wallpaper.confirmDeleteMessage', { count: validIds.length });
    wallpaperConfirmSubmit.textContent = t('wallpaper.confirmDeleteSubmit');
    wallpaperConfirmCancel.disabled = false;
    wallpaperConfirmSubmit.disabled = false;
    openAnimatedLayer(wallpaperConfirmDialog, wallpaperConfirmOverlay, () => {
      wallpaperConfirmCancel.focus();
    });
  }

  function closeWallpaperDeleteConfirm(restoreFocus = true, fallbackTargets = null) {
    if (wallpaperDeleteInProgress) return;
    const timeout = prefersReducedMotion() ? 170 : 230;
    closeAnimatedLayer(wallpaperConfirmDialog, wallpaperConfirmOverlay, timeout, () => {
      panel.inert = false;
      pendingWallpaperDeleteIds = [];
      if (restoreFocus) {
        const emptyAddBtn = document.getElementById('wallpaper-empty-add-btn');
        const targets = fallbackTargets
          ? [wallpaperDeleteReturnFocus, ...fallbackTargets]
          : [wallpaperDeleteReturnFocus, wallpaperAddBtn, emptyAddBtn, closeBtn];
        focusWhenAvailable(targets);
      }
      wallpaperDeleteReturnFocus = null;
    });
  }

  async function removeWallpapers(ids) {
    const result = await updateLibrary(() => wallpaperAssets.removeWallpapers(ids), false);
    return result
      ? { deletedCount: result.deletedCount, failedCount: 0 }
      : { deletedCount: 0, failedCount: ids.length };
  }

  function formatImportResultToast({ added, skipped, limited, failed }) {
    const parts = [];
    if (added > 0) parts.push(t('toast.partAdded', { count: added }));
    if (skipped > 0) parts.push(t('toast.partSkipped', { count: skipped }));
    if (limited > 0) parts.push(t('toast.partLimited', { count: limited }));
    if (failed > 0) parts.push(t('toast.partFailed', { count: failed }));
    if (!parts.length) return t('toast.wallpaperImportNone');
    return t('toast.wallpaperImportSummary', { details: parts.join(t('toast.listSeparator')) });
  }

  function formatDeleteResultToast({ deleted, failed }) {
    const parts = [];
    if (deleted > 0) parts.push(t('toast.partDeleted', { count: deleted }));
    if (failed > 0) parts.push(t('toast.partFailed', { count: failed }));
    if (!parts.length) return t('toast.wallpaperDeleteSummary', { details: t('toast.partDeleted', { count: 0 }) });
    return t('toast.wallpaperDeleteSummary', { details: parts.join(t('toast.listSeparator')) });
  }

  async function executeWallpaperDelete() {
    if (wallpaperDeleteInProgress || !pendingWallpaperDeleteIds.length) return;
    wallpaperDeleteInProgress = true;
    wallpaperConfirmCancel.disabled = true;
    wallpaperConfirmSubmit.disabled = true;
    wallpaperConfirmSubmit.textContent = t('wallpaper.deleting');
    syncWallpaperControls();
    const result = await removeWallpapers(pendingWallpaperDeleteIds);
    wallpaperDeleteInProgress = false;
    selectedWallpaperIds.clear();
    wallpaperSelectionMode = settings.wallpapers.length > 0;
    renderWallpaperGallery();
    syncWallpaperControls();
    wallpaperConfirmCancel.disabled = false;
    wallpaperConfirmSubmit.disabled = false;
    closeWallpaperDeleteConfirm(true, [
      wallpaperManageDoneBtn,
      wallpaperSelectAllBtn,
      wallpaperAddBtn,
      document.getElementById('wallpaper-empty-add-btn'),
      closeBtn,
    ]);
    showToast(
      formatDeleteResultToast({ deleted: result.deletedCount, failed: result.failedCount }),
      { isError: result.failedCount > 0 },
    );
  }

  function toggleWallpaperSelection(id) {
    if (selectedWallpaperIds.has(id)) selectedWallpaperIds.delete(id);
    else selectedWallpaperIds.add(id);
    renderWallpaperGallery();
    syncWallpaperControls();
  }

  function announceWallpaperPosition(id, position) {
    if (!wallpaperReorderStatus) return;
    const wallpaper = settings.wallpapers.find((item) => item.id === id);
    if (!wallpaper) return;
    wallpaperReorderStatus.textContent = '';
    requestAnimationFrame(() => {
      wallpaperReorderStatus.textContent = t('wallpaper.reorderPosition', {
        name: wallpaper.name,
        position: position + 1,
        total: settings.wallpapers.length,
      });
    });
  }

  function focusWallpaperHandleAfterRender(id) {
    requestAnimationFrame(() => {
      const handle = wallpaperGallery.querySelector(`.wallpaper-thumb[data-id="${CSS.escape(id)}"] .wallpaper-reorder-handle`);
      if (handle) handle.focus();
    });
  }

  async function reorderWallpaperToIndex(id, targetIndex, restoreHandleFocus = false) {
    const from = settings.wallpapers.findIndex((item) => item.id === id);
    if (from < 0) return;
    const to = Math.max(0, Math.min(targetIndex, settings.wallpapers.length - 1));
    if (from === to) return;
    const neighbor = settings.wallpapers[to].id;
    const result = await updateLibrary(() => wallpaperAssets.reorder(id, neighbor, from < to));
    if (result?.changed) announceWallpaperPosition(id, settings.wallpapers.findIndex((item) => item.id === id));
    if (restoreHandleFocus) focusWallpaperHandleAfterRender(id);
  }

  function reorderWallpaperAtBoundary(id, boundaryIndex) {
    const from = settings.wallpapers.findIndex((item) => item.id === id);
    if (from < 0) return from;
    let target = Math.max(0, Math.min(boundaryIndex, settings.wallpapers.length));
    if (from < target) target -= 1;
    return reorderWallpaperToIndex(id, target, false);
  }

  function clearWallpaperDragIndicators() {
    wallpaperGallery.querySelectorAll('.dragging, .drag-before, .drag-after').forEach((thumb) => {
      thumb.classList.remove('dragging', 'drag-before', 'drag-after');
    });
    draggedWallpaperBoundary = -1;
  }

  function isWallpaperFile(file) {
    return /\.(jpg|jpeg|png|webp|avif|gif|bmp|svg)$/i.test(file.name) || /^image\//i.test(file.type || '');
  }

  function readFourCC(bytes, offset) {
    if (offset + 4 > bytes.length) return '';
    return String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3],
    );
  }

  function detectImageMimeFromBytes(bytes) {
    if (!bytes || bytes.length < 2) return '';
    if (bytes.length >= 8
      && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
      return 'image/png';
    }
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
    if (bytes.length >= 6 && readFourCC(bytes, 0) === 'GIF8'
      && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) {
      return 'image/gif';
    }
    if (bytes.length >= 12 && readFourCC(bytes, 0) === 'RIFF' && readFourCC(bytes, 8) === 'WEBP') {
      return 'image/webp';
    }
    if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
      return 'image/bmp';
    }
    if (bytes.length >= 16 && readFourCC(bytes, 4) === 'ftyp') {
      const boxSize = ((bytes[0] << 24) >>> 0) + (bytes[1] << 16) + (bytes[2] << 8) + bytes[3];
      let majorOffset = 8;
      let compatOffset = 16;
      let end = bytes.length;
      if (boxSize === 1) {
        if (bytes.length < 24) return '';
        majorOffset = 16;
        compatOffset = 24;
      } else if (boxSize === 0) {
        end = bytes.length;
      } else if (boxSize >= 16) {
        end = Math.min(bytes.length, boxSize);
      } else {
        return '';
      }
      const majorBrand = readFourCC(bytes, majorOffset);
      if (majorBrand === 'avif' || majorBrand === 'avis') {
        return 'image/avif';
      }
      for (let offset = compatOffset; offset + 4 <= end; offset += 4) {
        const brand = readFourCC(bytes, offset);
        if (brand === 'avif' || brand === 'avis') {
          return 'image/avif';
        }
      }
    }
    return '';
  }

  async function readFileHeaderBytes(file, maxBytes = 128) {
    if (!file || typeof file.slice !== 'function') return new Uint8Array(0);
    const head = file.slice(0, maxBytes);
    if (typeof head.arrayBuffer === 'function') {
      return new Uint8Array(await head.arrayBuffer());
    }
    const buffer = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('Failed to read file header'));
      reader.readAsArrayBuffer(head);
    });
    return new Uint8Array(buffer || 0);
  }

  async function normalizeWallpaperBlobForRead(file) {
    const rawMime = String(file?.type || '').split(';')[0].trim().toLowerCase();
    if (rawMime && rawMime !== 'application/octet-stream') {
      return file;
    }
    const headerBytes = await readFileHeaderBytes(file, 128);
    const detectedMime = detectImageMimeFromBytes(headerBytes);
    if (!detectedMime) {
      return file;
    }
    if (typeof file.slice === 'function') {
      return file.slice(0, file.size, detectedMime);
    }
    return new Blob([file], { type: detectedMime });
  }

  async function importWallpaperFiles(fileList, source) {
    if (wallpaperImportInProgress) return;
    const selectedFiles = Array.from(fileList || []);
    if (!selectedFiles.length) return;
    if (!wallpaperPolicy) {
      showToast(t('error.wallpaperImportUnavailable'), { isError: true });
      return;
    }

    const naturalSort = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    let files = selectedFiles.filter(isWallpaperFile);
    if (source === 'folder') {
      files = files.sort((a, b) => naturalSort.compare(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name));
    }

    const batchValidation = wallpaperPolicy.validateBatch(files);
    if (!batchValidation.ok) {
      showToast(t(batchValidation.reason === 'too_many_files'
        ? 'error.wallpaperBatchCount'
        : 'error.wallpaperBatchSize', {
        limit: batchValidation.reason === 'too_many_files'
          ? wallpaperPolicy.LIMITS.maxBatchFiles
          : '1 GiB',
      }), { isError: true });
      return;
    }

    const activate = source === 'photo' && files.length === 1;
    let added = 0;
    let skipped = selectedFiles.length - files.length;
    let limited = 0;
    let failed = 0;
    let latest;

    wallpaperImportInProgress = true;
    wallpaperImportProgress = { current: 0, total: files.length };
    closeWallpaperAddMenu(false);
    syncWallpaperControls();

    try {
      await ensureLibrary();
      for (const [index, file] of files.entries()) {
        wallpaperImportProgress = { current: index + 1, total: files.length };
        syncWallpaperControls();
        if (!wallpaperPolicy.validateFile(file).ok) {
          limited += 1;
          continue;
        }

        try {
          const readableBlob = await normalizeWallpaperBlobForRead(file);
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(readableBlob);
          });
          const processed = await compressImage(dataUrl, getTargetWallpaperMaxEdge());
          if (!wallpaperPolicy.validateFile(file, processed.sourceWidth, processed.sourceHeight).ok) {
            limited += 1;
            continue;
          }
          const { brightness, complexity, thumbnail } = await analyzeWallpaperImage(
            processed.image || processed.data,
            true,
          );
          if (brightness < 0) throw new Error('Failed to analyze wallpaper');
          const result = await wallpaperAssets.addWallpaper({
            id: crypto.randomUUID(),
            data: processed.data,
            name: file.name,
            sourcePath: wallpaperPolicy.getImportPath(file, source),
            brightness,
            complexity,
            createdAt: Date.now(),
          }, thumbnail, activate);
          latest = result.state;
          if (result.duplicate) skipped += 1;
          else added += 1;
        } catch (_) {
          failed += 1;
        }
      }
    } catch (error) {
      console.error('Wallpaper import failed', error);
      failed += files.length;
    } finally {
      wallpaperImportInProgress = false;
      wallpaperImportProgress = { current: 0, total: 0 };
      applyLibrary(latest);
      onSyncUI();
    }

    showToast(
      formatImportResultToast({ added, skipped, limited, failed }),
      { isError: limited > 0 || failed > 0 },
    );
  }

  wallpaperAddBtn.addEventListener('click', () => {
    if (wallpaperAddMenu.hidden) openWallpaperAddMenu(0);
    else closeWallpaperAddMenu(true);
  });

  wallpaperAddBtn.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      openWallpaperAddMenu(0);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      openWallpaperAddMenu(getFocusableElements(wallpaperAddMenu).length - 1);
    }
  });

  wallpaperAddMenu.addEventListener('keydown', (event) => {
    const items = getFocusableElements(wallpaperAddMenu);
    const currentIndex = items.indexOf(document.activeElement);
    let nextIndex = currentIndex;
    if (event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % items.length;
    else if (event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + items.length) % items.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = items.length - 1;
    else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeWallpaperAddMenu(true);
      return;
    } else if (event.key === 'Tab') {
      closeWallpaperAddMenu(false);
      return;
    } else {
      return;
    }
    event.preventDefault();
    if (items[nextIndex]) items[nextIndex].focus();
  });

  wallpaperPhotoBtn.addEventListener('click', () => {
    closeWallpaperAddMenu(true);
    wallpaperPhotoInput.click();
  });

  wallpaperPhotoInput.addEventListener('change', async () => {
    const files = wallpaperPhotoInput.files;
    if (files && files.length) await importWallpaperFiles(files, 'photo');
    wallpaperPhotoInput.value = '';
    focusWhenAvailable(wallpaperAddBtn, wallpaperSelectModeBtn, document.getElementById('wallpaper-empty-add-btn'));
  });

  wallpaperFolderBtn.addEventListener('click', () => {
    closeWallpaperAddMenu(true);
    wallpaperFolderInput.click();
  });

  wallpaperFolderInput.addEventListener('change', async () => {
    const files = wallpaperFolderInput.files;
    if (files && files.length) await importWallpaperFiles(files, 'folder');
    wallpaperFolderInput.value = '';
    focusWhenAvailable(
      wallpaperAddBtn,
      wallpaperSelectModeBtn,
      document.getElementById('wallpaper-empty-folder-btn'),
      document.getElementById('wallpaper-empty-add-btn'),
    );
  });

  document.addEventListener('pointerdown', (event) => {
    if (!wallpaperAddMenu.hidden && !event.target.closest('.wallpaper-add-menu-wrap')) {
      closeWallpaperAddMenu(false);
    }
  });

  wallpaperGallery.addEventListener('click', (e) => {
    const emptyAction = e.target.closest('[data-empty-action]')?.dataset.emptyAction;
    if (emptyAction === 'photo') {
      if (!wallpaperImportInProgress) wallpaperPhotoInput.click();
      return;
    }
    if (emptyAction === 'folder') {
      if (!wallpaperImportInProgress) wallpaperFolderInput.click();
      return;
    }
    const thumb = e.target.closest('.wallpaper-thumb');
    if (!thumb) return;
    const id = thumb.dataset.id;
    const action = e.target.closest('[data-wallpaper-action]')?.dataset.wallpaperAction;
    if (action !== 'activate') return;

    if (wallpaperSelectionMode) {
      toggleWallpaperSelection(id);
      return;
    }
    onLocalSourceActivated?.();
    updateLibrary(() => wallpaperAssets.activate(id));
  });

  function isExternalFileDrag(event) {
    if (draggedWallpaperId || wallpaperImportInProgress || wallpaperSelectionMode) return false;
    const types = Array.from(event.dataTransfer?.types || []);
    return types.includes('Files');
  }

  if (wallpaperLibraryPanel) {
    wallpaperLibraryPanel.addEventListener('dragenter', (event) => {
      if (!isExternalFileDrag(event)) return;
      event.preventDefault();
      fileDragDepth += 1;
      wallpaperLibraryPanel.classList.add('is-file-drop-active');
    });
    wallpaperLibraryPanel.addEventListener('dragover', (event) => {
      if (!isExternalFileDrag(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      wallpaperLibraryPanel.classList.add('is-file-drop-active');
    });
    wallpaperLibraryPanel.addEventListener('dragleave', (event) => {
      if (!isExternalFileDrag(event)) return;
      fileDragDepth = Math.max(0, fileDragDepth - 1);
      if (fileDragDepth === 0) clearFileDropState();
    });
    wallpaperLibraryPanel.addEventListener('drop', (event) => {
      if (!isExternalFileDrag(event)) return;
      event.preventDefault();
      clearFileDropState();
      const files = event.dataTransfer?.files;
      if (files && files.length) importWallpaperFiles(files, 'photo');
    });
  }

  wallpaperGallery.addEventListener('keydown', (event) => {
    const handle = event.target.closest('.wallpaper-reorder-handle');
    if (!handle || !wallpaperSelectionMode) return;
    const thumb = handle.closest('.wallpaper-thumb');
    const id = thumb ? thumb.dataset.id : '';
    const from = settings.wallpapers.findIndex((item) => item.id === id);
    if (from < 0) return;
    let target = from;
    if (['ArrowLeft', 'ArrowUp'].includes(event.key)) target = Math.max(0, from - 1);
    else if (['ArrowRight', 'ArrowDown'].includes(event.key)) target = Math.min(settings.wallpapers.length - 1, from + 1);
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = settings.wallpapers.length - 1;
    else return;
    event.preventDefault();
    reorderWallpaperToIndex(id, target, true);
  });

  wallpaperGallery.addEventListener('dragstart', (e) => {
    const handle = e.target.closest('.wallpaper-reorder-handle');
    const thumb = handle ? handle.closest('.wallpaper-thumb') : null;
    if (!thumb || !wallpaperSelectionMode || wallpaperImportInProgress) {
      e.preventDefault();
      return;
    }
    draggedWallpaperId = thumb.dataset.id;
    thumb.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', draggedWallpaperId);
  });

  wallpaperGallery.addEventListener('dragover', (e) => {
    const thumb = e.target.closest('.wallpaper-thumb');
    if (!thumb || !draggedWallpaperId || thumb.dataset.id === draggedWallpaperId) return;
    e.preventDefault();
    wallpaperGallery.querySelectorAll('.drag-before, .drag-after').forEach((item) => item.classList.remove('drag-before', 'drag-after'));
    const rect = thumb.getBoundingClientRect();
    const columns = getComputedStyle(wallpaperGallery).gridTemplateColumns.split(/\s+/).length;
    const after = columns === 1 ? e.clientY >= rect.top + rect.height / 2 : e.clientX >= rect.left + rect.width / 2;
    thumb.classList.add(after ? 'drag-after' : 'drag-before');
    const targetIndex = settings.wallpapers.findIndex((item) => item.id === thumb.dataset.id);
    draggedWallpaperBoundary = targetIndex + (after ? 1 : 0);
    e.dataTransfer.dropEffect = 'move';
  });

  wallpaperGallery.addEventListener('dragleave', (e) => {
    const thumb = e.target.closest('.wallpaper-thumb');
    if (thumb && !thumb.contains(e.relatedTarget)) thumb.classList.remove('drag-before', 'drag-after');
  });

  wallpaperGallery.addEventListener('drop', (e) => {
    if (!draggedWallpaperId || draggedWallpaperBoundary < 0) return;
    e.preventDefault();
    const movedId = draggedWallpaperId;
    const boundary = draggedWallpaperBoundary;
    draggedWallpaperId = '';
    clearWallpaperDragIndicators();
    reorderWallpaperAtBoundary(movedId, boundary);
  });

  wallpaperGallery.addEventListener('dragend', () => {
    draggedWallpaperId = '';
    clearWallpaperDragIndicators();
  });

  if (localUseSourceBtn) {
    localUseSourceBtn.addEventListener('click', () => {
      onLocalSourceActivated?.();
      updateLibrary(() => wallpaperAssets.useSource('local'));
    });
  }

  if (localSwitchModeOptions) {
    localSwitchModeOptions.addEventListener('click', (e) => {
      const opt = e.target.closest('.theme-option');
      if (!opt || opt.disabled) return;
      updateLibrary(() => wallpaperAssets.setLocalSwitchConfig({ localSwitchMode: opt.dataset.localSwitchMode }));
    });
    enableRadioKeyboard(localSwitchModeOptions, '.theme-option');
  }

  if (localRotationIntervalOptions) {
    localRotationIntervalOptions.addEventListener('click', (e) => {
      const opt = e.target.closest('.theme-option');
      if (!opt || opt.disabled) return;
      updateLibrary(() => wallpaperAssets.setLocalSwitchConfig({
        localRotationInterval: opt.dataset.localRotationInterval,
      }));
    });
    enableRadioKeyboard(localRotationIntervalOptions, '.theme-option');
  }

  if (localRotationOrderOptions) {
    localRotationOrderOptions.addEventListener('click', (e) => {
      const opt = e.target.closest('.theme-option');
      if (!opt || opt.disabled) return;
      updateLibrary(() => wallpaperAssets.setLocalSwitchConfig({
        localRotationOrder: opt.dataset.localRotationOrder,
      }));
    });
    enableRadioKeyboard(localRotationOrderOptions, '.theme-option');
  }

  if (wallpaperSelectModeBtn) {
    wallpaperSelectModeBtn.addEventListener('click', () => {
      setWallpaperSelectionMode(true);
    });
  }

  if (wallpaperSelectAllBtn) {
    wallpaperSelectAllBtn.addEventListener('click', () => {
      const allSelected = settings.wallpapers.length > 0 && selectedWallpaperIds.size === settings.wallpapers.length;
      selectedWallpaperIds.clear();
      if (!allSelected) settings.wallpapers.forEach((item) => selectedWallpaperIds.add(item.id));
      renderWallpaperGallery();
      syncWallpaperControls();
    });
  }

  if (wallpaperDeleteSelectedBtn) {
    wallpaperDeleteSelectedBtn.addEventListener('click', () => {
      openWallpaperDeleteConfirm(Array.from(selectedWallpaperIds), wallpaperDeleteSelectedBtn);
    });
  }

  if (wallpaperManageDoneBtn) {
    wallpaperManageDoneBtn.addEventListener('click', () => {
      setWallpaperSelectionMode(false);
      focusWhenAvailable(wallpaperSelectModeBtn, wallpaperAddBtn, document.getElementById('wallpaper-empty-add-btn'));
    });
  }

  if (wallpaperTabs) {
    wallpaperTabs.addEventListener('click', (event) => {
      const tab = event.target.closest('[role="tab"]');
      if (tab) setWallpaperSubView(tab.dataset.wallpaperTab, false);
    });
    wallpaperTabs.addEventListener('keydown', (event) => {
      const tabs = Array.from(wallpaperTabs.querySelectorAll('[role="tab"]'));
      const currentIndex = tabs.indexOf(event.target.closest('[role="tab"]'));
      if (currentIndex < 0) return;
      let nextIndex = currentIndex;
      if (['ArrowRight', 'ArrowDown'].includes(event.key)) nextIndex = (currentIndex + 1) % tabs.length;
      else if (['ArrowLeft', 'ArrowUp'].includes(event.key)) nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = tabs.length - 1;
      else return;
      event.preventDefault();
      setWallpaperSubView(tabs[nextIndex].dataset.wallpaperTab, true);
    });
  }

  wallpaperConfirmCancel.addEventListener('click', () => closeWallpaperDeleteConfirm(true));
  wallpaperConfirmSubmit.addEventListener('click', executeWallpaperDelete);
  wallpaperConfirmOverlay.addEventListener('click', () => closeWallpaperDeleteConfirm(true));

  function handleEscape() {
    if (!wallpaperConfirmDialog.hasAttribute('hidden')) {
      closeWallpaperDeleteConfirm(true);
      return true;
    }
    if (!wallpaperAddMenu.hidden) {
      closeWallpaperAddMenu(true);
      return true;
    }
    if (wallpaperSelectionMode) {
      setWallpaperSelectionMode(false);
      focusWhenAvailable(wallpaperSelectModeBtn, wallpaperAddBtn, document.getElementById('wallpaper-empty-add-btn'));
      return true;
    }
    return false;
  }

  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) revokeAllThumbnailObjectUrls();
  });

  return {
    reconcileState,
    renderWallpaperGallery,
    syncWallpaperControls,
    setWallpaperSubView,
    setWallpaperSelectionMode,
    closeWallpaperAddMenu,
    handleEscape,
    isConfirmOpen: () => !wallpaperConfirmDialog.hasAttribute('hidden'),
    confirmDialog: wallpaperConfirmDialog,
  };
}
