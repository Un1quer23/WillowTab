const WALLPAPER_CONTROL_TARGET = 3.0;
const WALLPAPER_TIME_LARGE_TARGET = 3.0;
const WALLPAPER_TIME_SMALL_TARGET = 4.5;
// Allow for the glass reflection and 8-bit alpha rounding on the rendered surface.
const WALLPAPER_TEXT_TARGET = 5.1;
const WALLPAPER_MOTTO_TARGET = 5.05;
// Stay safely below Chromium's 2 MiB (2,097,152 B) CSS custom property limit (CSSVariableData::kMaxVariableBytes).
const MAX_CSS_WALLPAPER_VAR_CHARS = 1_500_000;

export function getTargetWallpaperMaxEdge() {
  const screenWidth = Number(globalThis.screen?.width) || 1920;
  const screenHeight = Number(globalThis.screen?.height) || 1080;
  const dpr = Math.max(1, Number(globalThis.devicePixelRatio) || 1);
  const physicalLongEdge = Math.round(Math.max(screenWidth, screenHeight) * dpr);
  return Math.min(3840, Math.max(1920, physicalLongEdge));
}

export async function compressImage(source, maxEdge = 1920) {
  const assets = window.__wallpaperAssets;
  const blob = assets.isSafeImageBlob(source);
  if (!blob && !assets.isSafeImageDataUrl(source)) throw new Error('Unsafe wallpaper asset');
  const image = new Image();
  const url = blob ? URL.createObjectURL(source) : source;
  try {
    image.src = url;
    await image.decode();
    const { naturalWidth: sourceWidth, naturalHeight: sourceHeight } = image;
    if (!sourceWidth || !sourceHeight) throw new Error('Invalid wallpaper image dimensions');
    const maxPixels = window.__willowWallpaperPolicy?.LIMITS?.maxPixels || 64_000_000;
    if (sourceWidth * sourceHeight > maxPixels) throw new Error('Wallpaper exceeds pixel limit');
    const longEdge = Math.max(sourceWidth, sourceHeight);
    if (longEdge <= maxEdge) return { data: source, sourceWidth, sourceHeight, image };

    const scale = maxEdge / longEdge;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(sourceWidth * scale));
    canvas.height = Math.max(1, Math.round(sourceHeight * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.85));
    if (!data) throw new Error('Wallpaper encoding failed');
    return { data, sourceWidth, sourceHeight };
  } finally {
    if (blob) URL.revokeObjectURL(url);
  }
}

function summarizeImageData(imageData, width, height) {
  let total = 0;
  let totalR = 0;
  let totalG = 0;
  let totalB = 0;
  const pixels = imageData.data;
  const samples = new Float64Array(pixels.length / 4);
  let lowIndex = 0;
  let highIndex = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const color = { r: pixels[i], g: pixels[i + 1], b: pixels[i + 2] };
    const value = (0.299 * color.r + 0.587 * color.g + 0.114 * color.b) / 255;
    const index = i / 4;
    samples[index] = value;
    if (value < samples[lowIndex]) lowIndex = index;
    if (value >= samples[highIndex]) highIndex = index;
    total += value;
    totalR += color.r;
    totalG += color.g;
    totalB += color.b;
  }
  const brightness = samples.length ? total / samples.length : -1;
  const color = samples.length
    ? { r: totalR / samples.length, g: totalG / samples.length, b: totalB / samples.length }
    : null;
  let variance = 0;
  let neighborDiff = 0;
  let neighborCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const value = samples[index];
      variance += (value - brightness) ** 2;
      if (x + 1 < width) {
        neighborDiff += Math.abs(value - samples[index + 1]);
        neighborCount++;
      }
      if (y + 1 < height) {
        neighborDiff += Math.abs(value - samples[index + width]);
        neighborCount++;
      }
    }
  }
  const deviation = samples.length ? Math.sqrt(variance / samples.length) : 0;
  const texture = neighborCount ? neighborDiff / neighborCount : 0;
  const complexity = Math.min(1, Math.max(0, deviation * 1.35 + texture * 2.4));
  const colorAt = (i) => samples.length
    ? { r: pixels[4 * i], g: pixels[4 * i + 1], b: pixels[4 * i + 2] } : null;
  return {
    brightness,
    complexity,
    color,
    lowBrightness: samples[lowIndex] ?? brightness,
    highBrightness: samples[highIndex] ?? brightness,
    lowColor: colorAt(lowIndex),
    highColor: colorAt(highIndex),
  };
}

export async function analyzeWallpaperImage(sourceOrImage, includeThumbnail = false) {
  const wallpaperAssets = window.__wallpaperAssets;
  let tempObjectUrl = '';
  try {
    let image = sourceOrImage;
    if (wallpaperAssets?.isSafeImageBlob?.(sourceOrImage)) {
      if (typeof URL?.createObjectURL !== 'function') return { brightness: -1, complexity: 0 };
      tempObjectUrl = URL.createObjectURL(sourceOrImage);
      image = new Image();
      image.src = tempObjectUrl;
      await image.decode();
    } else if (typeof sourceOrImage === 'string') {
      if (!wallpaperAssets?.isSafeImageUrl?.(sourceOrImage) && !wallpaperAssets?.isSafeImageDataUrl?.(sourceOrImage)) {
        return { brightness: -1, complexity: 0 };
      }
      image = new Image();
      image.src = sourceOrImage;
      await image.decode();
    }
    if (!image || !image.naturalWidth || !image.naturalHeight) {
      return { brightness: -1, complexity: 0 };
    }
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--wallpaper-background-color').trim() || '#1a1a1a';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(image, 0, 0, size, size);
    const analysis = summarizeImageData(ctx.getImageData(0, 0, size, size), size, size);
    if (includeThumbnail && wallpaperAssets) {
      try { analysis.thumbnail = wallpaperAssets.makeThumbnail(image); } catch (_) {}
    }
    return analysis;
  } catch (_) {
    return { brightness: -1, complexity: 0 };
  } finally {
    if (tempObjectUrl) {
      try { URL.revokeObjectURL(tempObjectUrl); } catch (_) {}
    }
  }
}

export function createWallpaperView({ settings, updateLibrary, onLibraryApplied, isPanelVisible }) {
  const wallpaperAssets = window.__wallpaperAssets;
  const { ROTATION_INTERVALS } = wallpaperAssets;

  let wallpaperApplyToken = 0;
  let wallpaperRotationTimer = null;
  let activeWallpaperId = '';
  let activeWallpaperData = '';
  let activeWallpaperImage = null;
  let activeWallpaperDominantColor = null;
  let activeWallpaperObjectUrl = '';
  const layerObjectUrls = new WeakMap();
  const activeLayerUrls = new Set();
  let wallpaperSurfaceAnalysisToken = 0;
  let engineMenuToken = 0;
  let clearBackdrop = null;
  let searchBarState = null;
  let alternateGlass = null;
  let resizeSyncTimer = null;
  let finishWallpaperFade = null;

  function safeRevokeObjectUrl(url) {
    if (!url) return;
    try {
      URL.revokeObjectURL(url);
    } catch (_) {}
  }

  function revokeWallpaperObjectUrl() {
    if (!activeWallpaperObjectUrl) return;
    safeRevokeObjectUrl(activeWallpaperObjectUrl);
    activeWallpaperObjectUrl = '';
  }

  function registerLayerObjectUrl(imgEl, url) {
    if (!imgEl || !url) return;
    layerObjectUrls.set(imgEl, url);
    activeLayerUrls.add(url);
  }

  function revokeLayerObjectUrl(imgEl) {
    if (!imgEl || !layerObjectUrls.has(imgEl)) return;
    const url = layerObjectUrls.get(imgEl);
    layerObjectUrls.delete(imgEl);
    activeLayerUrls.delete(url);
    safeRevokeObjectUrl(url);
  }

  function revokeAllLayerObjectUrls() {
    for (const url of activeLayerUrls) {
      safeRevokeObjectUrl(url);
    }
    activeLayerUrls.clear();
  }

  function dataUrlToBlob(dataUrl) {
    const commaIndex = dataUrl.indexOf(',');
    if (commaIndex < 0) return null;
    const header = dataUrl.slice(0, commaIndex);
    const base64 = dataUrl.slice(commaIndex + 1);
    const mimeMatch = /^data:([^;]+);base64$/i.exec(header);
    if (!mimeMatch) return null;
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeMatch[1] });
  }

  function clearCssWallpaper() {
    revokeWallpaperObjectUrl();
    document.body.style.removeProperty('--wallpaper');
    document.documentElement.style.removeProperty('--wallpaper-ambient-color');
  }

  function setCssWallpaperUrl(cssUrl, { isObjectUrl = false, predecode = false } = {}) {
    if (!cssUrl) return false;
    const cssValue = `url("${cssUrl}")`;
    if (document.body.style.getPropertyValue('--wallpaper').trim() === cssValue) {
      return true;
    }
    const previousObjectUrl = activeWallpaperObjectUrl;
    document.body.style.setProperty('--wallpaper', cssValue);
    const applied = Boolean(document.body.style.getPropertyValue('--wallpaper').trim());
    if (!applied) {
      if (isObjectUrl) {
        try { URL.revokeObjectURL(cssUrl); } catch (_) {}
      }
      return false;
    }
    activeWallpaperObjectUrl = isObjectUrl ? cssUrl : '';
    if (previousObjectUrl && previousObjectUrl !== activeWallpaperObjectUrl) {
      try { URL.revokeObjectURL(previousObjectUrl); } catch (_) {}
    }
    if (predecode && typeof Image === 'function') {
      const predecodeImg = new Image();
      predecodeImg.decoding = 'async';
      predecodeImg.src = cssUrl;
    }
    return true;
  }

  function applyCssWallpaper(rawAsset, previewCandidate = '') {
    const isBlobAsset = Boolean(wallpaperAssets?.isSafeImageBlob?.(rawAsset));
    const normalizedRaw = typeof rawAsset === 'string' ? rawAsset.replace(/\s+/g, '') : '';
    const safeCandidate = typeof previewCandidate === 'string'
      ? previewCandidate.replace(/\s+/g, '')
      : '';
    if (safeCandidate
      && safeCandidate.length <= MAX_CSS_WALLPAPER_VAR_CHARS
      && wallpaperAssets?.isSafeImageDataUrl?.(safeCandidate)
      && setCssWallpaperUrl(safeCandidate, { predecode: safeCandidate !== normalizedRaw })) {
      return true;
    }

    if (normalizedRaw
      && normalizedRaw.length <= MAX_CSS_WALLPAPER_VAR_CHARS
      && wallpaperAssets?.isSafeImageDataUrl?.(normalizedRaw)
      && setCssWallpaperUrl(normalizedRaw)) {
      return true;
    }

    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof Blob === 'function') {
      try {
        const blob = isBlobAsset
          ? rawAsset
          : (normalizedRaw ? (wallpaperAssets?.dataUrlToBlob?.(normalizedRaw) || dataUrlToBlob(normalizedRaw)) : null);
        if (blob) {
          const objectUrl = URL.createObjectURL(blob);
          if (setCssWallpaperUrl(objectUrl, { isObjectUrl: true })) {
            return true;
          }
        }
      } catch (_) {}
    }
    return false;
  }

  function pickReadableColor(surfaces, desired, endpoint, targetContrast = 4.5) {
    return window.__willowColor.readableColor(surfaces, desired, endpoint, targetContrast).hex;
  }

  function getReadabilityStrength() {
    return window.__willowPreferences.normalizeReadabilityStrength(settings.readabilityStrength);
  }

  function getOverlayStrength() {
    return window.__willowPreferences?.normalizeOverlayStrength
      ? window.__willowPreferences.normalizeOverlayStrength(settings.overlayStrength)
      : (Number(settings.overlayStrength) || 0);
  }

  function getShadowStrength() {
    return window.__willowPreferences?.normalizeShadowStrength
      ? window.__willowPreferences.normalizeShadowStrength(settings.shadowStrength)
      : (Number(settings.shadowStrength) || 0);
  }

  function getReadabilityScale() {
    return getReadabilityStrength() / 100;
  }

  function getActiveWallpaper() {
    if (settings.bgMode !== 'wallpaper') return null;
    if (settings.wallpaperSource === 'bing' && settings.bingEnabled) {
      const items = Array.isArray(settings.onlineWallpapers) ? settings.onlineWallpapers : [];
      const match = items.find((item) => item.dateKey === settings.activeBingDateKey);
      if (match?.hasData || match?.data) return match;
      return items.find((item) => item.hasData || item.data) || null;
    }
    return settings.wallpapers.find((wallpaper) => wallpaper.id === settings.activeWallpaperId) || null;
  }

  function syncAttribution(active = getActiveWallpaper()) {
    const box = document.getElementById('wallpaper-attribution');
    const link = document.getElementById('wallpaper-attribution-link');
    const text = document.getElementById('wallpaper-attribution-text');
    if (!box || !link || !text) return;

    const show = Boolean(
      settings.bgMode === 'wallpaper'
      && settings.wallpaperSource === 'bing'
      && settings.bingEnabled
      && settings.showWallpaperAttribution === true
      && active
      && (active.title || active.copyright),
    );
    box.hidden = !show;
    if (!show) {
      text.textContent = '';
      link.removeAttribute('href');
      return;
    }

    const label = active.copyright || active.title || '';
    text.textContent = label;
    link.title = label;
    let safeHref = '';
    if (active.copyrightLink) {
      try {
        const parsed = new URL(active.copyrightLink, 'https://www.bing.com');
        if (parsed.protocol === 'https:' && (parsed.origin === 'https://www.bing.com' || parsed.origin === 'https://cn.bing.com')) {
          safeHref = parsed.href;
        }
      } catch (_) {}
    }
    link.href = safeHref || 'https://www.bing.com';
  }

  function getCachedBingPool() {
    if (!settings.bingEnabled || !Array.isArray(settings.onlineWallpapers)) return [];
    return settings.onlineWallpapers.filter((item) => item?.hasData || item?.data);
  }

  function hasEnoughWallpapersForRotation(source = settings.wallpaperSource) {
    if (source === 'bing') {
      return getCachedBingPool().length >= 2;
    }
    return settings.wallpapers.length >= 2;
  }

  function getRotationInterval(source = settings.wallpaperSource) {
    if (source === 'bing') {
      return settings.bingSwitchMode === 'timed'
        ? (ROTATION_INTERVALS[settings.bingRotationInterval] || 0)
        : 0;
    }
    return settings.localSwitchMode === 'timed'
      ? (ROTATION_INTERVALS[settings.localRotationInterval] || 0)
      : 0;
  }

  function getLastRotationAt(source = settings.wallpaperSource) {
    return source === 'bing'
      ? (Number(settings.bingLastRotationAt) || 0)
      : (Number(settings.localLastRotationAt) || 0);
  }

  function canRotateWallpaper() {
    if (settings.bgMode !== 'wallpaper' || getRotationInterval() <= 0 || !hasEnoughWallpapersForRotation()) {
      return false;
    }
    if (settings.wallpaperSource === 'bing') {
      return Boolean(settings.bingEnabled);
    }
    return true;
  }

  function pauseRotationTimer() {
    clearTimeout(wallpaperRotationTimer);
    wallpaperRotationTimer = null;
  }

  async function rotateWallpaperIfDue() {
    if (document.hidden || !canRotateWallpaper()) return false;
    const res = await updateLibrary(() => wallpaperAssets.rotateIfDue(Date.now()), false);
    scheduleWallpaperRotation();
    return Boolean(res?.changed);
  }

  function scheduleWallpaperRotation() {
    pauseRotationTimer();
    if (document.hidden || !canRotateWallpaper()) return;

    const interval = getRotationInterval();
    const lastAt = getLastRotationAt();
    const elapsed = lastAt > 0 ? Math.max(0, Date.now() - lastAt) : 0;
    const delay = Math.max(250, interval - elapsed);
    wallpaperRotationTimer = setTimeout(rotateWallpaperIfDue, Math.min(delay, 2147483647));
  }

  function clearWallpaperAdaptiveVars() {
    const root = document.documentElement;
    [
      '--wallpaper-text-color',
      '--wallpaper-motto-text',
      '--wallpaper-time-color',
      '--wallpaper-time-scrim',
      '--wallpaper-flip-bg',
      '--wallpaper-swiss-accent',
      '--wallpaper-input-bg',
      '--wallpaper-attribution-bg',
      '--wallpaper-button-bg',
      '--wallpaper-button-hover-bg',
      '--wallpaper-clear-scrim-alpha',
      '--wallpaper-clear-scrim-rgb',
      '--wallpaper-menu-selected-bg',
      '--wallpaper-menu-selected-text',
      '--wallpaper-surface-border',
      '--wallpaper-protection-rgb',
      '--wallpaper-clock-filter',
      '--wallpaper-protection-bg',
      '--wallpaper-readability-scale',
      '--wallpaper-search-control-color',
      '--wallpaper-engine-color',
      '--wallpaper-submit-color',
      '--wallpaper-engine-hover-color',
      '--wallpaper-submit-hover-color',
      '--wallpaper-search-focus-stroke',
      '--wallpaper-search-backdrop-brightness',
      '--wallpaper-suggest-bg',
      '--wallpaper-suggest-border',
      '--wallpaper-suggest-text',
      '--wallpaper-suggest-active-text',
      '--wallpaper-suggest-icon',
      '--wallpaper-suggest-hover-bg',
      '--wallpaper-suggest-control-hover-bg',
      '--wallpaper-analysis-min',
      '--wallpaper-analysis-max',
      '--wallpaper-analysis-target',
      '--wallpaper-time-analysis-min',
      '--wallpaper-time-analysis-target',
    ].forEach((prop) => root.style.removeProperty(prop));
    resetMenuSampling();
    engineMenuToken++;
    [
      '--wallpaper-menu-rgb',
      '--wallpaper-menu-bg-alpha',
      '--wallpaper-menu-backdrop-brightness',
      '--wallpaper-menu-hover-alpha',
      '--wallpaper-menu-text',
      '--wallpaper-menu-hover-text',
      '--overlay-brightest',
    ].forEach((prop) => engineMenu?.style.removeProperty(prop));
  }

  function solveMottoRgba(primaryText, inputSurface, targetContrast = WALLPAPER_MOTTO_TARGET, readabilityScale = 1) {
    const colorApi = window.__willowColor;
    const scale = Math.min(1, Math.max(0, Number(readabilityScale) || 0));
    const neutralAlpha = 0.54;
    const minAlpha = 0.22;
    const maxAlpha = 1;
    const surfaceLum = colorApi.relativeLuminance(inputSurface);
    const mottoContrastAt = (alpha) => colorApi.contrast(
      colorApi.relativeLuminance(colorApi.mix(inputSurface, primaryText, alpha)),
      surfaceLum,
    );
    let targetAlpha = neutralAlpha;
    if (mottoContrastAt(maxAlpha) <= targetContrast) {
      targetAlpha = maxAlpha;
    } else if (mottoContrastAt(minAlpha) >= targetContrast) {
      targetAlpha = minAlpha;
    } else {
      let lo = minAlpha;
      let hi = maxAlpha;
      for (let i = 0; i < 16; i += 1) {
        const mid = (lo + hi) / 2;
        if (mottoContrastAt(mid) >= targetContrast) hi = mid;
        else lo = mid;
      }
      targetAlpha = hi;
    }
    const resolvedAlpha = neutralAlpha + (targetAlpha - neutralAlpha) * scale;
    return `rgba(${primaryText.r}, ${primaryText.g}, ${primaryText.b}, ${resolvedAlpha.toFixed(3)})`;
  }

  function resolveWallpaperGlassColors(
    textColor,
    inputSurfaceColor,
    inputAlpha,
    surfaceBrightness,
    { readabilityScale = 1, neutralInputAlpha = null, boostInput = true } = {},
  ) {
    const colorApi = window.__willowColor;
    const primaryText = colorApi.parseHex(textColor);
    const scale = Math.min(1, Math.max(0, Number(readabilityScale) || 0));
    const tone = Math.min(1, Math.max(0, surfaceBrightness)) * 255;
    const wallpaperSurface = { r: tone, g: tone, b: tone };
    const primaryLuminance = colorApi.relativeLuminance(primaryText);
    const contrastAt = (alpha) => {
      const surface = colorApi.mix(wallpaperSurface, inputSurfaceColor, alpha);
      return colorApi.contrast(primaryLuminance, colorApi.relativeLuminance(surface));
    };
    let boostedInputAlpha = inputAlpha;
    const targetPrimaryContrast = WALLPAPER_TEXT_TARGET;
    if (boostInput && contrastAt(inputAlpha) < targetPrimaryContrast && contrastAt(1) >= targetPrimaryContrast) {
      let low = inputAlpha;
      let high = 1;
      for (let i = 0; i < 20; i += 1) {
        const middle = (low + high) / 2;
        if (contrastAt(middle) >= targetPrimaryContrast) high = middle;
        else low = middle;
      }
      boostedInputAlpha = high;
    }
    const baseInputAlpha = neutralInputAlpha == null ? inputAlpha : neutralInputAlpha;
    const resolvedInputAlpha = baseInputAlpha + (boostedInputAlpha - baseInputAlpha) * scale;
    const inputSurface = colorApi.mix(wallpaperSurface, inputSurfaceColor, resolvedInputAlpha);
    const motto = solveMottoRgba(primaryText, inputSurface, WALLPAPER_MOTTO_TARGET, scale);
    return {
      '--wallpaper-input-bg': `rgba(${rgbChannels(inputSurfaceColor)},${resolvedInputAlpha.toFixed(3)})`,
      '--wallpaper-motto-text': motto,
    };
  }

  function rgbChannels(color) {
    return [color.r, color.g, color.b].map(Math.round).join(',');
  }

  function applyWallpaperMenuSelectionColors(isDarkMenu, menuSurfaceWorstRgb) {
    const api = window.__willowColor;
    const { surfaceRgb, surfaceAlpha, textHex } = api.deriveWallpaperMenuSelectionPalette(
      activeWallpaperDominantColor, isDarkMenu,
    );
    const surface = api.composite(surfaceRgb, menuSurfaceWorstRgb, surfaceAlpha);
    const text = pickReadableColor([surface], textHex, isDarkMenu ? '#ffffff' : '#000000');
    const style = document.documentElement.style;
    style.setProperty('--wallpaper-menu-selected-bg', 'rgba(' + rgbChannels(surfaceRgb) + ',' + surfaceAlpha + ')');
    style.setProperty('--wallpaper-menu-selected-text', text);
  }

  const engineMenu = document.getElementById('engine-dropdown');

  function applyMenuSurface(isDarkMenu, sample) {
    const lightTheme = document.documentElement.dataset.colorScheme === 'light';
    const result = window.__willowColor.solveWallpaperMenu(activeWallpaperDominantColor, isDarkMenu, sample, lightTheme);
    const style = engineMenu.style;
    style.setProperty('--wallpaper-menu-rgb', rgbChannels(result.tint));
    style.setProperty('--wallpaper-menu-bg-alpha', result.alpha.toFixed(5));
    style.setProperty('--wallpaper-menu-backdrop-brightness', result.brightness.toFixed(5));
    style.setProperty('--wallpaper-menu-hover-alpha', result.hoverAlpha.toFixed(5));
    style.setProperty('--wallpaper-menu-text', result.idleText);
    style.setProperty('--wallpaper-menu-hover-text', result.hoverText);
    // Retain the legacy diagnostic for #21. No menu style consumes the panel's grid.
    if (sample && isDarkMenu) style.setProperty('--overlay-brightest', sample.percentile.toFixed(3));
    else style.removeProperty('--overlay-brightest');
    applyWallpaperMenuSelectionColors(isDarkMenu, result.menuSurfaceWorstRgb);
  }

  function searchSaturation() {
    const wrapper = document.querySelector('.search-input-wrapper');
    if (!wrapper) return undefined;
    return parseFloat(getComputedStyle(wrapper).getPropertyValue('--wallpaper-search-saturation')) || undefined;
  }

  function searchBackdrop() {
    const styles = getComputedStyle(document.documentElement);
    const protection = window.__willowWallpaperColor.normalizeColor(styles.getPropertyValue('--wallpaper-protection-bg'));
    const scale = getReadabilityScale();
    return {
      image: activeWallpaperImage,
      wallpaperId: activeWallpaperId,
      viewport: { ...getStageViewport(), dpr: 1 }, // Sample one pixel per CSS pixel.
      backgroundColor: styles.getPropertyValue('--wallpaper-background-color').trim(),
      overlayAlpha: getOverlayStrength() / 100,
      readability: scale > 0,
      searchLayers: true,
      saturation: searchSaturation(),
      readabilityScale: scale,
      protectionColor: protection,
      protectionAlpha: protection.a,
      bottomVignetteAlpha: 0.08 * scale,
      blurRadius: parseFloat(styles.getPropertyValue('--search-glass-blur')) || 18,
      searchGlassStyle: document.documentElement.dataset.searchGlass,
      settingsPreviewOpen: document.body.classList.contains('settings-preview-open'),
    };
  }

  let menuScrollFrame = null;
  let menuBackdropCache = {};

  function resetMenuSampling() {
    if (menuScrollFrame !== null) cancelAnimationFrame(menuScrollFrame);
    menuScrollFrame = null;
    menuBackdropCache = {};
  }

  function scheduleMenuScroll() {
    if (menuScrollFrame !== null || !document.body.classList.contains('has-wallpaper')) return;
    menuScrollFrame = requestAnimationFrame(() => {
      menuScrollFrame = null;
      syncEngineMenuSurface(true);
    });
  }

  async function syncEngineMenuSurface(scrolling = false) {
    // Only scrolling within the same open menu can reuse the filtered background.
    if (!scrolling) resetMenuSampling();
    const token = ++engineMenuToken;
    if (!engineMenu?.classList.contains('visible') || !document.body.classList.contains('has-wallpaper')) return;
    const isDarkMenu = document.body.dataset.wallpaperSearchTone !== 'dark';
    const applyToken = wallpaperApplyToken;
    let sample = null;
    try {
      if (activeWallpaperImage) {
        sample = await window.__willowWallpaperColor.analyzeMenuSurface(searchBackdrop(), engineMenu, isDarkMenu, menuBackdropCache);
      }
    } catch (_) {
      // Decode/readback failures keep a conservative surface until the next update.
    }
    if (token !== engineMenuToken || applyToken !== wallpaperApplyToken) return;
    applyMenuSurface(isDarkMenu, sample);
  }

  const menuObserver = new MutationObserver(() => syncEngineMenuSurface());

  function sampleSurfaceImage(img, target = document.querySelector('.search-input-wrapper') || document.querySelector('.search-input')) {
    if (!target || !img || !img.naturalWidth || !img.naturalHeight) return null;
    const rect = window.__willowWallpaperColor?.getStageRect?.(target) || target.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    const { width: viewportWidth, height: viewportHeight } = getStageViewport();
    const scale = Math.max(viewportWidth / img.naturalWidth, viewportHeight / img.naturalHeight);
    const drawnWidth = img.naturalWidth * scale;
    const drawnHeight = img.naturalHeight * scale;
    const offsetX = (viewportWidth - drawnWidth) / 2;
    const offsetY = (viewportHeight - drawnHeight) / 2;
    const padding = 20;
    const region = {
      left: rect.left - padding,
      top: rect.top - padding,
      width: rect.width + padding * 2,
      height: rect.height + padding * 2,
    };
    const sampleWidth = 48;
    const sampleHeight = 18;
    const regionSx = Math.max(0, Math.min(img.naturalWidth, (region.left - offsetX) / scale));
    const regionSy = Math.max(0, Math.min(img.naturalHeight, (region.top - offsetY) / scale));
    const regionSw = Math.max(1, Math.min(img.naturalWidth - regionSx, region.width / scale));
    const regionSh = Math.max(1, Math.min(img.naturalHeight - regionSy, region.height / scale));
    const canvas = document.createElement('canvas');
    canvas.width = sampleWidth;
    canvas.height = sampleHeight;
    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--wallpaper-background-color').trim() || '#1a1a1a';
      ctx.fillRect(0, 0, sampleWidth, sampleHeight);
      ctx.drawImage(img, regionSx, regionSy, regionSw, regionSh, 0, 0, sampleWidth, sampleHeight);
      return summarizeImageData(ctx.getImageData(0, 0, sampleWidth, sampleHeight), sampleWidth, sampleHeight);
    } catch (_) {
      // A decoded image may still be unavailable for canvas readback.
      return null;
    }
  }

  const panel = document.getElementById('settings-panel');
  function syncOverlayContrast() {
    if (!document.body.classList.contains('has-wallpaper')) return;
    if (!panel?.matches('.visible, .is-open')) return;
    const region = sampleSurfaceImage(activeWallpaperImage, panel);
    panel.style.setProperty('--overlay-brightest', (region?.highBrightness ?? 1).toFixed(3));
    panel.style.setProperty('--overlay-darkest', (region?.lowBrightness ?? 0).toFixed(3));
  }
  const overlayObserver = new MutationObserver(syncOverlayContrast);

  function computeDominantColor(img) {
    if (!img || !img.naturalWidth || !img.naturalHeight) return null;
    try {
      const size = 24;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, size, size);
      const pixels = ctx.getImageData(0, 0, size, size).data;
      const colorApi = window.__willowColor;
      let weightedR = 0;
      let weightedG = 0;
      let weightedB = 0;
      let totalWeight = 0;
      let rawR = 0;
      let rawG = 0;
      let rawB = 0;
      let count = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] < 32) continue;
        const r = pixels[i];
        const g = pixels[i + 1];
        const b = pixels[i + 2];
        rawR += r;
        rawG += g;
        rawB += b;
        count += 1;
        let weight = 1;
        if (colorApi?.rgbToOklch) {
          const oklch = colorApi.rgbToOklch({ r, g, b });
          if (oklch.l < 0.06 || oklch.l > 0.96) continue;
          weight = 0.08 + oklch.c * 8;
        }
        weightedR += r * weight;
        weightedG += g * weight;
        weightedB += b * weight;
        totalWeight += weight;
      }
      if (totalWeight > 0) {
        return {
          r: Math.round(weightedR / totalWeight),
          g: Math.round(weightedG / totalWeight),
          b: Math.round(weightedB / totalWeight),
        };
      }
      if (count > 0) {
        return {
          r: Math.round(rawR / count),
          g: Math.round(rawG / count),
          b: Math.round(rawB / count),
        };
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  function applyWallpaperSuggestionsTheme() {
    const colorApi = window.__willowColor;
    if (!colorApi?.deriveWallpaperSuggestionsPalette) return;
    if (!activeWallpaperDominantColor && activeWallpaperImage) {
      activeWallpaperDominantColor = computeDominantColor(activeWallpaperImage);
    }
    const tone = document.body.dataset.wallpaperSearchTone === 'dark' ? 'dark' : 'light';
    const palette = colorApi.deriveWallpaperSuggestionsPalette(activeWallpaperDominantColor, tone);
    const root = document.documentElement;
    root.style.setProperty('--wallpaper-suggest-bg', palette.surface);
    root.style.setProperty('--wallpaper-suggest-border', palette.border);
    root.style.setProperty('--wallpaper-suggest-text', palette.text);
    root.style.setProperty('--wallpaper-suggest-active-text', palette.activeText);
    root.style.setProperty('--wallpaper-suggest-icon', palette.icon);
    root.style.setProperty('--wallpaper-suggest-hover-bg', palette.hoverBg);
    root.style.setProperty('--wallpaper-suggest-control-hover-bg', palette.controlHoverBg);
  }

  function computeAmbientColor(img, overlayStrength = getOverlayStrength()) {
    if (!img || !img.naturalWidth || !img.naturalHeight) return '';
    try {
      const size = 16;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return '';
      ctx.drawImage(img, 0, 0, size, size);
      const pixels = ctx.getImageData(0, 0, size, size).data;
      const count = pixels.length / 4;
      if (!count) return '';
      let r = 0;
      let g = 0;
      let b = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        r += pixels[i];
        g += pixels[i + 1];
        b += pixels[i + 2];
      }
      const factor = Math.max(0, Math.min(1, 1 - (Number(overlayStrength) || 0) / 100));
      const hex = (channel) => Math.round(Math.min(255, Math.max(0, (channel / count) * factor)))
        .toString(16)
        .padStart(2, '0');
      return `#${hex(r)}${hex(g)}${hex(b)}`;
    } catch (_) {
      return '';
    }
  }

  function analyzeWallpaperSurfaceRegion(sourceOrImage) {
    if (!sourceOrImage) return Promise.resolve(null);
    if (typeof sourceOrImage !== 'string') {
      return Promise.resolve(sampleSurfaceImage(sourceOrImage));
    }
    if (!wallpaperAssets.isSafeImageUrl?.(sourceOrImage) && !wallpaperAssets.isSafeImageDataUrl(sourceOrImage)) return Promise.resolve(null);
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(sampleSurfaceImage(img));
      img.onerror = () => resolve(null);
      img.src = sourceOrImage;
    });
  }

  function resolveUnifiedLightSurface(brightness, surfaceAnalysis) {
    const overlayScale = 1 - getOverlayStrength() / 100;
    const effective = brightness * overlayScale;
    const wholeLight = window.__theme.isLightWallpaperSurface(brightness, effective);
    const surfaceBrightness = surfaceAnalysis ? surfaceAnalysis.brightness : brightness;
    const surfaceEffective = surfaceBrightness * overlayScale;
    const surfaceLight = surfaceAnalysis
      ? window.__theme.isLightWallpaperSurface(surfaceBrightness, surfaceEffective)
      : wholeLight;
    return {
      effective,
      surfaceBrightness,
      surfaceEffective,
      unifiedLightSurface: wholeLight && surfaceLight,
    };
  }

  function applyWallpaperTextColor(brightness, complexity = 0, surfaceAnalysis = null, { preserveSolved = false } = {}) {
    const root = document.documentElement;
    // A negative value means full-image analysis failed. Never inherit the last
    // wallpaper's tone or protection just because this image lacks metadata.
    if (!Number.isFinite(brightness) || brightness < 0) {
      brightness = surfaceAnalysis?.brightness ?? 0.5;
      complexity = surfaceAnalysis?.complexity ?? 0;
      preserveSolved = false;
    }
    const preserved = preserveSolved ? {
      time: root.style.getPropertyValue('--wallpaper-time-color').trim(),
      timeScrim: root.style.getPropertyValue('--wallpaper-time-scrim').trim(),
      engine: root.style.getPropertyValue('--wallpaper-engine-color').trim(),
      submit: root.style.getPropertyValue('--wallpaper-submit-color').trim(),
      engineHover: root.style.getPropertyValue('--wallpaper-engine-hover-color').trim(),
      submitHover: root.style.getPropertyValue('--wallpaper-submit-hover-color').trim(),
    } : null;
    clearWallpaperAdaptiveVars();
    const {
      effective,
      surfaceEffective,
      unifiedLightSurface,
    } = resolveUnifiedLightSurface(brightness, surfaceAnalysis);
    const unifiedTone = unifiedLightSurface ? 'dark' : 'light';
    const textColor = unifiedLightSurface ? '#132336' : '#f4f8fc';

    root.style.setProperty('--wallpaper-time-color', textColor);
    document.body.dataset.wallpaperSurface = 'light';
    document.body.dataset.wallpaperTimeTone = unifiedTone;
    document.body.dataset.wallpaperSearchTone = unifiedTone;

    const readabilityScale = getReadabilityScale();
    const readabilityActive = readabilityScale > 0;
    document.body.classList.toggle('wallpaper-readable', readabilityActive);
    root.style.setProperty('--wallpaper-readability-scale', readabilityScale.toFixed(2));

    let fullProtection;
    const protectionBoost = Math.min(0.18, Math.max(0, complexity) * 0.18);
    const surfaceComplexity = Math.max(0, surfaceAnalysis ? surfaceAnalysis.complexity : complexity);
    const surfaceBoost = Math.min(0.18, surfaceComplexity * 0.18);

    const protectionTint = unifiedLightSurface ? '255,255,255'
      : rgbChannels(window.__willowColor.wallpaperTint(activeWallpaperDominantColor, 0.18, 0.22, 0.02));
    root.style.setProperty('--wallpaper-protection-rgb', protectionTint);
    if (unifiedLightSurface) {
      const brightnessReference = Math.max(effective, brightness * 0.82);
      fullProtection = Math.min(0.46, Math.max(0.16, 0.1 + (brightnessReference - 0.58) * 0.65 + protectionBoost));
    } else {
      fullProtection = Math.min(
        0.52,
        (effective < 0.34 ? 0.14 : (0.24 + Math.max(0, effective - 0.34) * 0.58)) + protectionBoost,
      );
    }
    const protection = fullProtection * readabilityScale;
    root.style.setProperty('--wallpaper-protection-bg', `rgba(${protectionTint},${protection.toFixed(3)})`);

    const api = window.__willowColor;
    const lightTheme = root.dataset.colorScheme === 'light';
    const barGlass = light => api.wallpaperBarGlass(activeWallpaperDominantColor, surfaceEffective, surfaceComplexity, light);
    const lightSurfaceGlass = {
      tint: api.parseHex('#f8fcff'),
      alpha: Math.min(0.34, Math.max(0.24, 0.24 + surfaceBoost * 0.4)),
      brightness: 1.04,
    };
    const glass = unifiedLightSurface ? lightSurfaceGlass : barGlass(lightTheme);
    const altGlassSpec = unifiedLightSurface ? lightSurfaceGlass : barGlass(!lightTheme);
    const backdropBrightness = 1 + (glass.brightness - 1) * readabilityScale;
    const scaledSurfaceBoost = surfaceBoost * readabilityScale;
    const buttonAlpha = Math.min(0.24, 0.14 + scaledSurfaceBoost * 0.32);
    const buttonHoverAlpha = Math.min(0.28, 0.18 + scaledSurfaceBoost * 0.32);
    root.style.setProperty('--wallpaper-search-backdrop-brightness', backdropBrightness.toFixed(3));
    const colorsFor = ({ tint, alpha }) => resolveWallpaperGlassColors(
      textColor, tint, alpha, Math.min(1, surfaceEffective * backdropBrightness),
      { readabilityScale, neutralInputAlpha: unifiedLightSurface ? 0.22 : 0.14, boostInput: unifiedLightSurface },
    );
    const colors = colorsFor(glass);
    const altBackdropBrightness = 1 + (altGlassSpec.brightness - 1) * readabilityScale;
    // The system theme can change between tabs, before the wallpaper is decoded.
    alternateGlass = {
      ...(unifiedLightSurface ? colors : colorsFor(altGlassSpec)),
      '--wallpaper-search-backdrop-brightness': altBackdropBrightness.toFixed(3),
    };
    searchBarState = {
      lightTheme,
      textColor,
      readabilityScale,
      glass,
      altGlassSpec,
      fullProtection,
    };
    for (const [prop, value] of Object.entries(colors)) root.style.setProperty(prop, value);
    root.style.setProperty('--wallpaper-text-color', textColor);
    root.style.setProperty('--wallpaper-search-control-color', textColor);
    root.style.setProperty('--wallpaper-search-focus-stroke', textColor);
    root.style.setProperty('--wallpaper-button-bg', `rgba(248,252,255,${buttonAlpha.toFixed(3)})`);
    root.style.setProperty('--wallpaper-button-hover-bg', `rgba(${unifiedLightSurface ? '248,252,255' : protectionTint},${buttonHoverAlpha.toFixed(3)})`);
    // Solve once against the 100% layers, then scale the badge linearly with the slider.
    clearBackdrop = {
      inputColor: { ...glass.tint, a: glass.alpha },
      backdropBrightness: glass.brightness,
      protectionAlpha: fullProtection,
      bottomVignetteAlpha: 0.08,
      readability: true,
    };
    applyMenuSurface(!unifiedLightSurface, null);
    root.style.setProperty('--wallpaper-surface-border', 'rgba(255,255,255,0.48)');
    applyWallpaperSuggestionsTheme();
    applyShadowStrength();

    if (preserveSolved && preserved) {
      const colorApi = window.__willowColor;
      if (preserved.time && colorApi?.parseHex) {
        const parsedTime = colorApi.parseHex(preserved.time);
        if (parsedTime && (colorApi.relativeLuminance(parsedTime) < 0.35) === unifiedLightSurface) {
          root.style.setProperty('--wallpaper-time-color', preserved.time);
          if (readabilityActive && preserved.timeScrim) {
            root.style.setProperty('--wallpaper-time-scrim', preserved.timeScrim);
          }
        }
      }
      if (preserved.engine && colorApi?.parseHex) {
        const parsedEngine = colorApi.parseHex(preserved.engine);
        if (parsedEngine && (colorApi.relativeLuminance(parsedEngine) < 0.35) === unifiedLightSurface) {
          root.style.setProperty('--wallpaper-engine-color', preserved.engine);
          if (preserved.submit) root.style.setProperty('--wallpaper-submit-color', preserved.submit);
          if (preserved.engineHover) root.style.setProperty('--wallpaper-engine-hover-color', preserved.engineHover);
          if (preserved.submitHover) root.style.setProperty('--wallpaper-submit-hover-color', preserved.submitHover);
        }
      }
    }
  }

  function getStageViewport() {
    const stage = document.getElementById('newtab-stage');
    return {
      width: stage?.offsetWidth || window.innerWidth || document.documentElement.clientWidth,
      height: stage?.offsetHeight || window.innerHeight || document.documentElement.clientHeight,
      dpr: window.devicePixelRatio || 1,
    };
  }

  function getWallpaperTimeTarget() {
    return settings.showSeconds === true || settings.clockFormat === '12h'
      ? WALLPAPER_TIME_SMALL_TARGET
      : WALLPAPER_TIME_LARGE_TARGET;
  }

  async function syncWallpaperTimeStyle(token, applyToken, lockedPolarity = 'light') {
    const analyzer = window.__willowWallpaperColor;
    const colorApi = window.__willowColor;
    const time = document.getElementById('clock-stage') || document.querySelector('.time-display');
    const root = document.documentElement;
    const isCurrent = () => token === wallpaperSurfaceAnalysisToken && applyToken === wallpaperApplyToken;
    const clearTimeProtection = () => {
      if (!isCurrent()) return;
      root.style.removeProperty('--wallpaper-time-scrim');
      root.style.removeProperty('--wallpaper-flip-bg');
      root.style.removeProperty('--wallpaper-swiss-accent');
      root.style.removeProperty('--wallpaper-time-analysis-min');
      root.style.removeProperty('--wallpaper-time-analysis-target');
      if (analyzer) analyzer.lastTextResult = null;
    };
    if (!analyzer || !time) return clearTimeProtection();

    try {
      const styles = getComputedStyle(root);
      const protection = analyzer.normalizeColor(styles.getPropertyValue('--wallpaper-protection-bg'));
      const readabilityScale = getReadabilityScale();
      const timeTarget = getWallpaperTimeTarget();
      const analysis = await analyzer.analyzeTextSurface({
        wallpaperUrl: activeWallpaperData,
        image: activeWallpaperImage,
        wallpaperId: getActiveWallpaper()?.id || '',
        element: time,
        viewport: getStageViewport(),
        overlayAlpha: getOverlayStrength() / 100,
        backgroundColor: styles.getPropertyValue('--wallpaper-background-color').trim(),
        readability: readabilityScale > 0,
        protectionColor: protection,
        protectionAlpha: protection.a,
        bottomVignetteAlpha: 0.08 * readabilityScale,
        searchLayers: true,
        readabilityScale,
        targetContrast: timeTarget,
        solverVersion: analyzer.solverVersion,
      });
      if (!isCurrent()) return;
      if (!analysis) return clearTimeProtection();
      const desired = styles.getPropertyValue('--wallpaper-time-color').trim() || (lockedPolarity === 'dark' ? '#132336' : '#f4f8fc');
      const result = analyzer.solveTextStyle(analysis, desired, timeTarget, lockedPolarity, readabilityScale, protection);
      if (!result) return clearTimeProtection();
      root.style.setProperty('--wallpaper-time-color', result.color);
      root.style.setProperty('--wallpaper-time-scrim', result.scrim);
      document.body.dataset.wallpaperTimeTone = lockedPolarity;
      root.style.setProperty('--wallpaper-time-analysis-min', result.minimumContrast.toFixed(3));
      root.style.setProperty('--wallpaper-time-analysis-target', timeTarget.toFixed(1));
      if (settings.clockStyle === 'flip' && colorApi?.solveWallpaperGlassSurface) {
        const isDarkInk = lockedPolarity === 'dark';
        const worstBg = analysis.surfaces[isDarkInk ? 0 : 1];
        const baseFlipTint = isDarkInk ? { r: 248, g: 252, b: 255 } : { r: 18, g: 30, b: 46 };
        const baseFlipAlpha = isDarkInk ? 0.38 : 0.22;
        const flipBrightness = isDarkInk ? 1.04 : 0.84;
        const solvedFlip = colorApi.solveWallpaperGlassSurface({
          tint: baseFlipTint,
          baseAlpha: baseFlipAlpha,
          maxAlpha: isDarkInk ? 0.65 : 0.60,
          baseBrightness: flipBrightness,
          targetBrightness: flipBrightness,
          saturation: isDarkInk ? 1.60 : 1.65,
          worstSurface: worstBg,
          inkHex: result.color,
          target: WALLPAPER_TIME_LARGE_TARGET,
        });
        const resolvedFlipAlpha = baseFlipAlpha + (solvedFlip.alpha - baseFlipAlpha) * readabilityScale;
        if (resolvedFlipAlpha > baseFlipAlpha + 0.002) {
          root.style.setProperty('--wallpaper-flip-bg', `rgba(${rgbChannels(baseFlipTint)}, ${resolvedFlipAlpha.toFixed(3)})`);
        } else {
          root.style.removeProperty('--wallpaper-flip-bg');
        }
      } else {
        root.style.removeProperty('--wallpaper-flip-bg');
      }
      if (settings.clockStyle === 'swiss' && settings.showSeconds && colorApi?.readableColor) {
        const desiredRed = lockedPolarity === 'dark' ? '#e04334' : '#c32e27';
        const endpoint = lockedPolarity === 'dark' ? '#132336' : '#f4f8fc';
        const swissColor = colorApi.readableColor(result.surfaces, desiredRed, endpoint, WALLPAPER_CONTROL_TARGET);
        root.style.setProperty('--wallpaper-swiss-accent', swissColor.hex);
      } else {
        root.style.removeProperty('--wallpaper-swiss-accent');
      }
      analyzer.lastTextResult = { analysis, result };
    } catch (_) {
      // Retain the base text color, but discard any unverified protection.
      clearTimeProtection();
    }
  }

  function syncWallpaperSearchBarAndAttribution(analyzer, darkInk) {
    const api = window.__willowColor;
    const root = document.documentElement;
    if (!analyzer?.analyzeRegionSurface || !api?.solveWallpaperGlassSurface || !activeWallpaperImage || !searchBarState) return;
    const scale = searchBarState.readabilityScale;
    const isDarkGlass = !darkInk;
    const inkHex = searchBarState.textColor;
    const primaryText = api.parseHex(inkHex);
    const input = document.getElementById('search-input');
    const rect = input && analyzer.getStageRect(input);
    if (!rect?.width || !rect.height) return;
    const css = getComputedStyle(input);
    const left = parseFloat(css.paddingLeft);
    const right = parseFloat(css.paddingRight);
    const textRect = {
      left: rect.left + left,
      top: rect.top + parseFloat(css.paddingTop),
      width: rect.width - left - right,
      height: rect.height - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom),
    };
    const fullBackdrop = {
      ...searchBackdrop(),
      protectionAlpha: searchBarState.fullProtection,
      bottomVignetteAlpha: 0.08,
      readability: true,
      readabilityScale: 1,
    };
    const protectiveTint = isDarkGlass
      ? api.wallpaperTint(activeWallpaperDominantColor, 0.18, 0.28, 0.026)
      : api.parseHex('#f8fcff');

    // The backdrop is already blurred. A narrow highlight may cover an entire glyph.
    // Sample each control separately so it can protect the bar without darkening it
    // to the higher text threshold at both ends.
    const sample = (box) => box?.width > 0 && box.height > 0
      ? analyzer.analyzeRegionSurface(fullBackdrop, box, darkInk)?.worstSurface
      : null;
    root.style.removeProperty('--wallpaper-attribution-bg');
    try {
      const textSurface = sample(textRect);
      if (!textSurface) return;
      const controls = Array.from(document.querySelectorAll('.search-input-wrapper .search-control-visual svg'))
        .map(svg => sample(analyzer.getStageRect(svg))).filter(Boolean);
      const attr = document.getElementById('wallpaper-attribution-link');
      const attrSurface = attr && !attr.closest('[hidden]') ? sample(analyzer.getStageRect(attr)) : null;

      const glassStyle = root.dataset.searchGlass || 'minimal';
      // Upper-edge reflection on white-ink dark glass (evaluated near the top of text/icons).
      const darkGlassSheen = (isLight) => {
        if (!isDarkGlass) return null;
        if (isLight) {
          if (glassStyle === 'classic') return { r: 237, g: 248, b: 255, a: 0.12 };
          if (glassStyle === 'crystal') return { r: 242, g: 251, b: 255, a: 0.09 };
          return { r: 255, g: 255, b: 255, a: 0.05 };
        }
        if (glassStyle === 'classic') return { r: 218, g: 240, b: 255, a: 0.16 };
        if (glassStyle === 'crystal') return { r: 214, g: 238, b: 255, a: 0.12 };
        return { r: 255, g: 255, b: 255, a: 0.04 };
      };

      const solveForTheme = (spec, isLight) => {
        const saturation = isLight && isDarkGlass ? 0.82 : 1.68;
        const sheen = darkGlassSheen(isLight);
        const solve = (worstSurface, target) => api.solveWallpaperGlassSurface({
          tint: spec.tint,
          boostTint: protectiveTint,
          baseAlpha: spec.alpha,
          maxAlpha: isDarkGlass ? 0.72 : 0.76,
          baseBrightness: spec.brightness,
          targetBrightness: isDarkGlass ? 0.74 : 1.06,
          saturation, sheen, worstSurface, inkHex, target,
        });
        // All three solutions use the same interpolation path. Apply the smallest
        // common boost that satisfies the text and both icons, including rounding.
        let bar = solve(textSurface, WALLPAPER_TEXT_TARGET);
        for (const surface of controls) {
          const control = solve(surface, 3.4);
          if (control.alpha > bar.alpha) bar = control;
        }
        const neutralAlpha = darkInk ? 0.22 : 0.14;
        const resolve = (solution) => ({
          tint: api.mix(spec.tint, solution.tint, scale),
          alpha: neutralAlpha + (solution.alpha - neutralAlpha) * scale,
        });
        const rgba = ({ tint, alpha }) => `rgba(${rgbChannels(tint)},${alpha.toFixed(3)})`;
        const current = resolve(bar);
        const brightness = 1 + (bar.brightness - 1) * scale;
        const filtered = api.filterWallpaperGlass(textSurface, brightness, saturation);
        const baseSurface = api.composite(current.tint, filtered, current.alpha);
        const surface = sheen?.a ? api.composite(sheen, baseSurface, sheen.a) : baseSurface;
        const vars = {
          '--wallpaper-input-bg': rgba(current),
          '--wallpaper-search-backdrop-brightness': brightness.toFixed(3),
          '--wallpaper-motto-text': solveMottoRgba(primaryText, surface, WALLPAPER_MOTTO_TARGET, scale),
        };
        if (attrSurface) {
          const pill = api.solveWallpaperGlassSurface({
            tint: bar.tint, boostTint: protectiveTint,
            baseAlpha: bar.alpha, maxAlpha: 0.82,
            baseBrightness: bar.brightness, saturation, sheen,
            worstSurface: attrSurface, inkHex, target: WALLPAPER_TEXT_TARGET,
          });
          if (pill.boosted) vars['--wallpaper-attribution-bg'] = rgba(resolve(pill));
        }
        return { bar, vars };
      };
      const { glass, lightTheme, altGlassSpec, fullProtection } = searchBarState;
      const { bar, vars } = solveForTheme(glass, lightTheme);
      alternateGlass = solveForTheme(altGlassSpec, !lightTheme).vars;
      for (const [prop, val] of Object.entries(vars)) root.style.setProperty(prop, val);
      clearBackdrop = {
        inputColor: { ...bar.tint, a: bar.alpha },
        backdropBrightness: bar.brightness,
        protectionAlpha: fullProtection,
        bottomVignetteAlpha: 0.08,
        readability: true,
      };
    } catch (_) {
      // Keep the theme glass if the image cannot be sampled.
    }
  }

  function getClearButtonSlotRect(analyzer, submit) {
    const clear = document.getElementById('search-clear-btn');
    if (!clear.hidden) {
      const rect = analyzer.getStageRect(clear);
      if (rect.width > 0) return rect;
    }
    const rect = analyzer.getStageRect(submit);
    const size = parseFloat(getComputedStyle(clear).width) || (getStageViewport().width >= 1920 ? 32 : 30);
    return {
      left: rect.left - 2 - size,
      top: rect.top + (rect.height - size) / 2,
      width: size,
      height: size,
    };
  }

  function syncClearScrim(analyzer, submit, darkInk) {
    const api = window.__willowColor;
    const tint = darkInk ? api.parseHex('#f8fcff') : api.wallpaperTint(activeWallpaperDominantColor, 0.14, 0.24, 0.022);
    let alpha = 0;
    const scale = getReadabilityScale();
    if (activeWallpaperImage && scale && clearBackdrop) {
      try {
        const slot = getClearButtonSlotRect(analyzer, submit);
        const surface = analyzer.analyzeClearSurface({ ...searchBackdrop(), ...clearBackdrop }, slot, darkInk);
        const ink = api.parseHex(darkInk ? '#132336' : '#f4f8fc');
        alpha = api.solveClearScrim(surface, ink, tint, darkInk ? 0.65 : 0.60);
      } catch (_) {
        // A missing sample must never leave the previous wallpaper's badge behind.
      }
    }
    const style = document.documentElement.style;
    style.setProperty('--wallpaper-clear-scrim-rgb', rgbChannels(tint));
    style.setProperty('--wallpaper-clear-scrim-alpha', (alpha * scale).toFixed(5));
  }

  async function syncWallpaperControlStyles(token, applyToken, lockedPolarity = 'light') {
    const analyzer = window.__willowWallpaperColor;
    const engine = document.getElementById('engine-toggle');
    const submit = document.getElementById('search-submit');
    const engineVisual = engine?.querySelector('.search-control-visual');
    const submitVisual = submit?.querySelector('.search-control-visual');
    const engineSvg = engineVisual?.querySelector('svg');
    const submitSvg = submitVisual?.querySelector('svg');
    if (token !== wallpaperSurfaceAnalysisToken || applyToken !== wallpaperApplyToken) return;
    if (analyzer) syncWallpaperSearchBarAndAttribution(analyzer, lockedPolarity === 'dark');
    if (analyzer && submit) syncClearScrim(analyzer, submit, lockedPolarity === 'dark');
    if (!analyzer || !engineVisual || !submitVisual || !engineSvg || !submitSvg) return;

    const root = document.documentElement;
    const styles = getComputedStyle(root);
    const protection = analyzer.normalizeColor(styles.getPropertyValue('--wallpaper-protection-bg'));
    const readabilityScale = getReadabilityScale();
    try {
      const analysis = await analyzer.analyzeControlSurface({
        wallpaperUrl: activeWallpaperData,
        image: activeWallpaperImage,
        wallpaperId: getActiveWallpaper()?.id || '',
        viewport: getStageViewport(),
        overlayAlpha: getOverlayStrength() / 100,
        backgroundColor: styles.getPropertyValue('--wallpaper-background-color').trim(),
        readability: readabilityScale > 0,
        protectionColor: protection,
        protectionAlpha: protection.a,
        bottomVignetteAlpha: 0.08 * readabilityScale,
        saturation: searchSaturation(),
        inputColor: styles.getPropertyValue('--wallpaper-input-bg'),
        hoverColor: styles.getPropertyValue('--wallpaper-button-hover-bg') || styles.getPropertyValue('--wallpaper-button-bg'),
        blurRadius: parseFloat(styles.getPropertyValue('--search-glass-blur')) || 18,
        backdropBrightness: parseFloat(styles.getPropertyValue('--wallpaper-search-backdrop-brightness')) || 1,
        targetContrast: WALLPAPER_CONTROL_TARGET,
        solverVersion: analyzer.solverVersion,
        controls: {
          engine: { visual: engineVisual, svg: engineSvg },
          submit: { visual: submitVisual, svg: submitSvg },
        },
      });
      if (token !== wallpaperSurfaceAnalysisToken || applyToken !== wallpaperApplyToken || !analysis) return;
      const desired = styles.getPropertyValue('--wallpaper-text-color').trim()
        || styles.getPropertyValue('--wallpaper-search-control-color').trim()
        || (lockedPolarity === 'dark' ? '#132336' : '#f4f8fc');
      const pair = analyzer.solveControlPair(
        analysis.controls.engine,
        analysis.controls.submit,
        desired,
        WALLPAPER_CONTROL_TARGET,
        lockedPolarity,
      );
      if (!pair) return;
      const { engine: engineStyle, submit: submitStyle } = pair;
      root.style.setProperty('--wallpaper-engine-color', engineStyle.normal.color);
      root.style.setProperty('--wallpaper-submit-color', submitStyle.normal.color);
      root.style.setProperty('--wallpaper-engine-hover-color', engineStyle.hover.color);
      root.style.setProperty('--wallpaper-submit-hover-color', submitStyle.hover.color);
      document.body.dataset.wallpaperSearchTone = lockedPolarity;
      applyWallpaperSuggestionsTheme();
      root.style.setProperty('--wallpaper-analysis-min', Math.min(
        engineStyle.normal.minimumContrast,
        submitStyle.normal.minimumContrast,
      ).toFixed(3));
      root.style.setProperty('--wallpaper-analysis-max', Math.max(
        engineStyle.hover.minimumContrast,
        submitStyle.hover.minimumContrast,
      ).toFixed(3));
      root.style.setProperty('--wallpaper-analysis-target', WALLPAPER_CONTROL_TARGET.toFixed(1));
      analyzer.lastResult = {
        analysis,
        engine: engineStyle,
        submit: submitStyle,
        pair: pair.diagnostics,
      };
    } catch (_) {
      // Keep the theme-provided control colors if the wallpaper cannot be analyzed.
    }
  }

  const STARTUP_APPEARANCE_VARS = [
    '--wallpaper-text-color',
    '--wallpaper-motto-text',
    '--wallpaper-time-color',
    '--wallpaper-time-scrim',
    '--wallpaper-flip-bg',
    '--wallpaper-swiss-accent',
    '--wallpaper-input-bg',
    '--wallpaper-attribution-bg',
    '--wallpaper-button-bg',
    '--wallpaper-button-hover-bg',
    '--wallpaper-clear-scrim-alpha',
    '--wallpaper-clear-scrim-rgb',
    '--wallpaper-menu-selected-bg',
    '--wallpaper-menu-selected-text',
    '--wallpaper-surface-border',
    '--wallpaper-protection-rgb',
    '--wallpaper-protection-bg',
    '--wallpaper-readability-scale',
    '--wallpaper-search-control-color',
    '--wallpaper-engine-color',
    '--wallpaper-submit-color',
    '--wallpaper-engine-hover-color',
    '--wallpaper-submit-hover-color',
    '--wallpaper-search-focus-stroke',
    '--wallpaper-search-backdrop-brightness',
    '--wallpaper-suggest-bg',
    '--wallpaper-suggest-border',
    '--wallpaper-suggest-text',
    '--wallpaper-suggest-active-text',
    '--wallpaper-suggest-icon',
    '--wallpaper-suggest-hover-bg',
    '--wallpaper-suggest-control-hover-bg',
    '--input-shadow',
  ];

  function clearWallpaperImages(keepEl = null) {
    const stage = document.getElementById('newtab-stage');
    if (!stage) return;
    stage.querySelectorAll('.wallpaper-image').forEach((img) => {
      if (img !== keepEl) {
        img.remove();
        revokeLayerObjectUrl(img);
      }
    });
  }

  function showWallpaperImage(stage, image, crossfade) {
    // Settle the previous pair before mounting another decoded image.
    finishWallpaperFade?.();
    if (!image || !stage) {
      clearWallpaperImages();
      document.body.classList.remove('wallpaper-image-ready');
      window.__theme.finishStartupBackground();
      return;
    }
    document.body.classList.add('wallpaper-image-ready');
    stage.insertBefore(image, stage.querySelector('.container'));
    if (!crossfade) {
      image.classList.add('is-ready');
      clearWallpaperImages(image);
      window.__theme.finishStartupBackground();
      return;
    }

    image.classList.add('is-entering');
    const finish = () => {
      if (finishWallpaperFade !== finish) return;
      finishWallpaperFade = null;
      clearTimeout(timer);
      image.removeEventListener('transitionend', onTransition);
      image.removeEventListener('transitioncancel', onTransition);
      image.classList.remove('is-entering');
      image.classList.add('is-ready');
      clearWallpaperImages(image);
    };
    const onTransition = (event) => {
      if (event.target === image && event.propertyName === 'opacity') finish();
    };
    finishWallpaperFade = finish;
    image.addEventListener('transitionend', onTransition);
    image.addEventListener('transitioncancel', onTransition);
    const timer = setTimeout(finish, 480);
    // Allow one paint at zero opacity, including when decode finished before the next frame.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (finishWallpaperFade === finish) image.classList.add('is-ready');
    }));
  }

  function persistStartupAppearance(active) {
    if (!active?.id || active.id !== activeWallpaperId || settings.bgMode !== 'wallpaper' || !wallpaperAssets?.saveStartupAppearance) return;
    const readabilityStrength = getReadabilityStrength();
    const readabilityActive = readabilityStrength > 0;
    const key = wallpaperAssets.getStartupAppearanceKey?.({
      id: active.id,
      overlayStrength: getOverlayStrength(),
      readability: readabilityActive,
      readabilityStrength,
      surfaceMode: 'unified-v1',
    });
    if (!key) return;
    const rootStyle = document.documentElement.style;
    const vars = {};
    for (const prop of STARTUP_APPEARANCE_VARS) {
      const val = rootStyle.getPropertyValue(prop).trim();
      if (val) vars[prop] = val;
    }
    const unifiedTone = document.body.dataset.wallpaperTimeTone === 'dark' ? 'dark' : 'light';
    wallpaperAssets.saveStartupAppearance(key, {
      colorScheme: document.documentElement.dataset.colorScheme,
      alternateGlass,
      surface: 'light',
      readable: readabilityActive,
      timeTone: unifiedTone,
      searchTone: unifiedTone,
      bgColor: computeAmbientColor(activeWallpaperImage, getOverlayStrength()),
      vars,
    });
  }

  function syncWallpaperSurfaceAnalysis(brightness, complexity, applyToken = wallpaperApplyToken, precomputedSurface = undefined) {
    if (!activeWallpaperData) return;
    const token = ++wallpaperSurfaceAnalysisToken;
    syncOverlayContrast();
    const sync = (surfaceAnalysis) => {
      if (token !== wallpaperSurfaceAnalysisToken || applyToken !== wallpaperApplyToken) return;
      if (precomputedSurface === undefined && surfaceAnalysis && surfaceAnalysis.brightness >= 0) {
        applyWallpaperTextColor(brightness, complexity, surfaceAnalysis);
      }
      const lockedPolarity = document.body.dataset.wallpaperTimeTone === 'dark' ? 'dark' : 'light';
      return Promise.all([
        syncEngineMenuSurface(),
        syncWallpaperControlStyles(token, applyToken, lockedPolarity),
        syncWallpaperTimeStyle(token, applyToken, lockedPolarity),
      ]).then(() => {
        if (token !== wallpaperSurfaceAnalysisToken || applyToken !== wallpaperApplyToken) return;
        applyShadowStrength();
        persistStartupAppearance(getActiveWallpaper());
      });
    };
    // With a decoded image, finish the clear slot before the very first paint.
    if (precomputedSurface !== undefined) sync(precomputedSurface);
    else requestAnimationFrame(() => analyzeWallpaperSurfaceRegion(activeWallpaperImage || activeWallpaperData).then(sync));
  }

  function applyShadowStrength() {
    const shadowStrength = getShadowStrength();
    const scale = shadowStrength / 25;
    const root = document.documentElement;
    const hasWallpaper = document.body.classList.contains('has-wallpaper');
    const isDark = root.dataset.colorScheme === 'dark';

    root.style.setProperty('--shadow-scale', scale.toFixed(3));

    if (hasWallpaper) {
      root.style.setProperty('--input-shadow', scale === 0
        ? 'none'
        : `0 2px 6px rgba(0, 0, 0, ${(0.22 * scale).toFixed(3)}), 0 10px 28px rgba(0, 0, 0, ${(0.18 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-sm', scale === 0
        ? 'none'
        : `0 1px 4px rgba(0, 0, 0, ${(0.18 * scale).toFixed(3)}), 0 4px 12px rgba(0, 0, 0, ${(0.13 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-md', scale === 0
        ? 'none'
        : `0 3px 10px rgba(0, 0, 0, ${(0.22 * scale).toFixed(3)}), 0 10px 28px rgba(0, 0, 0, ${(0.24 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-lg', scale === 0
        ? 'none'
        : `0 8px 24px rgba(0, 0, 0, ${(0.26 * scale).toFixed(3)}), 0 24px 56px rgba(0, 0, 0, ${(0.36 * scale).toFixed(3)})`);
      root.style.setProperty('--input-shadow-focus', scale === 0
        ? 'none'
        : `0 0 0 3px color-mix(in srgb, var(--wallpaper-search-focus-stroke) ${(18 * scale).toFixed(1)}%, transparent), 0 4px 12px rgba(0, 0, 0, ${(0.24 * scale).toFixed(3)}), 0 14px 36px rgba(0, 0, 0, ${(0.22 * scale).toFixed(3)})`);
      window.__theme.applyWallpaperClockShadow(shadowStrength);
    } else if (isDark) {
      root.style.setProperty('--input-shadow', scale === 0
        ? 'none'
        : `0 2px 6px rgba(0, 0, 0, ${(0.30 * scale).toFixed(3)}), 0 12px 32px rgba(0, 0, 0, ${(0.28 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-sm', scale === 0
        ? 'none'
        : `0 1px 4px rgba(0, 0, 0, ${(0.26 * scale).toFixed(3)}), 0 4px 12px rgba(0, 0, 0, ${(0.20 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-md', scale === 0
        ? 'none'
        : `0 4px 12px rgba(0, 0, 0, ${(0.32 * scale).toFixed(3)}), 0 12px 32px rgba(0, 0, 0, ${(0.30 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-lg', scale === 0
        ? 'none'
        : `0 10px 26px rgba(0, 0, 0, ${(0.38 * scale).toFixed(3)}), 0 26px 64px rgba(0, 0, 0, ${(0.46 * scale).toFixed(3)})`);
      root.style.setProperty('--input-shadow-focus', scale === 0
        ? '0 0 0 1px color-mix(in srgb, var(--search-focus-stroke) 32%, transparent)'
        : `0 0 0 3px color-mix(in srgb, var(--search-focus-stroke) ${(24 * scale).toFixed(1)}%, transparent), 0 4px 14px rgba(0, 0, 0, ${(0.36 * scale).toFixed(3)}), 0 16px 40px color-mix(in srgb, var(--search-focus-stroke) ${(16 * scale).toFixed(1)}%, rgba(0, 0, 0, ${(0.34 * scale).toFixed(3)}))`);
      root.style.setProperty('--text-shadow-time', scale === 0
        ? 'none'
        : `0 1px 2px rgba(0, 0, 0, ${(0.38 * scale).toFixed(3)}), 0 6px 22px rgba(0, 0, 0, ${(0.34 * scale).toFixed(3)})`);
      root.style.setProperty('--text-shadow-clock-subtle', scale === 0
        ? 'none'
        : `0 1px 2px rgba(0, 0, 0, ${(0.32 * scale).toFixed(3)}), 0 3px 10px rgba(0, 0, 0, ${(0.24 * scale).toFixed(3)})`);
    } else {
      root.style.setProperty('--input-shadow', scale === 0
        ? 'none'
        : `0 1px 3px rgba(10, 32, 60, ${(0.07 * scale).toFixed(3)}), 0 8px 24px rgba(10, 32, 60, ${(0.08 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-sm', scale === 0
        ? 'none'
        : `0 1px 3px rgba(10, 32, 60, ${(0.06 * scale).toFixed(3)}), 0 4px 10px rgba(10, 32, 60, ${(0.05 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-md', scale === 0
        ? 'none'
        : `0 3px 10px rgba(10, 32, 60, ${(0.08 * scale).toFixed(3)}), 0 10px 26px rgba(10, 32, 60, ${(0.09 * scale).toFixed(3)})`);
      root.style.setProperty('--shadow-lg', scale === 0
        ? 'none'
        : `0 8px 22px rgba(10, 32, 60, ${(0.10 * scale).toFixed(3)}), 0 24px 56px rgba(10, 32, 60, ${(0.14 * scale).toFixed(3)})`);
      root.style.setProperty('--input-shadow-focus', scale === 0
        ? '0 0 0 1px color-mix(in srgb, var(--search-focus-stroke) 28%, transparent)'
        : `0 0 0 3px color-mix(in srgb, var(--search-focus-stroke) ${(18 * scale).toFixed(1)}%, transparent), 0 4px 12px rgba(10, 32, 60, ${(0.09 * scale).toFixed(3)}), 0 14px 34px color-mix(in srgb, var(--search-focus-stroke) ${(16 * scale).toFixed(1)}%, transparent)`);
      root.style.setProperty('--text-shadow-time', scale === 0
        ? 'none'
        : `0 1px 0 rgba(255, 255, 255, ${(0.48 * scale).toFixed(3)}), 0 3px 14px rgba(10, 32, 60, ${(0.13 * scale).toFixed(3)})`);
      root.style.setProperty('--text-shadow-clock-subtle', scale === 0
        ? 'none'
        : `0 1px 0 rgba(255, 255, 255, ${(0.40 * scale).toFixed(3)}), 0 2px 8px rgba(10, 32, 60, ${(0.10 * scale).toFixed(3)})`);
    }
  }

  function applyBackground() {
    const token = ++wallpaperApplyToken;
    const root = document.documentElement;
    const body = document.body;
    const active = getActiveWallpaper();

    wallpaperSurfaceAnalysisToken++;
    syncAttribution(active);

    if (active) {
      if (!body.classList.contains('has-wallpaper')) {
        if (root.dataset.startupWallpaperSurface === 'dark') body.dataset.wallpaperSurface = 'dark';
        if (root.dataset.startupWallpaperTimeTone) body.dataset.wallpaperTimeTone = root.dataset.startupWallpaperTimeTone;
        if (root.dataset.startupWallpaperSearchTone) body.dataset.wallpaperSearchTone = root.dataset.startupWallpaperSearchTone;
      }
      body.dataset.wallpaperPanelTone = root.dataset.colorScheme;
      body.classList.add('has-wallpaper');
      body.classList.toggle('wallpaper-readable', getReadabilityScale() > 0);
      root.style.setProperty('--overlay-strength', getOverlayStrength() / 100);
      if (!body.style.getPropertyValue('--wallpaper').trim() && active.id) {
        const seedPreview = wallpaperAssets?.getStartupPreview?.(active.id)
          || wallpaperAssets?.getCachedThumbnail?.(active.id)
          || '';
        if (seedPreview) {
          applyCssWallpaper(seedPreview, typeof seedPreview === 'string' ? seedPreview : '');
        }
      }

      const renderWallpaper = async (record) => {
        if (token !== wallpaperApplyToken) return;
        const source = record?.data ? record : active;
        const rawAsset = source?.data;
        const isBlobAsset = Boolean(wallpaperAssets?.isSafeImageBlob?.(rawAsset));
        const rawData = typeof rawAsset === 'string' ? rawAsset.trim() : '';
        if (!isBlobAsset && !wallpaperAssets.isSafeImageDataUrl(rawData)) {
          body.classList.remove('has-wallpaper', 'wallpaper-readable', 'wallpaper-image-ready');
          delete body.dataset.wallpaperSurface;
          delete body.dataset.wallpaperPanelTone;
          delete body.dataset.wallpaperTimeTone;
          delete body.dataset.wallpaperSearchTone;
          finishWallpaperFade?.();
          clearWallpaperImages();
          clearCssWallpaper();
          activeWallpaperId = '';
          activeWallpaperData = '';
          activeWallpaperImage = null;
          activeWallpaperDominantColor = null;
          root.style.removeProperty('--overlay-strength');
          clearWallpaperAdaptiveVars();
          window.__theme.syncPalette(settings);
          window.__theme.finishStartupBackground();
          return;
        }

        const hasStartupPreview = wallpaperAssets.hasCurrentStartupPreview
          ? wallpaperAssets.hasCurrentStartupPreview(active.id)
          : Boolean(wallpaperAssets.getStartupPreview(active.id));
        const needsPreview = Boolean(record?.data && !hasStartupPreview);
        const sameWallpaper = Boolean(
          active.id
          && (activeWallpaperId === active.id || (!activeWallpaperId && root.style.getPropertyValue('--wallpaper-engine-color').trim())),
        );
        const stage = document.getElementById('newtab-stage');
        const imageEl = document.createElement('img');
        imageEl.className = 'wallpaper-image';
        imageEl.alt = '';
        imageEl.setAttribute('aria-hidden', 'true');
        imageEl.decoding = 'async';
        if (active.id) imageEl.dataset.wallpaperId = active.id;

        let renderUrl = rawData;
        if (isBlobAsset) {
          if (typeof URL?.createObjectURL !== 'function') return;
          renderUrl = URL.createObjectURL(rawAsset);
          registerLayerObjectUrl(imageEl, renderUrl);
        }
        imageEl.src = renderUrl;

        let decodedImage = null;
        try {
          await imageEl.decode();
          if (imageEl.naturalWidth > 0 && imageEl.naturalHeight > 0) {
            decodedImage = imageEl;
          }
        } catch (_) {}

        if (token !== wallpaperApplyToken) {
          revokeLayerObjectUrl(imageEl);
          return;
        }
        if (!decodedImage) {
          revokeLayerObjectUrl(imageEl);
        }
        let brightness = active.brightness ?? source.brightness;
        let complexity = active.complexity ?? source.complexity;
        const needsAnalysis = brightness == null || complexity == null;
        if (needsAnalysis) {
          ({ brightness, complexity } = await analyzeWallpaperImage(decodedImage || rawAsset));
          if (token !== wallpaperApplyToken) {
            revokeLayerObjectUrl(imageEl);
            return;
          }
        }

        // Choose the text tone before exposing the decoded image. If it changes,
        // replace the image and its foreground in the same paint.
        const previousTone = body.dataset.wallpaperTimeTone;
        const hadImage = Boolean(activeWallpaperImage);
        activeWallpaperId = active.id || '';
        activeWallpaperData = decodedImage ? renderUrl : '';
        activeWallpaperImage = decodedImage;
        activeWallpaperDominantColor = computeDominantColor(decodedImage);
        const surfaceAnalysis = sampleSurfaceImage(decodedImage);
        applyWallpaperTextColor(brightness, complexity, surfaceAnalysis, { preserveSolved: sameWallpaper });
        const canCrossfade = hadImage && !sameWallpaper
          && !root.hasAttribute('data-startup-background')
          && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
          && previousTone === body.dataset.wallpaperTimeTone;

        const savedPreview = active.id ? wallpaperAssets?.getStartupPreview?.(active.id) : '';
        applyCssWallpaper(rawAsset, savedPreview);
        const ambientColor = decodedImage ? computeAmbientColor(decodedImage, 0) : '';
        if (ambientColor) {
          root.style.setProperty('--wallpaper-ambient-color', ambientColor);
        } else {
          root.style.removeProperty('--wallpaper-ambient-color');
        }
        showWallpaperImage(stage, decodedImage, canCrossfade);
        if (decodedImage && needsPreview) {
          const isCurrent = () => token === wallpaperApplyToken && activeWallpaperId === active.id;
          wallpaperAssets.saveStartupPreview(active.id, decodedImage, rawData, isCurrent).then((preview) => {
            if (preview && isCurrent()) setCssWallpaperUrl(preview, { predecode: preview !== rawData });
          }).catch(() => {});
        }
        syncWallpaperSurfaceAnalysis(brightness, complexity, token, surfaceAnalysis);
        if (record && needsAnalysis && brightness >= 0) {
          wallpaperAssets.updateAnalysis(active.id, brightness, complexity)
            .then(({ state }) => onLibraryApplied(state)).catch(() => {});
        }
      };

      if (wallpaperAssets) {
        wallpaperAssets.get(active.id).then(renderWallpaper, () => {
          if (active.data) return renderWallpaper(null);
        });
      } else {
        renderWallpaper(null);
      }
    } else {
      body.classList.remove('has-wallpaper', 'wallpaper-readable', 'wallpaper-image-ready');
      delete body.dataset.wallpaperSurface;
      delete body.dataset.wallpaperPanelTone;
      delete body.dataset.wallpaperTimeTone;
      delete body.dataset.wallpaperSearchTone;
      finishWallpaperFade?.();
      clearWallpaperImages();
      clearCssWallpaper();
      activeWallpaperId = '';
      activeWallpaperData = '';
      activeWallpaperImage = null;
      activeWallpaperDominantColor = null;
      root.style.removeProperty('--overlay-strength');
      clearWallpaperAdaptiveVars();
      window.__theme.syncPalette(settings);
      window.__theme.finishStartupBackground();
    }

    applyShadowStrength();
  }

  function updateWallpaperPresentation() {
    const root = document.documentElement;
    const body = document.body;
    const active = getActiveWallpaper();
    syncAttribution(active);
    if (settings.bgMode !== 'wallpaper' || !active || !body.classList.contains('has-wallpaper')) {
      applyBackground();
      return;
    }

    body.classList.toggle('wallpaper-readable', getReadabilityScale() > 0);
    root.style.setProperty('--overlay-strength', settings.overlayStrength / 100);
    if (active.id !== activeWallpaperId || active.brightness == null || active.complexity == null) {
      applyBackground();
      return;
    }
    const surfaceAnalysis = activeWallpaperImage ? sampleSurfaceImage(activeWallpaperImage) : null;
    applyWallpaperTextColor(active.brightness, active.complexity, surfaceAnalysis, { preserveSolved: true });
    syncWallpaperSurfaceAnalysis(active.brightness, active.complexity, wallpaperApplyToken, surfaceAnalysis);
    applyShadowStrength();
  }

  const schemeObserver = new MutationObserver(() => {
    window.__theme?.syncPalette(settings);
    if (settings.bgMode !== 'wallpaper') applyBackground();
    else {
      if (document.body.classList.contains('has-wallpaper')) {
        document.body.dataset.wallpaperPanelTone = document.documentElement.dataset.colorScheme;
      } else {
        delete document.body.dataset.wallpaperPanelTone;
      }
      if (activeWallpaperImage) updateWallpaperPresentation();
    }
    if (isPanelVisible()) onLibraryApplied(null, true);
  });
  schemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-scheme'] });

  const engineIconObserver = new MutationObserver(() => {
    const active = getActiveWallpaper();
    if (settings.bgMode === 'wallpaper' && active && activeWallpaperData) {
      syncWallpaperSurfaceAnalysis(active.brightness ?? -1, active.complexity ?? 0);
    }
  });
  const glassObserver = new MutationObserver(() => {
    if (activeWallpaperImage && settings.bgMode === 'wallpaper') updateWallpaperPresentation();
  });
  const engineToggle = document.getElementById('engine-toggle');
  function observeEngineIcon() {
    if (panel) overlayObserver.observe(panel, { attributeFilter: ['class', 'data-placement'] });
    glassObserver.observe(document.documentElement, { attributeFilter: ['data-search-glass'] });
    if (engineMenu) {
      menuObserver.observe(engineMenu, { attributeFilter: ['class', 'data-placement'] });
      engineMenu.addEventListener('scroll', scheduleMenuScroll, { passive: true });
    }
    if (engineToggle) engineIconObserver.observe(engineToggle, { childList: true, subtree: true });
  }
  observeEngineIcon();

  window.addEventListener('resize', () => {
    clearTimeout(resizeSyncTimer);
    resizeSyncTimer = setTimeout(() => {
      if (settings.bgMode === 'wallpaper') {
        updateWallpaperPresentation();
      }
    }, 150);
  });

  function clearTimersAndObservers(persisted = false) {
    clearTimeout(wallpaperRotationTimer);
    wallpaperRotationTimer = null;
    clearTimeout(resizeSyncTimer);
    resizeSyncTimer = null;
    finishWallpaperFade?.();
    engineIconObserver.disconnect();
    overlayObserver.disconnect();
    glassObserver.disconnect();
    menuObserver.disconnect();
    engineMenu?.removeEventListener('scroll', scheduleMenuScroll);
    resetMenuSampling();
    engineMenuToken++;
    if (!persisted) {
      revokeWallpaperObjectUrl();
      revokeAllLayerObjectUrls();
    }
  }

  return {
    applyBackground,
    updateWallpaperPresentation,
    applyShadowStrength,
    hasEnoughWallpapersForRotation,
    rotateWallpaperIfDue,
    scheduleWallpaperRotation,
    pauseRotationTimer,
    observeEngineIcon,
    clearTimersAndObservers,
    hasActiveWallpaperData() {
      return Boolean(activeWallpaperData);
    },
  };
}
